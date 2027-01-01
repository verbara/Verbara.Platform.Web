import { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useDocumentTitle } from '@/core/hooks/use-document-title';
import { useAuthStore } from './auth-store';
import { retryAfterSecondsOf } from '@/core/api/api-error';
import { ownRefreshEnded, sendSignIn } from '@/core/api/refresh-turn';
import { useSignInWithdrawal } from './use-sign-in-withdrawal';
import { useTenantStore } from '@/core/tenant/tenant-store';
import { hostTenantLabel, resolveDefaultTenant } from '../tenant/resolve-tenant';
import { useBrandingStore } from '@/core/branding';
import { Button } from '@/core/ui/button';
import { Input } from '@/core/ui/input';
import { Label } from '@/core/ui/label';
import { FieldError } from '@/core/ui/field-error';
import { Checkbox } from '@/core/ui/checkbox';
import { LanguageSwitcher } from '@/core/i18n/language-switcher';
import { MfaVerify } from './mfa-verify';
import { roleDefaultRoute } from './role-default-route';
import { ChevronDown } from 'lucide-react';
import { useFieldA11y } from '@/core/hooks/use-field-a11y';
import type { UserProfile, Features } from './auth-store';
import type { ForgotPasswordState } from './forgot-password-page';
import {
  LOGIN_NOTICE_KEYS,
  apiKeyRefusalCode,
  loginNoticeCode,
  passwordRefusalCode,
  signInErrorText,
  type SignInErrorCode,
} from './sign-in-refusal';

interface LoginResponse {
  accessToken?: string;
  expiresAt?: string;
  requiresMfa?: boolean;
  mfaToken?: string;
  user?: UserProfile;
  tenantId?: string;
  permissions?: string[];
  features?: Features;
  sessionIdleTimeoutMinutes?: number;
  /**
   * The type of the user's own tenant (`platform`, `partner`, `customer`), reported by the password
   * and MFA sign-ins since Platform v2.45.0; absent from an older Platform and from the OIDC path,
   * which leaves it unknown (change `tenants-read-their-own-audit`, design D5).
   */
  tenantType?: string;
}

