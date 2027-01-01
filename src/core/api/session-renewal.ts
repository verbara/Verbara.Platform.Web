import { create } from 'zustand';
import { useAuthStore } from '@/core/auth/auth-store';
import { startClockTimer, type ClockTimer } from './clock-timer';

/**
 * The renewal of this tab's session (change `console-waits-when-sign-in-is-limited`, design D2, D4
 * and D6): everything from the first refresh without a verdict until the token is renewed or the
 * session ends. It decides when the next refresh may be sent and to whom it belongs. The refresh
 * itself is sent by `client.ts`, which hands in the function that sends it.
 *
 * There is one renewal per tab at most, and its wait never holds the Web Lock.
 */

/** Every figure of the waits (design D2). They are judgements, not measurements. */
export const RENEWAL_TIMING = {
  /** A `Retry-After` counts as this at most. */
  retryAfterCapMs: 900_000,
  /** The random part after a `Retry-After` is up to half of it, or up to this if that is longer. */
  retryAfterMinSpreadMs: 5_000,
  /** The first wait without a `Retry-After`; it doubles with each answer without a verdict. */
  baseMs: 5_000,
  answersBeforePause: 5,
  pausedBaseMs: 300_000,
  /** How long "try now" stays disabled after an answer without a `Retry-After`. */
  tryNowAfterMs: 5_000,
  /** A refresh with no answer for this long counts as an answer without a verdict. */
  noAnswerAfterMs: 10_000,
  /** A refresh with no answer for this long is given up. */
  givenUpAfterMs: 150_000,
  /** How long a request waits at most for a usable token, from when it first needs one. */
  requestWaitMs: 10_000,
  /** How long a sign-in waits at most for the refreshes that are out. */
  signInWaitMs: 10_000,
  /** When the network returns, the next refresh is sent within this... */
  onlineWithinMs: 10_000,
  /** ...and never sooner than this after the last one was sent. */
  onlineMinGapMs: 5_000,
} as const;

/**
 * What a refresh found out (design D1):
 * - `renewed` — the held token is valid now;
 * - `refused` — the server refused the session (401 or 403), and callers sign out;
 * - `replaced` — the answer was for another user or tenant: someone else signed in from this browser
 *   (design D6, rule 3). The session of this tab has already ended and the sign-in page is loading,
 *   so callers do neither;
 * - `undecided` — no verdict: any other status, a success that is not a token, or no HTTP answer.
 *
 * Every value is a non-empty string, so callers compare it and never test its truthiness.
 */
export type RenewalOutcome = 'renewed' | 'refused' | 'replaced' | 'undecided';

/** A refresh that ended without a verdict. */
export interface NoVerdict {
  /**
   * The answer's `Retry-After`, when it is a positive whole number of seconds. However large it is
   * (`Infinity` included), it counts as {@link RENEWAL_TIMING.retryAfterCapMs} at most.
   */
  readonly retryAfterSeconds: number | null;
  /** Whether there was an HTTP answer at all. */
  readonly answered: boolean;
  readonly sentAt: number;
}

export type RenewalPhase = 'idle' | 'waiting' | 'paused';

interface SessionRenewalState {
  readonly phase: RenewalPhase;
  /** When the next refresh is due; `null` with no renewal, or while its refresh is out. */
  readonly nextRefreshAt: number | null;
  /** Whether {@link tryNow} would send a refresh. */
  readonly canTryNow: boolean;
}

const IDLE: SessionRenewalState = { phase: 'idle', nextRefreshAt: null, canTryNow: false };

/** What the screen may know of the renewal. In memory only: a reload starts afresh. */
export const useSessionRenewalStore = create<SessionRenewalState>()(() => IDLE);

/** The sign-in this tab holds. During an impersonation, the operator's own: the cookie is theirs. */
export interface HeldSession {
  readonly userId: string | null;
  readonly tenantId: string | null;
  readonly token: string | null;
}

