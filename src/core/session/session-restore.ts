import { useAuthStore } from '@/core/auth/auth-store';
import { renewAccessToken, type RenewalOutcome } from '@/core/api/client';
import { currentRenewal } from '@/core/api/session-renewal';

/**
 * Silent session restore after a page load.
 *
 * Credentials are not persisted (see `auth-store`), so a reloaded tab rehydrates with a `user` but
 * no access token. Rather than treating that as signed out, we exchange the httpOnly refresh cookie
 * (ADR-0009 W1) for a fresh token before deciding.
 *
 * Memoised in a module variable so the several `AuthGuard` boundaries a route tree may mount share
 * one attempt: concurrent callers await the same in-flight promise, and callers arriving after it
 * settles get the cached verdict rather than firing a second refresh. The memo intentionally lives
 * for the whole page load — a failed restore means "this page load has no session", and retrying it
 * per mount would hammer the endpoint on every re-render of a redirecting guard.
 *
 * A refresh without a verdict settles nothing: the attempt goes on as the renewal, and the promise
 * settles when that ends (change `console-waits-when-sign-in-is-limited`, design D5).
 */
let _restorePromise: Promise<boolean> | null = null;
/** Whether the memoised verdict is that there is no session. */
let _isRefused = false;

const holdsUsableToken = (): boolean => {
  const { accessToken, isTokenExpired } = useAuthStore.getState();
  return accessToken !== null && !isTokenExpired();
};

/** The outcome of the refresh, or of the renewal that follows when it has no verdict. */
async function renewUntilVerdict(): Promise<RenewalOutcome> {
  const outcome = await renewAccessToken();
  return outcome === 'undecided' ? (currentRenewal()?.settled ?? outcome) : outcome;
}

async function attemptRestore(): Promise<boolean> {
  // Nothing to restore: a fresh browser must never pay a round-trip.
  if (!useAuthStore.getState().hasSession()) return false;

  // Already holding a usable token (in-app navigation, or another tab refreshed first).
  if (holdsUsableToken()) return true;

  // Delegate rather than reimplement: `renewAccessToken` owns the per-tab promise dedupe and the
  // cross-tab Web Locks serialisation, and broadcasts to sibling tabs on success.
  const outcome = await renewUntilVerdict();
  // Nothing was refused if the renewal was cancelled by a sign-in, or an impersonation is on: the
  // token of either is in memory.
  const isHeld = useAuthStore.getState().accessToken !== null;
  return outcome === 'renewed' || (outcome === 'undecided' && isHeld);
}

export function restoreSession(): Promise<boolean> {
  if (_restorePromise) return _restorePromise;

  const attempt = attemptRestore();
  _restorePromise = attempt;
  void attempt.then((isRestored) => {
    if (_restorePromise === attempt) _isRefused = !isRestored;
  });
  return attempt;
}

/**
 * Drops the memoised verdict, so the next call judges the session afresh. Used by tests to isolate
 * cases; in the app it is driven by the subscription below.
 */
export function resetSessionRestore(): void {
  _restorePromise = null;
  _isRefused = false;
}

/**
 * A sign-in or sign-out inside the same page load invalidates a cached verdict — without this, a
 * user who lands on `/login` (restore resolved `false`), signs in, and navigates to a guarded route
 * would be judged by the PREVIOUS session's outcome and bounced straight back to `/login`. The same
 * user signing in again brings only a new token, which makes a refused verdict just as old.
 */
useAuthStore.subscribe((state, previous) => {
  const isNewToken = state.accessToken !== null && state.accessToken !== previous.accessToken;
  if (state.user?.id !== previous.user?.id || (_isRefused && isNewToken)) resetSessionRestore();
});
