import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { useBrandingStore } from '@/core/branding';
import { clearSessionWork, clearWorkOfPreviousIdentity } from '@/core/session/session-work';
import { useTenantStore } from '@/core/tenant/tenant-store';

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  role: string;
}

export interface Features {
  [key: string]: boolean;
}

export interface ImpersonationState {
  active: boolean;
  targetTenantId: string;
  targetTenantName: string;
  originalToken: string;
  /**
   * The operator's own token expiry, restored with {@link originalToken} when the impersonation
   * ends, so a request after a long impersonation refreshes first instead of presenting an expired
   * token. In memory only, like the token itself (ADR-0011).
   */
  originalTokenExpiry: number | null;
  originalTenantId: string;
  expiresAt: number;
  readOnly: boolean;
}

/**
 * The type of the signed-in user's own tenant, as Platform reports it in the sign-in, MFA-verify and
 * refresh responses (`tenantType`, lowercase). `null` when unknown: an OIDC sign-in, or a Platform
 * that does not report it. Unknown is never treated as the host (fail closed).
 */
export type TenantType = 'platform' | 'partner' | 'customer';

interface AuthState {
  accessToken: string | null;
  tokenExpiry: number | null;
  user: UserProfile | null;
  tenantId: string | null;
  /**
   * The operator's own tenant type (see {@link TenantType}), `null` when unknown. An impersonation
   * never changes it: the console applies no refresh while one is active, so it stays the operator's.
   */
  tenantType: TenantType | null;
  permissions: string[];
  features: Features;
  rememberMe: boolean;
  /**
   * A password or single sign-on sign-in waiting for its MFA code. `tenantId` is the tenant the
   * sign-in named (sent as `X-Tenant-Id` on `/auth/login`, or the SSO fragment's `tenant_id`);
   * absent when it named none, so the verify request sends none either.
   */
  mfaPending: { mfaToken: string; email: string; tenantId?: string } | null;
  impersonation: ImpersonationState | null;
  sessionIdleTimeoutMinutes: number | null;

  setAuth: (
    accessToken: string,
    tokenExpiry: number,
    user: UserProfile,
    tenantId: string,
    permissions: string[],
    features: Features,
    sessionIdleTimeoutMinutes?: number | null,
    tenantType?: string | null,
  ) => void;
  setMfaPending: (mfaToken: string, email: string, tenantId?: string | null) => void;
  clearMfaPending: () => void;
  setRememberMe: (value: boolean) => void;
  logout: () => void;
  hasPermission: (permission: string) => boolean;
  isTokenExpired: () => boolean;
  hasSession: () => boolean;
  startImpersonation: (
    response: {
      accessToken: string;
      expiresAt: string;
      targetTenantId: string;
      targetTenantName: string;
      readOnly?: boolean;
    },
    originalToken: string,
    originalTenantId: string,
  ) => void;
  endImpersonation: () => void;
}

/**
 * The slice written to `sessionStorage` — non-secret session facts only. Deriving it from
 * {@link AuthState} means a new credential-bearing field cannot be persisted by accident: it has to
 * be added here explicitly.
 */
export type PersistedAuthState = Pick<
  AuthState,
  | 'user'
  | 'tenantId'
  | 'tenantType'
  | 'permissions'
  | 'features'
  | 'rememberMe'
  | 'sessionIdleTimeoutMinutes'
>;

/** Bumped to 1 when credentials stopped being persisted, so {@link LEGACY_SECRET_KEYS} get stripped. */
const PERSIST_VERSION = 1;

/** Fields a v0 entry may carry that must never survive into a v1 entry. */
const LEGACY_SECRET_KEYS = [
  'accessToken',
  'tokenExpiry',
  'mfaPending',
  'impersonation',
] as const satisfies readonly (keyof AuthState)[];