export function heldSession(): HeldSession {
  const { user, tenantId, accessToken, impersonation } = useAuthStore.getState();
  const userId = user?.id ?? null;
  return impersonation?.active
    ? { userId, tenantId: impersonation.originalTenantId, token: impersonation.originalToken }
    : { userId, tenantId, token: accessToken };
}

/** Whether this tab still holds that very sign-in, its token included. */
export function isStillHeld(session: HeldSession): boolean {
  const now = heldSession();
  return (
    now.userId === session.userId &&
    now.tenantId === session.tenantId &&
    now.token === session.token
  );
}

export function isImpersonating(): boolean {
  return useAuthStore.getState().impersonation?.active === true;
}

export interface Renewal {
  /** Settles when the renewal ends: with its verdict, or `undecided` when it was cancelled. */
  readonly settled: Promise<RenewalOutcome>;
}

interface RenewalInProgress extends Renewal {
  readonly settle: (outcome: RenewalOutcome) => void;
  readonly sendRefresh: (renewal: Renewal) => void;
  readonly stopListening: () => void;
  /** Answers without a verdict so far. */
  count: number;
  /** How the last refresh ended; `null` while one is out. */
  last: NoVerdict | null;
  wait: ClockTimer | null;
  tryNowWait: ClockTimer | null;
}

let _renewal: RenewalInProgress | null = null;

/** The renewal in progress in this tab, or `null`. While there is one, only it sends a refresh. */
export function currentRenewal(): Renewal | null {
  return _renewal;
}

/** The session checks that sign out by themselves if the server refuses the session. */
const _signOutClaims = new Set<object>();

/**
 * For the session check (design D5): while its claim is held, neither the renewal nor a refused
 * request signs out. The check does it, with its own reason and after the agent's teardown. Returns
 * the function that gives the claim up.
 */
export function claimSignOut(): () => void {
  const claim = {};
  _signOutClaims.add(claim);
  return () => {
    _signOutClaims.delete(claim);
  };
}

/** Whether a session check signs out by itself; see {@link claimSignOut}. */
export function isSignOutClaimed(): boolean {
  return _signOutClaims.size > 0;
}

function open(sendRefresh: (renewal: Renewal) => void): RenewalInProgress {
  const owner = heldSession();
  // Sign-out, another user, a token the renewal did not bring, or an impersonation cancels it.
  const stopWatching = useAuthStore.subscribe(() => {
    if (isImpersonating() || !isStillHeld(owner)) endRenewal('undecided');
  });
  const onVisible = () => {
    if (document.visibilityState !== 'visible') return;
    _renewal?.wait?.check();
    _renewal?.tryNowWait?.check();
  };
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('online', onNetworkBack);

  let settle: (outcome: RenewalOutcome) => void = () => undefined;
  const settled = new Promise<RenewalOutcome>((resolve) => {
    settle = resolve;
  });
  return {
    settled,
    settle,
    sendRefresh,
    stopListening: () => {
      stopWatching();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onNetworkBack);
    },
    count: 0,
    last: null,
    wait: null,
    tryNowWait: null,
  };
}

function phaseOf(renewal: RenewalInProgress): RenewalPhase {
  return renewal.count >= RENEWAL_TIMING.answersBeforePause ? 'paused' : 'waiting';
}

/**
 * Counts one refresh without a verdict, and opens the renewal if there is none. The refresh may
 * still be out (no answer for 10 s): the next wait starts only with {@link waitForNextRefresh}.
 */
export function countNoVerdict(sendRefresh: (renewal: Renewal) => void): Renewal {
  _renewal ??= open(sendRefresh);
  _renewal.count += 1;
  useSessionRenewalStore.setState({ ...IDLE, phase: phaseOf(_renewal) });
  return _renewal;
}

function retryAfterMs(end: NoVerdict): number | null {
  if (end.retryAfterSeconds === null) return null;
  return Math.min(end.retryAfterSeconds * 1000, RENEWAL_TIMING.retryAfterCapMs);
}

