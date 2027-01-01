import { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router';
import { useAuthStore } from './auth-store';
import { useSessionRenewalStore } from '@/core/api/session-renewal';
import { SessionRenewalNotice } from '@/core/session/session-renewal-notice';
import { restoreSession } from '@/core/session/session-restore';
import { PageSkeleton } from '@/core/ui/page-skeleton';

type SessionPhase = 'restoring' | 'authenticated' | 'unauthenticated';

/**
 * Resolves whether the current page load has a usable session.
 *
 * Credentials are no longer persisted, so a reloaded tab arrives with a `user` but no token. Rather
 * than reading that as signed out, we hold the route in `restoring` while `restoreSession` exchanges
 * the httpOnly refresh cookie for a fresh one. `restoreSession` is memoised per page load, so the
 * several guards a route tree mounts share a single refresh.
 *
 * A token in memory, expired or not, proves that this page load had a session, so the page stays on
 * screen while the console asks for a new one: unmounting it would lose what the user was writing
 * (change `console-waits-when-sign-in-is-limited`, design D5). Only a refusal takes it away.
 */
function useSessionPhase(): SessionPhase {
  const accessToken = useAuthStore((s) => s.accessToken);
  const isTokenExpired = useAuthStore((s) => s.isTokenExpired);
  const restorable = useAuthStore((s) => s.hasSession());

  // Checked before the memo so a sign-in later in the same page load is judged on its own merits.
  const tokenUsable = Boolean(accessToken) && !isTokenExpired();

  const [restoreFailed, setRestoreFailed] = useState(false);

  useEffect(() => {
    if (tokenUsable || !restorable) return;

    let cancelled = false;
    void restoreSession().then((restored) => {
      if (!cancelled && !restored) setRestoreFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [tokenUsable, restorable]);

  if (tokenUsable) return 'authenticated';
  if (!restorable || restoreFailed) return 'unauthenticated';
  return accessToken ? 'authenticated' : 'restoring';
}

/** What a page load shows until the session is restored: a skeleton, or the notice if that takes long. */
function RestoringSession() {
  const isWaiting = useSessionRenewalStore((s) => s.phase !== 'idle');
  if (!isWaiting) {
    // No copy on purpose: this state is normally visible for a few hundred milliseconds.
    return (
      <div data-session-restoring="true">
        <PageSkeleton variant="cards" rows={3} />
      </div>
    );
  }

  // A password sign-in is another route with its own limit, so it may work meanwhile. Signing out is
  // enough to get there: the guard redirects and keeps the location.
  return (
    <main
      data-session-restoring="true"
      className="flex min-h-screen items-center justify-center bg-slate-50 p-6 dark:bg-slate-900"
    >
      <SessionRenewalNotice onSignIn={() => useAuthStore.getState().logout()} />
    </main>
  );
}

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const phase = useSessionPhase();
  const location = useLocation();

  if (phase === 'restoring') return <RestoringSession />;

  if (phase === 'unauthenticated') {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return <>{children}</>;
}