function toTenantType(value: string | null): TenantType | null {
  return value === 'platform' || value === 'partner' || value === 'customer' ? value : null;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      accessToken: null,
      tokenExpiry: null,
      user: null,
      tenantId: null,
      tenantType: null,
      permissions: [],
      features: {},
      rememberMe: false,
      mfaPending: null,
      impersonation: null,
      sessionIdleTimeoutMinutes: null,

      setAuth: (
        accessToken,
        tokenExpiry,
        user,
        tenantId,
        permissions,
        features,
        sessionIdleTimeoutMinutes,
        tenantType,
      ) => {
        const previousUser = get().user;
        set((state) => ({
          accessToken,
          tokenExpiry,
          user,
          tenantId,
          permissions,
          features,
          mfaPending: null,
          // `undefined` means "not provided" — preserve the current value so a
          // refresh that omits the field never wipes it. An explicit `null`
          // (or a number) is applied as-is.
          sessionIdleTimeoutMinutes:
            sessionIdleTimeoutMinutes === undefined
              ? state.sessionIdleTimeoutMinutes
              : sessionIdleTimeoutMinutes,
          // Same rule: `undefined` (a refresh that omits the member) keeps the stored type; `null` or an
          // unrecognised value (a sign-in that does not report it) makes it unknown.
          tenantType: tenantType === undefined ? state.tenantType : toTenantType(tenantType),
        }));
        // A sign-in can follow a session that never signed out: `AuthGuard` sends a failed restore to the
        // sign-in page with the user still held. A different user id clears the session work, as `logout`
        // does; the same id, which is every token refresh, clears nothing. Only the id is compared, and the
        // brand, the tenant store and an impersonation are left as they are.
        if (previousUser && previousUser.id !== user.id) clearSessionWork();
      },
      setMfaPending: (mfaToken, email, tenantId) =>
        set({ mfaPending: { mfaToken, email, ...(tenantId && { tenantId }) } }),
      clearMfaPending: () => set({ mfaPending: null }),
      setRememberMe: (value) => set({ rememberMe: value }),
      // The sign-out paths (the user menu, the session manager, the request client, the realtime
      // bootstrap) go through here, so the brand returns to the Verbara defaults here too
      // (`licensee-branding-in-the-console`, design D2: "Sign-out calls it"). Keying it on the
      // requests' tenant becoming `null` missed the user menu, which navigates without a reload, so
      // the sign-in page kept the old brand. For the same reason what this person loaded is cleared
      // here, and the tenant they worked on: an impersonation never touches that store, a sign-out does.
      // A failed restore does not come here (`AuthGuard` only redirects); see `setAuth` for that path.
      logout: () => {
        set({
          accessToken: null,
          tokenExpiry: null,
          user: null,
          tenantId: null,
          tenantType: null,
          permissions: [],
          features: {},
          mfaPending: null,
          impersonation: null,
          sessionIdleTimeoutMinutes: null,
        });
        useTenantStore.setState({ activeTenantId: null });
        useBrandingStore.getState().reset();
        clearSessionWork();
      },
      hasPermission: (permission) => get().permissions.includes(permission),
      // "There is a session worth restoring." With credentials no longer persisted, the rehydrated
      // `user` is the only discriminator between a fresh browser and a reloaded authenticated tab.
      // Single source of truth for AuthGuard and the customFetch pre-flight so they cannot drift.
      hasSession: () => get().user !== null,
      isTokenExpired: () => {
        const expiry = get().tokenExpiry;
        if (!expiry) return true;
        return Date.now() >= expiry - 30_000; // 30s buffer
      },
      startImpersonation: (response, originalToken, originalTenantId) => {
        set((state) => ({
          accessToken: response.accessToken,
          tokenExpiry: new Date(response.expiresAt).getTime(),
          tenantId: response.targetTenantId,
          impersonation: {
            active: true,
            targetTenantId: response.targetTenantId,
            targetTenantName: response.targetTenantName,
            originalToken,
            originalTokenExpiry: state.tokenExpiry,
            originalTenantId,
            expiresAt: new Date(response.expiresAt).getTime(),
            readOnly: response.readOnly ?? false,
          },
        }));
        clearWorkOfPreviousIdentity();
      },
      // The one way an impersonation ends in this tab, whatever ended it: the banner's End, its
      // expiry, or Platform refusing its token (design D3). Restores the operator's token, its expiry
      // and tenant; a no-op when no impersonation is active. Every start and end path goes through
      // these two actions, so this is the one place the other identity's data is dropped.
      endImpersonation: () => {
        const imp = get().impersonation;
        if (imp) {
          set({
            accessToken: imp.originalToken,
            tokenExpiry: imp.originalTokenExpiry,
            tenantId: imp.originalTenantId,
            impersonation: null,
          });
          clearWorkOfPreviousIdentity();
        }
      },
    }),
    {
      name: 'verbara-auth',
      storage: createJSONStorage(() => sessionStorage),
      version: PERSIST_VERSION,
      // Credentials are NEVER written to browser storage — they are readable by any script on the
      // origin. The durable credential is the httpOnly refresh cookie (ADR-0009 W1), which JS cannot
      // read; on reload `session-restore` exchanges it for a fresh access token.
      //
      // `features` and `permissions` stay persisted deliberately: the refresh response does not
      // return features, so dropping them would leave a rehydrated session with none until the next
      // full login.
      //
      // While an impersonation is active the live `tenantId` is the target's, but a reload restores
      // the operator's own session (the refresh cookie is theirs), so the operator's tenant is what
      // gets written (H18, design D4). The persisted shape does not change.
      partialize: (state): PersistedAuthState => ({
        user: state.user,
        tenantId: state.impersonation?.active
          ? state.impersonation.originalTenantId
          : state.tenantId,
        tenantType: state.tenantType,
        permissions: state.permissions,
        features: state.features,
        rememberMe: state.rememberMe,
        sessionIdleTimeoutMinutes: state.sessionIdleTimeoutMinutes,
      }),
      // `partialize` only governs writes. An entry written by the previous build still holds a token,
      // and would be merged back into memory and left on disk until something triggered a write.
      // Stripping it on read is what makes the upgrade actively clean. The migrated state still names
      // the user, so the restore mints a fresh token and the upgrade is invisible.
      migrate: (persisted, version) => {
        if (version < PERSIST_VERSION && persisted !== null && typeof persisted === 'object') {
          const legacy: Record<string, unknown> = { ...(persisted as Record<string, unknown>) };
          for (const secret of LEGACY_SECRET_KEYS) delete legacy[secret];
          return legacy as unknown as PersistedAuthState;
        }
        return persisted as PersistedAuthState;
      },
    },
  ),
);