/** The time until the next refresh. The random part is only ever added (design D2). */
function nextWaitMs(count: number, asked: number | null): number {
  let base: number;
  let spread: number;
  if (count >= RENEWAL_TIMING.answersBeforePause) {
    base = Math.max(asked ?? 0, RENEWAL_TIMING.pausedBaseMs);
    spread = base / 2;
  } else if (asked !== null) {
    base = asked;
    spread = Math.max(base / 2, RENEWAL_TIMING.retryAfterMinSpreadMs);
  } else {
    base = RENEWAL_TIMING.baseMs * 2 ** (count - 1);
    spread = base;
  }
  return Math.round(base + Math.random() * spread);
}

/** Starts the wait after a refresh of the renewal ended without a verdict. */
export function waitForNextRefresh(end: NoVerdict): void {
  const renewal = _renewal;
  if (!renewal) return;
  const asked = retryAfterMs(end);
  renewal.last = end;
  armWait(renewal, nextWaitMs(renewal.count, asked));
  if (phaseOf(renewal) === 'paused') {
    renewal.tryNowWait = startClockTimer(asked ?? RENEWAL_TIMING.tryNowAfterMs, () =>
      useSessionRenewalStore.setState({ canTryNow: true }),
    );
  }
}

function armWait(renewal: RenewalInProgress, ms: number): void {
  renewal.wait?.cancel();
  renewal.wait = startClockTimer(ms, () => sendNext(renewal));
  useSessionRenewalStore.setState({ nextRefreshAt: Date.now() + ms });
}

function stopTimers(renewal: RenewalInProgress): void {
  renewal.wait?.cancel();
  renewal.tryNowWait?.cancel();
  renewal.wait = null;
  renewal.tryNowWait = null;
}

function sendNext(renewal: RenewalInProgress): void {
  stopTimers(renewal);
  renewal.last = null;
  useSessionRenewalStore.setState({ nextRefreshAt: null, canTryNow: false });
  renewal.sendRefresh(renewal);
}

/** Sends the paused renewal's next refresh now, if {@link SessionRenewalState.canTryNow} allows it. */
export function tryNow(): void {
  if (_renewal && useSessionRenewalStore.getState().canTryNow) sendNext(_renewal);
}

/**
 * The browser reports that the network is back. Only a hint, and only for a refresh that got no HTTP
 * answer: it brings the next one forward, never back, and the count starts again. One that fell due
 * during a sleep, and whose timer has not run yet, gets its time within the 10 s too.
 */
function onNetworkBack(): void {
  const renewal = _renewal;
  if (!renewal?.last || renewal.last.answered) return;

  renewal.count = 0;
  renewal.tryNowWait?.cancel();
  renewal.tryNowWait = null;
  useSessionRenewalStore.setState({ phase: phaseOf(renewal), canTryNow: false });

  const { onlineWithinMs, onlineMinGapMs } = RENEWAL_TIMING;
  const sinceSent = Math.max(Date.now() - renewal.last.sentAt, 0);
  const ms = Math.max(Math.round(Math.random() * onlineWithinMs), onlineMinGapMs - sinceSent);
  const { nextRefreshAt } = useSessionRenewalStore.getState();
  const isOverdue = nextRefreshAt !== null && nextRefreshAt <= Date.now();
  if (nextRefreshAt === null || isOverdue || Date.now() + ms < nextRefreshAt) {
    armWait(renewal, ms);
  }
}

/**
 * Ends the renewal, if there is one, and answers everything that waited for it. For `renewed` it is
 * called just before the token is applied, so that token is not taken for one it did not bring.
 */
export function endRenewal(outcome: RenewalOutcome): void {
  const renewal = _renewal;
  if (!renewal) return;
  _renewal = null;
  stopTimers(renewal);
  renewal.stopListening();
  useSessionRenewalStore.setState(IDLE);
  renewal.settle(outcome);
}
