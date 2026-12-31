import { startClockTimer } from './clock-timer';
import { RENEWAL_TIMING } from './session-renewal';

/**
 * Who may use the browser's one refresh cookie now (change `console-waits-when-sign-in-is-limited`,
 * design D6, rule 2). A refresh and a sign-in both read or write it, so they take turns: in this tab
 * always, and with the other tabs where the browser has Web Locks. The last sign-in goes last, so the
 * cookie that stays is its own.
 */

const LOCK_NAME = 'verbara-refresh';

/** One refresh of this tab, from its place in the queue for the lock to its end. */
export interface RefreshTurn {
  /** Aborted by a sign-in that waited long enough: the refresh is then not sent, or given up. */
  readonly controller: AbortController;
  /** When its request was sent; `null` while it still waits for the lock. */
  sentAt: number | null;
}

let _turn: (RefreshTurn & { ended: Promise<void> }) | null = null;
/** The sign-in this tab is sending or about to send. */
let _signIn: Promise<void> | null = null;

const ignore = () => undefined;

/** Runs `body` once no other refresh of this tab, nor of another tab under Web Locks, is out. */
export async function takeRefreshTurn<T>(body: (turn: RefreshTurn) => Promise<T>): Promise<T> {
  // Without Web Locks this is what keeps two requests of one tab from using the cookie at once.
  for (let busy = _signIn ?? _turn?.ended; busy; busy = _signIn ?? _turn?.ended) await busy;

  const turn = {
    controller: new AbortController(),
    sentAt: null,
    ended: Promise.resolve(),
  };
  _turn = turn;
  const run = (async () =>
    typeof navigator !== 'undefined' && navigator.locks
      ? navigator.locks.request(LOCK_NAME, () => body(turn))
      : body(turn))();
  turn.ended = run.then(ignore, ignore).finally(() => {
    _turn = null;
  });
  return run;
}

/**
 * Resolves when this tab has no refresh out. One that has been out for 10 s is aborted, and so is one
 * that is still out 10 s from now. An aborted refresh no longer changes the cookie.
 */
export async function ownRefreshEnded(): Promise<void> {
  const turn = _turn;
  if (!turn) return;

  const { signInWaitMs } = RENEWAL_TIMING;
  const left = turn.sentAt === null ? signInWaitMs : turn.sentAt + signInWaitMs - Date.now();
  await new Promise<void>((resolve) => {
    const limit = startClockTimer(Math.min(Math.max(left, 0), signInWaitMs), () => {
      turn.controller.abort();
      resolve();
    });
    void turn.ended.then(() => {
      limit.cancel();
      resolve();
    });
  });
}

/** The sign-in's request, given up after 150 s without an answer. */
async function fetchWithinLimit(input: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const limit = startClockTimer(RENEWAL_TIMING.givenUpAfterMs, () => controller.abort());
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    limit.cancel();
  }
}

/**
 * Sends a request that signs in and can set the refresh cookie, after the refreshes that are out. It
 * holds the Web Lock until it is answered, so the next refresh carries its cookie. After 10 s it
 * aborts this tab's refresh and goes without waiting any longer; another tab's is left alone.
 *
 * It settles as `fetch` does. `withdrawn` is aborted when the user gives the sign-in up; it is read
 * only when the request is about to go, so one that was sent is never cut.
 */
export function sendSignIn(
  input: string,
  init: Omit<RequestInit, 'signal'>,
  withdrawn?: AbortSignal,
): Promise<Response> {
  const answer = new Promise<Response>((resolve) => {
    let sent: Promise<void> | null = null;
    /** Sends it once, unless it was withdrawn, and resolves when it is answered. */
    const send = (): Promise<void> => {
      if (!sent) {
        deadline.cancel();
        const request = withdrawn?.aborted
          ? Promise.reject<Response>(withdrawn.reason as Error)
          : fetchWithinLimit(input, init);
        sent = request.then(ignore, ignore);
        resolve(request);
      }
      return sent;
    };
    const deadline = startClockTimer(RENEWAL_TIMING.signInWaitMs, () => {
      _turn?.controller.abort();
      void send();
    });

    const ownEnded = _turn ? ownRefreshEnded() : null;
    if (typeof navigator !== 'undefined' && navigator.locks) {
      // The place in the queue is taken now, so a refresh asked for later goes later. If the lock
      // cannot be had, the sign-in goes without it.
      void (async () => navigator.locks.request(LOCK_NAME, send))().catch(send);
    } else if (ownEnded) {
      void ownEnded.then(send);
    } else {
      void send();
    }
  });

  const signIn = answer.then(ignore, ignore).finally(() => {
    if (_signIn === signIn) _signIn = null;
  });
  _signIn = signIn;
  return answer;
}