type SessionFacts = Pick<AuthState, 'tenantType' | 'impersonation' | 'permissions'>;

/**
 * Whether the session is the host's own (design D5): the operator's tenant is `platform` and no
 * impersonation is active. Unknown is not the host. Decides the audit viewer's tenant filter.
 */
export function isHostTenant(state: Pick<SessionFacts, 'tenantType' | 'impersonation'>): boolean {
  return state.tenantType === 'platform' && state.impersonation?.active !== true;
}

/** What the console offers of the audit surfaces in this session (design D5). */
export interface AuditAccess {
  /** The audit viewer, the legacy Audit Log, the "Auth events" page and the History panels. */
  readonly canView: boolean;
  /** Export from the audit viewer. */
  readonly canExport: boolean;
}

/**
 * The audit affordances of a session (design D5, owner ruling (b)). Outside an impersonation the
 * operator's permissions decide. During one, the console's permissions are still the operator's,
 * while Platform decides from the impersonation token: a host operator keeps the viewer, and Export
 * only in a full impersonation; any other operator (a Partner, or a type still unknown) gets none.
 */
export function auditAccess(state: SessionFacts): AuditAccess {
  const canView = state.permissions.includes('system:audit:view');
  const canExport = state.permissions.includes('system:audit:export');
  const imp = state.impersonation;
  if (imp?.active !== true) return { canView, canExport };
  if (state.tenantType !== 'platform') return { canView: false, canExport: false };
  return { canView, canExport: canExport && !imp.readOnly };
}

/** {@link isHostTenant} of the live session, for components. */
export function useIsHostTenant(): boolean {
  return useAuthStore((s) => isHostTenant(s));
}

/** {@link auditAccess} of the live session, for components (two primitives, so no new object per read). */
export function useAuditAccess(): AuditAccess {
  const canView = useAuthStore((s) => auditAccess(s).canView);
  const canExport = useAuthStore((s) => auditAccess(s).canExport);
  return { canView, canExport };
}
