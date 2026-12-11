import { auditAccess, isHostTenant, useAuthStore } from './auth-store';
import { endImpersonationLocally } from './end-impersonation-locally';
import { queryClient } from '@/core/api/query-client';
import { setBrandingFetch, useBrandingStore } from '@/core/branding';

const PERSIST_KEY = 'verbara-auth';

/** The raw persisted entry, as any script on the origin would read it. */
function readPersistedEntry(): { state?: Record<string, unknown>; version?: number } | null {
  const raw = sessionStorage.getItem(PERSIST_KEY);
  return raw === null ? null : JSON.parse(raw);
}

const A_USER = { id: '1', email: 'a@b.com', displayName: 'Test', role: 'admin' } as const;

describe('AuthStore', () => {
  beforeEach(() => useAuthStore.getState().logout());

  it('should_StoreAccessToken_WhenSetAuthCalled', () => {
    useAuthStore
      .getState()
      .setAuth(
        'token-123',
        Date.now() + 3600_000,
        { id: '1', email: 'a@b.com', displayName: 'Test', role: 'admin' },
        'tenant-1',
        ['users.read', 'users.write'],
        { conversations: true, dialer: false },
      );
    expect(useAuthStore.getState().accessToken).toBe('token-123');
    expect(useAuthStore.getState().tenantId).toBe('tenant-1');
    expect(useAuthStore.getState().permissions).toEqual(['users.read', 'users.write']);
  });

  it('should_ClearState_WhenLogoutCalled', () => {
    useAuthStore
      .getState()
      .setAuth(
        'token-123',
        Date.now() + 3600_000,
        { id: '1', email: 'a@b.com', displayName: 'Test', role: 'admin' },
        'tenant-1',
        ['users.read'],
        {},
      );
    useAuthStore.getState().logout();
    expect(useAuthStore.getState().accessToken).toBeNull();
    expect(useAuthStore.getState().user).toBeNull();
    expect(useAuthStore.getState().features).toEqual({});
    expect(useAuthStore.getState().permissions).toEqual([]);
    expect(useAuthStore.getState().mfaPending).toBeNull();
  });

  it('should_CheckPermissions_WhenHasPermissionCalled', () => {
    useAuthStore
      .getState()
      .setAuth(
        'token',
        Date.now() + 3600_000,
        { id: '1', email: '', displayName: 'T', role: 'admin' },
        't1',
        ['users.read', 'cdr.read'],
        {},
      );
    expect(useAuthStore.getState().hasPermission('users.read')).toBe(true);
    expect(useAuthStore.getState().hasPermission('users.delete')).toBe(false);
  });

  it('should_ReturnExpired_WhenTokenPastExpiry', () => {
    useAuthStore.getState().setAuth(
      'token',
      Date.now() - 1000, // expired
      { id: '1', email: '', displayName: 'T', role: 'admin' },
      't1',
      [],
      {},
    );
    expect(useAuthStore.getState().isTokenExpired()).toBe(true);
  });

  it('should_ReturnNotExpired_WhenTokenValid', () => {
    useAuthStore.getState().setAuth(
      'token',
      Date.now() + 3600_000, // 1 hour from now
      { id: '1', email: '', displayName: 'T', role: 'admin' },
      't1',
      [],
      {},
    );
    expect(useAuthStore.getState().isTokenExpired()).toBe(false);
  });

  it('should_ManageMfaPending_WhenSetAndCleared', () => {
    useAuthStore.getState().setMfaPending('mfa-token-123', 'user@example.com');
    expect(useAuthStore.getState().mfaPending).toEqual({
      mfaToken: 'mfa-token-123',
      email: 'user@example.com',
    });

    useAuthStore.getState().clearMfaPending();
    expect(useAuthStore.getState().mfaPending).toBeNull();
  });

  it('should_KeepTheSignInTenantInMfaPending_WhenOneIsGiven', () => {
    useAuthStore.getState().setMfaPending('mfa-token-123', 'user@example.com', 'acme');
    const withTenant = useAuthStore.getState().mfaPending;
    useAuthStore.getState().setMfaPending('mfa-token-456', 'user@example.com', null);
    const withoutTenant = useAuthStore.getState().mfaPending;

    expect({ withTenant, withoutTenant }).toStrictEqual({
      withTenant: { mfaToken: 'mfa-token-123', email: 'user@example.com', tenantId: 'acme' },
      withoutTenant: { mfaToken: 'mfa-token-456', email: 'user@example.com' },
    });
  });

  it('should_ClearMfaPending_WhenSetAuthCalled', () => {
    useAuthStore.getState().setMfaPending('mfa-token-123', 'user@example.com');
    useAuthStore
      .getState()
      .setAuth(
        'token',
        Date.now() + 3600_000,
        { id: '1', email: 'user@example.com', displayName: 'T', role: 'admin' },
        't1',
        [],
        {},
      );
    expect(useAuthStore.getState().mfaPending).toBeNull();
  });

  it('should_StoreSessionIdleTimeout_WhenSetAuthCalledWithValue', () => {
    useAuthStore
      .getState()
      .setAuth(
        'token',
        Date.now() + 3600_000,
        { id: '1', email: 'a@b.com', displayName: 'Test', role: 'admin' },
        'tenant-1',
        ['users.read'],
        {},
        45,
      );
    expect(useAuthStore.getState().sessionIdleTimeoutMinutes).toBe(45);
  });

  it('should_ClearSessionIdleTimeout_WhenLogoutCalled', () => {
    useAuthStore
      .getState()
      .setAuth(
        'token',
        Date.now() + 3600_000,
        { id: '1', email: 'a@b.com', displayName: 'Test', role: 'admin' },
        'tenant-1',
        ['users.read'],
        {},
        45,
      );
    useAuthStore.getState().logout();
    expect(useAuthStore.getState().sessionIdleTimeoutMinutes).toBeNull();
  });

  it('should_PreserveSessionIdleTimeout_WhenSetAuthCalledWithoutValue', () => {
    useAuthStore
      .getState()
      .setAuth(
        'token',
        Date.now() + 3600_000,
        { id: '1', email: 'a@b.com', displayName: 'Test', role: 'admin' },
        'tenant-1',
        ['users.read'],
        {},
        45,
      );
    // Re-auth (e.g. token refresh) omitting the idle timeout must keep the prior value.
    useAuthStore
      .getState()
      .setAuth(
        'token-refreshed',
        Date.now() + 3600_000,
        { id: '1', email: 'a@b.com', displayName: 'Test', role: 'admin' },
        'tenant-1',
        ['users.read'],
        {},
      );
    expect(useAuthStore.getState().sessionIdleTimeoutMinutes).toBe(45);
  });

  it('logout_ShouldRestoreTheVerbaraBrand_WhenNoShellIsMountedToSeeIt', async () => {
    // The user menu signs out and navigates to /login without a reload, unmounting the shell's
    // BrandingSync; the brand must not depend on it (licensee-branding-in-the-console, design D2).
    setBrandingFetch(
      async () =>
        new Response(JSON.stringify({ displayName: 'Acme', primaryColor: '#336699' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    await useBrandingStore.getState().lookupTenant('acme');
    expect(useBrandingStore.getState()).toMatchObject({ source: 'tenant', key: 'acme' });
    expect(document.documentElement.style.getPropertyValue('--color-brand')).toBe('#336699');

    useAuthStore.getState().logout();

    expect(useBrandingStore.getState()).toMatchObject({
      brand: null,
      source: 'default',
      key: null,
    });
    expect(document.documentElement.style.getPropertyValue('--color-brand')).toBe('');
  });

  describe('persistence', () => {
    it('should_OmitCredentials_WhenSetAuthPersists', () => {
      useAuthStore
        .getState()
        .setAuth('token-123', Date.now() + 3600_000, A_USER, 'tenant-1', ['users.read'], {
          dialer: true,
        });

      const entry = readPersistedEntry();
      expect(entry?.state).toBeDefined();
      // Non-secret session facts survive — the restore path rebuilds from user + tenantId +
      // features, so dropping these would break it.
      expect(entry?.state).toMatchObject({
        user: A_USER,
        tenantId: 'tenant-1',
        permissions: ['users.read'],
        features: { dialer: true },
      });
      // Credentials never reach storage.
      expect(entry?.state).not.toHaveProperty('accessToken');
      expect(entry?.state).not.toHaveProperty('tokenExpiry');
      expect(entry?.state).not.toHaveProperty('mfaPending');
      expect(entry?.state).not.toHaveProperty('impersonation');
      // Belt and braces: the token value must not appear anywhere in the serialised blob.
      expect(sessionStorage.getItem(PERSIST_KEY)).not.toContain('token-123');
    });

    it('should_OmitMfaToken_WhenMfaPendingPersists', () => {
      useAuthStore.getState().setMfaPending('mfa-token-123', 'user@example.com', 'acme');

      expect(readPersistedEntry()?.state).not.toHaveProperty('mfaPending');
      expect(sessionStorage.getItem(PERSIST_KEY)).not.toContain('mfa-token-123');
    });

    it('should_OmitOriginalToken_WhenImpersonationPersists', () => {
      useAuthStore
        .getState()
        .setAuth('operator-token', Date.now() + 3600_000, A_USER, 'tenant-1', [], {});
      useAuthStore.getState().startImpersonation(
        {
          accessToken: 'impersonated-token',
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
          targetTenantId: 'tenant-9',
          targetTenantName: 'ACME',
        },
        'operator-token',
        'tenant-1',
      );

      expect(readPersistedEntry()?.state).not.toHaveProperty('impersonation');
      const raw = sessionStorage.getItem(PERSIST_KEY);
      expect(raw).not.toContain('operator-token');
      expect(raw).not.toContain('impersonated-token');
    });

    it('should_StripSecrets_WhenMigratingLegacyV0Entry', async () => {
      // A v0 entry as the previous build wrote it: the whole state, credentials included.
      sessionStorage.setItem(
        PERSIST_KEY,
        JSON.stringify({
          state: {
            accessToken: 'legacy-token',
            tokenExpiry: Date.now() + 3600_000,
            user: A_USER,
            tenantId: 'tenant-1',
            permissions: ['users.read'],
            features: { dialer: true },
            rememberMe: false,
            mfaPending: { mfaToken: 'legacy-mfa', email: 'a@b.com' },
            impersonation: null,
            sessionIdleTimeoutMinutes: 45,
          },
          version: 0,
        }),
      );

      await useAuthStore.persist.rehydrate();

      // In memory: the legacy credential is gone, the session identity survives so the restore
      // path can mint a fresh token from the refresh cookie.
      expect(useAuthStore.getState().accessToken).toBeNull();
      expect(useAuthStore.getState().tokenExpiry).toBeNull();
      expect(useAuthStore.getState().mfaPending).toBeNull();
      expect(useAuthStore.getState().user).toEqual(A_USER);
      expect(useAuthStore.getState().tenantId).toBe('tenant-1');
      expect(useAuthStore.getState().features).toEqual({ dialer: true });
      expect(useAuthStore.getState().sessionIdleTimeoutMinutes).toBe(45);
      expect(useAuthStore.getState().hasSession()).toBe(true);
    });

    it('should_RehydrateVerbatim_WhenEntryComesFromANewerVersion', async () => {
      // The rollback case. zustand only calls `migrate` when the stored version differs from the
      // configured one — so it also runs on a DOWNGRADE, where "strip the v0 secrets" must not
      // apply. The entry is already partialized (a newer build wrote it), so it is handed back
      // untouched and the session survives the rollback instead of being silently dropped.
      sessionStorage.setItem(
        PERSIST_KEY,
        JSON.stringify({
          state: {
            user: A_USER,
            tenantId: 'tenant-1',
            permissions: ['users.read'],
            features: { dialer: true },
            rememberMe: true,
            sessionIdleTimeoutMinutes: 45,
          },
          version: 99,
        }),
      );

      await useAuthStore.persist.rehydrate();

      expect(useAuthStore.getState().user).toEqual(A_USER);
      expect(useAuthStore.getState().tenantId).toBe('tenant-1');
      expect(useAuthStore.getState().permissions).toEqual(['users.read']);
      expect(useAuthStore.getState().features).toEqual({ dialer: true });
      expect(useAuthStore.getState().rememberMe).toBe(true);
      expect(useAuthStore.getState().sessionIdleTimeoutMinutes).toBe(45);
      expect(useAuthStore.getState().hasSession()).toBe(true);
      // Nothing was persisted to carry a credential, and none appeared.
      expect(useAuthStore.getState().accessToken).toBeNull();
    });

    it('should_ReportNoSession_WhenNothingPersisted', () => {
      sessionStorage.clear();
      expect(useAuthStore.getState().hasSession()).toBe(false);
    });
  });

  it('should_RestoreOperatorToken_WhenImpersonationEndedInSameSession', () => {
    useAuthStore
      .getState()
      .setAuth('operator-token', Date.now() + 3600_000, A_USER, 'tenant-1', [], {});
    useAuthStore.getState().startImpersonation(
      {
        accessToken: 'impersonated-token',
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        targetTenantId: 'tenant-9',
        targetTenantName: 'ACME',
      },
      'operator-token',
      'tenant-1',
    );
    expect(useAuthStore.getState().accessToken).toBe('impersonated-token');

    // In-memory `originalToken` is untouched by the persistence change, so ending impersonation
    // inside one page session still works without a network round-trip.
    useAuthStore.getState().endImpersonation();
    expect(useAuthStore.getState().accessToken).toBe('operator-token');
    expect(useAuthStore.getState().tenantId).toBe('tenant-1');
    expect(useAuthStore.getState().impersonation).toBeNull();
  });

  describe('impersonation (H17, H18)', () => {
    const OPERATOR_EXPIRY = Date.now() + 3600_000;
    const IMPERSONATION_EXPIRY = Date.now() + 600_000;

    function impersonateTenant9(): void {
      useAuthStore
        .getState()
        .setAuth('operator-token', OPERATOR_EXPIRY, A_USER, 'tenant-1', [], {});
      useAuthStore.getState().startImpersonation(
        {
          accessToken: 'impersonated-token',
          expiresAt: new Date(IMPERSONATION_EXPIRY).toISOString(),
          targetTenantId: 'tenant-9',
          targetTenantName: 'ACME',
        },
        'operator-token',
        'tenant-1',
      );
    }

    it('should_RestoreTheOperatorTokenExpiry_WhenTheImpersonationEnds', () => {
      impersonateTenant9();
      expect(useAuthStore.getState().tokenExpiry).toBe(IMPERSONATION_EXPIRY);

      useAuthStore.getState().endImpersonation();

      expect(useAuthStore.getState().accessToken).toBe('operator-token');
      expect(useAuthStore.getState().tokenExpiry).toBe(OPERATOR_EXPIRY);
    });

    it('should_PersistTheOperatorTenant_WhileAnImpersonationIsActive', () => {
      impersonateTenant9();

      // The live tenant is the target's (the hub's principal key and readers rely on it) ...
      expect(useAuthStore.getState().tenantId).toBe('tenant-9');
      // ... but a reload restores the operator's own session, so what it reads names theirs.
      expect(readPersistedEntry()?.state?.tenantId).toBe('tenant-1');
    });

    it('should_PersistTheLiveTenant_WhenNoImpersonationIsActive', () => {
      impersonateTenant9();
      useAuthStore.getState().endImpersonation();
      useAuthStore
        .getState()
        .setAuth('operator-token', OPERATOR_EXPIRY, A_USER, 'tenant-2', [], {});

      expect(readPersistedEntry()?.state?.tenantId).toBe('tenant-2');
    });

    describe('cached current user (me)', () => {
      afterEach(() => vi.restoreAllMocks());

      /** Records the access token held at the moment the queries were reset, so a test can tell the
       *  refetch it triggers runs as the identity the store now holds. */
      function spyOnMeReset(): { tokens: (string | null)[] } {
        const seen = { tokens: [] as (string | null)[] };
        vi.spyOn(queryClient, 'resetQueries').mockImplementation(async () => {
          seen.tokens.push(useAuthStore.getState().accessToken);
        });
        return seen;
      }

      it('should_ResetTheCachedMe_WhenAnImpersonationStarts', () => {
        const seen = spyOnMeReset();

        impersonateTenant9();

        expect(seen.tokens).toEqual(['impersonated-token']);
      });

      it('should_ResetTheCachedMe_WhenTheImpersonationEnds', () => {
        impersonateTenant9();
        const seen = spyOnMeReset();

        useAuthStore.getState().endImpersonation();

        expect(seen.tokens).toEqual(['operator-token']);
      });

      it('should_ResetTheCachedMe_WhenTheImpersonationEndsLocally', () => {
        impersonateTenant9();
        const seen = spyOnMeReset();

        expect(endImpersonationLocally()).toBe(true);

        expect(seen.tokens).toEqual(['operator-token']);
      });

      it('should_NotResetTheCachedMe_WhenNoImpersonationIsActive', () => {
        const seen = spyOnMeReset();

        useAuthStore.getState().endImpersonation();

        expect(seen.tokens).toEqual([]);
      });
    });
  });
});

// Change `tenants-read-their-own-audit`, design D5: the session's tenant type and the two selectors
// the console derives the audit affordances from.
describe('AuthStore tenant type and audit access', () => {
  const BOTH = ['system:audit:view', 'system:audit:export'];

  beforeEach(() => useAuthStore.getState().logout());

  function signIn(tenantType: string | null | undefined, permissions = BOTH) {
    useAuthStore
      .getState()
      .setAuth('t', Date.now() + 3600_000, A_USER, 'tenant-1', permissions, {}, null, tenantType);
  }

  function impersonate(readOnly: boolean) {
    useAuthStore.getState().startImpersonation(
      {
        accessToken: 'imp',
        expiresAt: new Date(Date.now() + 3600_000).toISOString(),
        targetTenantId: 'acme',
        targetTenantName: 'Acme',
        readOnly,
      },
      't',
      'tenant-1',
    );
  }

  it('should_StoreTheTenantType_WhenSignInReportsIt', () => {
    signIn('partner');
    expect(useAuthStore.getState().tenantType).toBe('partner');
  });

  it('should_KeepTheTenantType_WhenARefreshOmitsIt', () => {
    signIn('platform');
    useAuthStore
      .getState()
      .setAuth('t2', Date.now() + 3600_000, A_USER, 'tenant-1', BOTH, {}, undefined, undefined);
    expect(useAuthStore.getState().tenantType).toBe('platform');
  });

  it('should_MakeTheTenantTypeUnknown_WhenASignInDoesNotReportIt', () => {
    signIn('platform');
    signIn(null);
    expect(useAuthStore.getState().tenantType).toBeNull();
  });

  it('should_MakeTheTenantTypeUnknown_WhenTheValueIsNotRecognised', () => {
    signIn('Platform');
    expect(useAuthStore.getState().tenantType).toBeNull();
  });

  it('should_ClearTheTenantType_WhenSigningOut', () => {
    signIn('platform');
    useAuthStore.getState().logout();
    expect(useAuthStore.getState().tenantType).toBeNull();
  });

  it('should_PersistTheTenantType_WhenTheSessionIsWritten', () => {
    signIn('customer');
    expect(readPersistedEntry()?.state?.tenantType).toBe('customer');
  });

  it('should_KeepTheOperatorsTenantType_WhenAnImpersonationStartsAndEnds', () => {
    signIn('platform');
    impersonate(false);
    expect(useAuthStore.getState().tenantType).toBe('platform');
    useAuthStore.getState().endImpersonation();
    expect(useAuthStore.getState().tenantType).toBe('platform');
  });

  it.each([
    ['platform', true],
    ['partner', false],
    ['customer', false],
    [null, false],
  ] as const)('isHostTenant_ShouldReturnExpected_WhenTheTypeIs%s (%s)', (type, expected) => {
    signIn(type, [...BOTH, 'platform:tenant:manage']);
    expect(isHostTenant(useAuthStore.getState())).toBe(expected);
  });

  it('isHostTenant_ShouldBeFalse_WhenTheHostImpersonates', () => {
    signIn('platform');
    impersonate(false);
    expect(isHostTenant(useAuthStore.getState())).toBe(false);
  });

  it('auditAccess_ShouldFollowThePermissions_WhenNoImpersonationIsActive', () => {
    signIn('customer');
    expect(auditAccess(useAuthStore.getState())).toEqual({ canView: true, canExport: true });
    signIn('customer', ['system:audit:view']);
    expect(auditAccess(useAuthStore.getState())).toEqual({ canView: true, canExport: false });
    signIn('customer', []);
    expect(auditAccess(useAuthStore.getState())).toEqual({ canView: false, canExport: false });
  });

  // The four impersonation rows of the design D5 table.
  it.each([
    ['platform', false, { canView: true, canExport: true }],
    ['platform', true, { canView: true, canExport: false }],
    ['partner', false, { canView: false, canExport: false }],
    [null, false, { canView: false, canExport: false }],
  ] as const)(
    'auditAccess_ShouldMatchTheD5Table_WhenImpersonating (type %s, readOnly %s)',
    (type, readOnly, expected) => {
      signIn(type);
      impersonate(readOnly);
      expect(auditAccess(useAuthStore.getState())).toEqual(expected);
    },
  );

  it('auditAccess_ShouldReturnToThePermissions_WhenAPartnerImpersonationEnds', () => {
    signIn('partner');
    impersonate(false);
    useAuthStore.getState().endImpersonation();
    expect(auditAccess(useAuthStore.getState())).toEqual({ canView: true, canExport: true });
  });
});
