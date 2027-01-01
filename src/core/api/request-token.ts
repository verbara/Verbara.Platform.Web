import { useSyncExternalStore } from 'react';
import i18n from 'i18next';
import { create } from 'zustand';
import { useAuthStore } from '@/core/auth/auth-store';
import { SESSION_RENEWAL_KEYS } from '@/core/session/session-renewal-keys';
import { startClockTimer, type ClockTimer } from './clock-timer';
import {
  RENEWAL_TIMING,
  currentRenewal,
  heldSession,
  isImpersonating,
  useSessionRenewalStore,
  type Renewal,
  type RenewalOutcome,
} from './session-renewal';

/**
 * How long one request waits for a usable token (change `console-waits-when-sign-in-is-limited`,
 * design D3): 10 s at most, and never when the next refresh is due later. A request that waited in
 * vain fails and is not sent. The refresh goes on without it: other requests share it.
 */

/**
 * The request was not sent, because the console has no usable token and the user is still signed in.
 * Its `message` is the localized text itself, for the many screens that show the error's own text.
 */
export class SessionWaitingError extends Error {
  constructor(options?: ErrorOptions) {
    super(i18n.t(SESSION_RENEWAL_KEYS.requestWaiting, { ns: 'common' }), options);
    this.name = 'SessionWaitingError';
  }
}

/**
 * An action issued offline got no answer. Its `message` is the localized text itself, as in
 * {@link SessionWaitingError}. Still a `TypeError`, as every failed network is.
 */
export class OfflineActionError extends TypeError {
  constructor(options?: ErrorOptions) {
    super(i18n.t(SESSION_RENEWAL_KEYS.requestOffline, { ns: 'common' }), options);
    this.name = 'OfflineActionError';
  }
}

/** One request, from its start to its end, its retry after a 401 included. */
export interface RequestTurn {
  /** Who issued it. It is not sent for anybody else. */
  readonly userId: string | null;
  readonly tenantId: string | null;
  readonly isImpersonation: boolean;
  readonly signal: AbortSignal | undefined;
  /** When it stops waiting; set once, when it first needs a new token. */
  deadlineAt: number | null;
}

export function startRequestTurn(signal: AbortSignal | undefined): RequestTurn {
  const { userId, tenantId } = heldSession();
  return { userId, tenantId, isImpersonation: isImpersonating(), signal, deadlineAt: null };
}

function isSameIssuer(turn: RequestTurn): boolean {
  const { userId, tenantId } = heldSession();
  return (
    userId === turn.userId &&
    tenantId === turn.tenantId &&
    isImpersonating() === turn.isImpersonation
  );
}

/** The token Platform last answered with a 401, until a renewed one takes its place. */
const useRejectedToken = create<{ readonly token: string | null }>()(() => ({ token: null }));

/** Remembers that Platform refused `token`, whatever its expiry says, so that it is not sent again. */
export function markTokenRejected(token: string | null): void {
  if (token !== null && token === useAuthStore.getState().accessToken) {
    useRejectedToken.setState({ token });
  }
}

export function isHeldTokenRejected(): boolean {
  const { accessToken } = useAuthStore.getState();
  return accessToken !== null && accessToken === useRejectedToken.getState().token;
}

/**
 * Whether the held token still works: before its `exp`, and not refused by Platform. The store's 30 s
 * buffer is a reason to refresh early, not a reason to hold a request back.
 */
export function isHeldTokenUsable(): boolean {
  const { accessToken, tokenExpiry } = useAuthStore.getState();
  return (
    accessToken !== null &&
    tokenExpiry !== null &&
    Date.now() < tokenExpiry &&
    !isHeldTokenRejected()
  );
}

/** Calls `onChange` whenever {@link isHeldTokenUsable} may have changed, its expiry included. */
function subscribeToHeldToken(onChange: () => void): () => void {
  let expiry: ClockTimer | null = null;
  const watchExpiry = () => {
    expiry?.cancel();
    const { tokenExpiry } = useAuthStore.getState();
    const left = tokenExpiry === null ? 0 : tokenExpiry - Date.now();
    expiry = left > 0 ? startClockTimer(left, changed) : null;
  };
  const changed = () => {
    watchExpiry();
    onChange();
  };
  // After a sleep the timer may be late.
  const onVisible = () => expiry?.check();

  watchExpiry();
  const stops = [useAuthStore.subscribe(changed), useRejectedToken.subscribe(onChange)];
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    expiry?.cancel();
    stops.forEach((stop) => stop());
    document.removeEventListener('visibilitychange', onVisible);
  };
}

/** {@link isHeldTokenUsable} for components: it renders again when the answer changes. */
export function useIsHeldTokenUsable(): boolean {
  return useSyncExternalStore(subscribeToHeldToken, isHeldTokenUsable);
}

/** What ended one step of the wait: an outcome, a new time for the next refresh, or the deadline. */
type Step = RenewalOutcome | 'rescheduled' | 'late';