/** A refused sign-in's body, parsed once; `null` when it is absent or not JSON. */
async function refusalBodyOf(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

export function LoginPage() {
  const { t } = useTranslation();
  useDocumentTitle(t('title.sign_in'));
  const navigate = useNavigate();
  const location = useLocation();
  const [tenant, setTenant] = useState(resolveDefaultTenant() ?? '');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [apiKey, setApiKey] = useState('');
  // A code, never display text: it picks the translation and is exposed as `data-error-code`.
  const [errorCode, setErrorCode] = useState<SignInErrorCode | null>(null);
  // The last refusal's `Retry-After`, which only the `rate-limited` text names.
  const [retryAfterSeconds, setRetryAfterSeconds] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const withdrawnRef = useSignInWithdrawal();
  const [showApiKey, setShowApiKey] = useState(false);
  const [showTenant, setShowTenant] = useState(!resolveDefaultTenant());
  // The tenant field's latest value, and the last value the brand was looked up (or queued) for:
  // read from the mount chain and the field's blur, never during render.
  const tenantRef = useRef(tenant);
  const committedTenant = useRef(tenant.trim());

  const brand = useBrandingStore((s) => s.brand);
  const brandSource = useBrandingStore((s) => s.source);
  // The logo address that failed to load, so a broken image hides itself until the logo changes.
  const [failedLogo, setFailedLogo] = useState<string | null>(null);

  const emailA11y = useFieldA11y(undefined, 'login-email', { required: true });
  const passwordA11y = useFieldA11y(undefined, 'login-password', { required: true });
  const apiKeyA11y = useFieldA11y(undefined, 'login-api-key', { required: true });

  const mfaPending = useAuthStore((s) => s.mfaPending);
  const rememberMe = useAuthStore((s) => s.rememberMe);

  const successMessage = (location.state as { message?: string } | null)?.message;
  // Only an allow-listed `reason` shows a notice; the raw value is never rendered (design D7).
  const noticeCode = loginNoticeCode(new URLSearchParams(location.search).get('reason'));

  // The brand before sign-in (design D3 of `licensee-branding-in-the-console`): the host label as a
  // subdomain first; on its 404, failure or timeout, the queued field commit, else the field's value.
  // A host brand is final. Unmounting ends the chain, so an answer still in flight is dropped
  // (`stale`) with no commit and no fallback request.
  useEffect(() => {
    const branding = useBrandingStore.getState();
    const label = hostTenantLabel();
    void (async () => {
      if (label === null) {
        branding.markNoHost();
      } else {
        const outcome = await branding.lookupHost(label);
        if (outcome === 'found' || outcome === 'stale') return;
      }
      const queued = branding.takeQueued();
      const value = queued ?? tenantRef.current.trim();
      if (queued === null && value === '') return;
      committedTenant.current = value;
      void branding.lookupTenant(value);
    })();
    return () => useBrandingStore.getState().advanceGeneration();
  }, []);

  // A single sign-on for a user with MFA enrolled ends at
  // `#oidc_mfa_challenge&challenge_token=…&tenant_id=…` (H22, design D14). Platform stored the
  // challenge where `POST /api/v1/auth/mfa/verify` reads it, so the token opens the same MFA step a
  // password sign-in opens. Without a token the sign-in form stays as it is.
  useEffect(() => {
    const hash = window.location.hash;
    if (!hash.startsWith('#oidc_mfa_challenge')) return;
    const params = new URLSearchParams(hash.slice(1));
    if (!params.has('oidc_mfa_challenge')) return;
    const challengeToken = params.get('challenge_token');
    if (!challengeToken) return;
    // Clear the hash so the token does not stay in the address bar or get re-processed.
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    useAuthStore.getState().setMfaPending(challengeToken, '', params.get('tenant_id'));
  }, []);

  // Handle OIDC callback via URL fragment (#oidc_callback&access_token=...&...)
  useEffect(() => {
    void (async () => {
      const hash = window.location.hash;
      if (!hash.startsWith('#oidc_callback')) return;

      const params = new URLSearchParams(hash.replace('#oidc_callback&', ''));
      const accessToken = params.get('access_token');
      const expiresAt = params.get('expires_at');
      const tenantId = params.get('tenant_id');
      const userId = params.get('user_id');
      const email = params.get('email');
      const displayName = params.get('display_name');
      const role = params.get('role');

      if (accessToken && tenantId && userId && email && role) {
        // Clear the hash to prevent re-processing
        window.history.replaceState(null, '', window.location.pathname);

        let permissions: string[] = [];
        let features: Record<string, boolean> = {};
        try {
          const me = await fetch('/api/v1/users/me', {
            headers: { Authorization: `Bearer ${accessToken}`, 'X-Tenant-Id': tenantId },
          }).then(
            (r) =>
              r.json() as Promise<{ permissions?: string[]; features?: Record<string, boolean> }>,
          );
          permissions = me.permissions ?? [];
          features = me.features ?? {};
        } catch {
          // Degraded: login proceeds without permissions
        }

        completeLogin({
          accessToken,
          expiresAt: expiresAt ?? undefined,
          tenantId,
          user: { id: userId, email, displayName: displayName ?? email, role },
          permissions,
          features,
        });
      }
    })();
    // Once-on-mount OIDC callback handler. Adding `completeLogin` to deps would
    // re-run on every render (function recreated each render); clearing the URL
    // hash also makes the body a no-op on subsequent runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function completeLogin(data: LoginResponse) {
    if (!data.accessToken || !data.user || !data.tenantId) return;

    // Sign-in ends the sign-in page's brand chain before the signed-in brand takes over (design D3).
    useBrandingStore.getState().advanceGeneration();

    const expiry = data.expiresAt ? new Date(data.expiresAt).getTime() : Date.now() + 900000;
    useAuthStore
      .getState()
      .setAuth(
        data.accessToken,
        expiry,
        data.user,
        data.tenantId,
        data.permissions ?? [],
        data.features ?? {},
        data.sessionIdleTimeoutMinutes ?? null,
        data.tenantType ?? null,
      );
    useTenantStore.getState().setActiveTenant(data.tenantId);

    const from =
      (location.state as { from?: { pathname: string } })?.from?.pathname ??
      roleDefaultRoute(data.user.role);

    navigate(from, { replace: true });
  }

  async function handleEmailLogin(e: React.FormEvent) {
    e.preventDefault();
    setErrorCode(null);
    setLoading(true);

    try {
      const effectiveTenant = tenant.trim() || null;
      const res = await sendSignIn(
        '/api/v1/auth/login',
        {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            ...(effectiveTenant && { 'X-Tenant-Id': effectiveTenant }),
          },
          body: JSON.stringify({ tenantId: effectiveTenant, email, password }),
        },
        withdrawnRef.current,
      );

      if (!res.ok) {
        // The status and, on a 403, the body's machine code decide; body text is never shown.
        setRetryAfterSeconds(retryAfterSecondsOf(res.headers.get('Retry-After')));
        setErrorCode(passwordRefusalCode(res.status, await refusalBodyOf(res)));
        return;
      }

      const data = (await res.json()) as LoginResponse;

      if (data.requiresMfa && data.mfaToken) {
        useAuthStore.getState().setMfaPending(data.mfaToken, email, effectiveTenant);
        return;
      }

      completeLogin(data);
    } catch {
      setErrorCode('invalid-credentials');
    } finally {
      setLoading(false);
    }
  }

  async function handleApiKeyLogin(e: React.FormEvent) {
    e.preventDefault();
    setErrorCode(null);
    setLoading(true);

    try {
      const res = await fetch('/api/v1/auth/login/apikey', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey }),
      });

      if (!res.ok) {
        setRetryAfterSeconds(retryAfterSecondsOf(res.headers.get('Retry-After')));
        setErrorCode(apiKeyRefusalCode(res.status, await refusalBodyOf(res)));
        return;
      }

      const data = (await res.json()) as LoginResponse;
      completeLogin(data);
    } catch {
      setErrorCode('invalid-key');
    } finally {
      setLoading(false);
    }
  }

  // The tenant field's blur is its only brand commit (design D3 step 3): queued while the host lookup
  // is pending (the latest replaces an earlier one), nothing once the host found a brand, else a
  // lookup, which an empty value turns into the defaults. Submit makes no branding request.
  function commitTenant(raw: string) {
    const value = raw.trim();
    const branding = useBrandingStore.getState();
    if (value === committedTenant.current || branding.host === 'found') return;
    committedTenant.current = value;
    if (branding.host === 'pending') {
      branding.queueCommit(value);
      return;
    }
    void branding.lookupTenant(value);
  }

  async function handleSsoLogin() {
    const effectiveTenant = tenant.trim() || resolveDefaultTenant();
    if (!effectiveTenant) {
      setErrorCode('sso-no-tenant');
      return;
    }
    // The return from single sign-on writes the refresh cookie, so a refresh of this tab ends first.
    setLoading(true);
    await ownRefreshEnded();
    setLoading(false);
    const returnUrl = encodeURIComponent(window.location.origin + '/login');
    window.location.href = `/api/v1/auth/oidc/login?tenant_id=${encodeURIComponent(effectiveTenant)}&return_url=${returnUrl}`;
  }

  // MFA verification modal
  if (mfaPending) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-950 px-4">
        <div className="w-full max-w-sm" data-testid="login-mfa-section">
          <MfaVerify
            mfaToken={mfaPending.mfaToken}
            email={mfaPending.email}
            tenantId={mfaPending.tenantId}
            onSuccess={completeLogin}
            onCancel={() => useAuthStore.getState().clearMfaPending()}
            onRefused={(code) => {
              // Back to the sign-in form with the refusal, which is final: a retry cannot succeed.
              setErrorCode(code);
              useAuthStore.getState().clearMfaPending();
            }}
          />
        </div>
      </main>
    );
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-950 px-4">
      <div className="absolute right-4 top-4">
        <LanguageSwitcher variant="icon" />
      </div>
      <div className="w-full max-w-sm space-y-6">
        <div className="text-center space-y-2">
          {brand?.logoUrl && brand.logoUrl !== failedLogo && (
            <img
              src={brand.logoUrl}
              alt={brand.displayName ?? ''}
              onError={() => setFailedLogo(brand.logoUrl)}
              className="mx-auto h-12 max-w-[12rem] object-contain"
              data-testid="login-brand-logo"
            />
          )}
          <h1
            className="text-2xl font-bold text-slate-900 dark:text-slate-50"
            data-testid="login-brand-name"
            data-brand-source={brandSource}
          >
            {brand?.displayName ?? t('app.name')}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">{t('auth.sign_in')}</p>
        </div>

        {successMessage && (
          <p className="text-sm text-center text-green-600 dark:text-green-400">{successMessage}</p>
        )}

        {noticeCode && (
          <p
            className="text-sm text-center text-slate-600 dark:text-slate-300"
            role="status"
            data-testid="login-notice"
            data-notice-code={noticeCode}
          >
            {t(LOGIN_NOTICE_KEYS[noticeCode])}
          </p>
        )}

        {/* Email/Password form */}
        <form
          onSubmit={(e) => void handleEmailLogin(e)}
          className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4 dark:border-slate-800 dark:bg-slate-900"
        >
          {/* Collapsible tenant field */}
          <div>
            <button
              type="button"
              onClick={() => setShowTenant((v) => !v)}
              className="flex items-center gap-1 text-xs text-slate-500 hover:text-slate-600 dark:hover:text-slate-300"
              data-testid="login-tenant-toggle"
            >
              <ChevronDown
                className={`h-3 w-3 transition-transform ${showTenant ? '' : '-rotate-90'}`}
              />
              {t('auth.tenant')}
              {tenant ? `: ${tenant}` : ''}
            </button>
            {showTenant && (
              <div className="mt-2 space-y-1">
                <Input
                  id="tenant"
                  type="text"
                  placeholder={t('auth.tenant_placeholder')}
                  value={tenant}
                  onChange={(e) => {
                    setTenant(e.target.value);
                    tenantRef.current = e.target.value;
                  }}
                  onBlur={(e) => commitTenant(e.target.value)}
                  data-testid="login-tenant"
                />
              </div>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="login-email" required>
              {t('auth.email')}
            </Label>
            <Input
              id="login-email"
              type="email"
              placeholder={t('auth.email_placeholder')}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              {...emailA11y.inputProps}
              // eslint-disable-next-line jsx-a11y/no-autofocus -- standalone page: focus first field on mount for keyboard users
              autoFocus
              data-testid="login-email"
            />
            <FieldError id={emailA11y.errorId} />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="login-password" required>
                {t('auth.password')}
              </Label>
              <button
                type="button"
                onClick={() =>
                  navigate('/forgot-password', {
                    state: { tenant: tenant.trim() } satisfies ForgotPasswordState,
                  })
                }
                className="text-xs text-brand-dark hover:underline"
                data-testid="login-forgot-password"
              >
                {t('auth.forgot_password')}
              </button>
            </div>
            <Input
              id="login-password"
              type="password"
              placeholder={t('auth.password_placeholder')}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              {...passwordA11y.inputProps}
              data-testid="login-password"
            />
            <FieldError id={passwordA11y.errorId} />
          </div>

          <div className="flex items-center gap-2">
            <Checkbox
              id="remember-me"
              checked={rememberMe}
              onCheckedChange={(checked) => useAuthStore.getState().setRememberMe(checked === true)}
            />
            <Label htmlFor="remember-me" className="text-sm font-normal">
              {t('auth.remember_me')}
            </Label>
          </div>

          {errorCode && (
            <p
              className="text-sm text-red-600 dark:text-red-400"
              data-testid="login-error"
              data-error-code={errorCode}
            >
              {signInErrorText(errorCode, retryAfterSeconds, t)}
            </p>
          )}

          <Button
            type="submit"
            className="w-full bg-brand text-brand-foreground hover:bg-brand-hover"
            disabled={loading || !email.trim() || !password.trim()}
            data-testid="login-submit"
          >
            {loading ? t('status.loading') : t('auth.sign_in')}
          </Button>

          {/* SSO button */}
          <div className="relative">
            <div className="absolute inset-0 flex items-center">
              <span className="w-full border-t border-slate-200 dark:border-slate-700" />
            </div>
            <div className="relative flex justify-center text-xs uppercase">
              <span className="bg-white px-2 text-slate-500 dark:bg-slate-900 dark:text-slate-400">
                {t('auth.or')}
              </span>
            </div>
          </div>

          <Button
            type="button"
            variant="outline"
            className="w-full"
            onClick={() => void handleSsoLogin()}
            data-testid="login-sso-button"
          >
            {t('auth.sign_in_sso')}
          </Button>
        </form>

        {/* Collapsible API Key section */}
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => setShowApiKey((v) => !v)}
            className="flex w-full items-center justify-between px-6 py-3 text-sm text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-300"
            data-testid="login-apikey-toggle"
          >
            {t('auth.use_api_key')}
            <ChevronDown
              className={`h-4 w-4 transition-transform ${showApiKey ? '' : '-rotate-90'}`}
            />
          </button>
          {showApiKey && (
            <form
              onSubmit={(e) => void handleApiKeyLogin(e)}
              className="border-t border-slate-200 p-6 space-y-4 dark:border-slate-800"
            >
              <div className="space-y-2">
                <Label htmlFor="login-api-key" required>
                  {t('auth.api_key')}
                </Label>
                <Input
                  id="login-api-key"
                  type="password"
                  placeholder={t('auth.api_key_placeholder')}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  required
                  {...apiKeyA11y.inputProps}
                  data-testid="login-apikey-input"
                />
                <FieldError id={apiKeyA11y.errorId} />
              </div>
              <Button
                type="submit"
                variant="outline"
                className="w-full"
                disabled={loading || !apiKey.trim()}
                data-testid="login-apikey-submit"
              >
                {loading ? t('status.loading') : t('auth.sign_in')}
              </Button>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
