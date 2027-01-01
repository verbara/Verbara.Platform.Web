import { useAuthStore } from '@/core/auth/auth-store';
import type { RenewalOutcome } from '@/core/api/client';
import { restoreSession, resetSessionRestore } from './session-restore';

const renewAccessToken = vi.hoisted(() => vi.fn<() => Promise<RenewalOutcome>>());
vi.mock('@/core/api/client', () => ({ renewAccessToken }));

const A_USER = { id: '1', email: 'a@b.com', displayName: 'Test', role: 'admin' } as const;

/** Puts the store in the shape a reload leaves behind: a user, but no credentials. */
function rehydratedWithoutToken(): void {
  useAuthStore.setState({
    user: A_USER,
    tenantId: 'tenant-1',
    permissions: [],
    features: {},
    accessToken: null,
    tokenExpiry: null,
  });
}

describe('restoreSession', () => {
  beforeEach(() => {
    resetSessionRestore();
    renewAccessToken.mockReset();
    useAuthStore.getState().logout();
  });

  it('should_NotIssueRefresh_WhenNoPersistedSession', async () => {
    await expect(restoreSession()).resolves.toBe(false);
    expect(renewAccessToken).not.toHaveBeenCalled();
  });

  it('should_MintToken_WhenRehydratedWithoutToken', async () => {
    rehydratedWithoutToken();
    renewAccessToken.mockResolvedValue('renewed');

    await expect(restoreSession()).resolves.toBe(true);
    expect(renewAccessToken).toHaveBeenCalledTimes(1);
  });

  it('should_IssueSingleRefresh_WhenCalledConcurrently', async () => {
    rehydratedWithoutToken();
    let release!: (value: RenewalOutcome) => void;
    renewAccessToken.mockReturnValue(
      new Promise<RenewalOutcome>((resolve) => {
        release = resolve;
      }),
    );

    // Several AuthGuard boundaries mounting in the same tick.
    const inFlight = [restoreSession(), restoreSession(), restoreSession()];
    release('renewed');

    await expect(Promise.all(inFlight)).resolves.toEqual([true, true, true]);
    expect(renewAccessToken).toHaveBeenCalledTimes(1);
  });

  it('should_ReuseVerdict_WhenCalledAfterSettling', async () => {
    rehydratedWithoutToken();
    renewAccessToken.mockResolvedValue('renewed');

    await restoreSession();
    await expect(restoreSession()).resolves.toBe(true);
    expect(renewAccessToken).toHaveBeenCalledTimes(1);
  });

  it('should_ResolveFalseWithoutRetrying_WhenRefreshFails', async () => {
    rehydratedWithoutToken();
    renewAccessToken.mockResolvedValue('refused');

    await expect(restoreSession()).resolves.toBe(false);
    // A failed restore is the verdict for this page load — re-mounting a redirecting guard must not
    // hammer the endpoint.
    await expect(restoreSession()).resolves.toBe(false);
    expect(renewAccessToken).toHaveBeenCalledTimes(1);
  });

  it('should_InvalidateVerdict_WhenUserSignsInAfterFailedRestore', async () => {
    // The loop this guards against: restore fails, user lands on /login, signs in, then navigates to
    // a guarded route — which must not be judged by the previous session's verdict.
    rehydratedWithoutToken();
    renewAccessToken.mockResolvedValue('refused');
    await expect(restoreSession()).resolves.toBe(false);

    useAuthStore
      .getState()
      .setAuth('fresh-token', Date.now() + 3600_000, { ...A_USER, id: '2' }, 'tenant-1', [], {});

    await expect(restoreSession()).resolves.toBe(true);
  });

  it('should_SkipRefresh_WhenTokenAlreadyUsable', async () => {
    useAuthStore
      .getState()
      .setAuth('live-token', Date.now() + 3600_000, A_USER, 'tenant-1', [], {});

    await expect(restoreSession()).resolves.toBe(true);
    expect(renewAccessToken).not.toHaveBeenCalled();
  });
});