/**
 * Resolves with `renewed` once the request may be sent, with `refused` when Platform refused the
 * refresh this request asked for (the caller signs out, as ever), or with `replaced`. Otherwise it
 * throws: {@link SessionWaitingError}, the abort reason of the request's own signal, or "Session
 * expired" when the session ended meanwhile, with the redirect left to the guard.
 *
 * `renew` asks for the refresh; it is not called while a renewal is in progress.
 */
export async function waitForToken(
  turn: RequestTurn,
  renew: () => Promise<RenewalOutcome>,
  cause?: unknown,
): Promise<'renewed' | 'refused' | 'replaced'> {
  const { signal } = turn;
  signal?.throwIfAborted();
  const failure: ErrorOptions | undefined = cause === undefined ? undefined : { cause };
  if (!isSameIssuer(turn)) throw notSentFor(turn, failure);

  turn.deadlineAt ??= Date.now() + RENEWAL_TIMING.requestWaitMs;
  const { deadlineAt } = turn;
  const tokenAtStart = useAuthStore.getState().accessToken;

  let stopLimit = () => {};
  const limit = new Promise<Step>((resolve, reject) => {
    const timer = startClockTimer(Math.max(deadlineAt - Date.now(), 0), () => resolve('late'));
    const onAbort = () => reject(signal?.reason as Error);
    signal?.addEventListener('abort', onAbort);
    stopLimit = () => {
      timer.cancel();
      signal?.removeEventListener('abort', onAbort);
    };
  });

  try {
    let renewal = currentRenewal();
    let step: Step = renewal ? 'rescheduled' : await Promise.race([limit, renew()]);
    for (;;) {
      if (step === 'replaced') return step;
      if (step === 'refused') {
        if (!renewal) return step;
        // The session ended while this waited for the renewal, which signs out by itself; the guard
        // redirects and keeps the page to return to.
        throw new Error('Session expired', failure);
      }
      if (!isSameIssuer(turn)) throw notSentFor(turn, failure);

      // A machine that slept may bring the token long after the deadline: by then only the token
      // that was held all along may still be used.
      if (step === 'late' || Date.now() >= deadlineAt) {
        const isTheSame = useAuthStore.getState().accessToken === tokenAtStart;
        if (isTheSame && isHeldTokenUsable()) return 'renewed';
        throw new SessionWaitingError(failure);
      }
      if (step === 'renewed' || isHeldTokenUsable()) {
        useRejectedToken.setState({ token: null });
        return 'renewed';
      }

      renewal = currentRenewal();
      const { nextRefreshAt } = useSessionRenewalStore.getState();
      if (!renewal || (nextRefreshAt !== null && nextRefreshAt >= deadlineAt)) {
        throw new SessionWaitingError(failure);
      }
      step = await nextStep(renewal, limit);
    }
  } finally {
    stopLimit();
  }
}

/** Why a request is not sent once its issuer is gone. */
function notSentFor(turn: RequestTurn, options: ErrorOptions | undefined): Error {
  return heldSession().userId === turn.userId
    ? new SessionWaitingError(options)
    : new Error('Session expired', options);
}

/** Waits until the renewal ends, its next refresh gets another time, or the request's limit. */
async function nextStep(renewal: Renewal, limit: Promise<Step>): Promise<Step> {
  let stop = () => {};
  const rescheduled = new Promise<Step>((resolve) => {
    // The end of the renewal is not a new time: `settled` says how it ended.
    stop = useSessionRenewalStore.subscribe((state, before) => {
      if (state.nextRefreshAt !== before.nextRefreshAt && currentRenewal() === renewal) {
        resolve('rescheduled');
      }
    });
  });
  try {
    return await Promise.race([limit, renewal.settled, rescheduled]);
  } finally {
    stop();
  }
}

/** Methods that only read. Everything else is an action of the user or of the console. */
const READ_METHODS = new Set(['GET', 'HEAD']);

/** Whether this is an action issued while the browser reports that it is offline. */
export function isOfflineAction(method: string): boolean {
  return (
    !READ_METHODS.has(method.toUpperCase()) &&
    typeof navigator !== 'undefined' &&
    navigator.onLine === false
  );
}

/**
 * Runs `send`, ended at `endsAt` as a failed network is, even if it never settles. The request is
 * aborted then, so the browser cannot send it when the network returns.
 */
export async function sendBefore<R>(
  endsAt: number,
  callerSignal: AbortSignal | undefined,
  send: (signal: AbortSignal) => Promise<R>,
): Promise<R> {
  callerSignal?.throwIfAborted();
  const controller = new AbortController();
  const { signal } = controller;
  const giveUp = () => controller.abort(new TypeError('Failed to fetch'));
  if (Date.now() >= endsAt) giveUp();
  signal.throwIfAborted();

  const onCallerAbort = () => controller.abort(callerSignal?.reason);
  callerSignal?.addEventListener('abort', onCallerAbort);
  const ended = new Promise<never>((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason as Error));
  });
  const limit = startClockTimer(endsAt - Date.now(), giveUp);
  // A machine that wakes may report its network before the timer has run.
  window.addEventListener('online', limit.check);
  try {
    return await Promise.race([send(signal), ended]);
  } finally {
    limit.cancel();
    window.removeEventListener('online', limit.check);
    callerSignal?.removeEventListener('abort', onCallerAbort);
  }
}
