/**
 * The account and first-run setup forms when Platform answers 429 (change
 * `console-waits-when-sign-in-is-limited`, design D7 and D9): the password change, turning MFA off,
 * the setup page, and the four routes that mint recovery codes. The pages, the hooks and the client
 * are the real ones; only `fetch` and the toast are replaced.
 */
import type { ReactElement, ReactNode } from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SetupPage from '@/core/auth/setup-page';
import { useAuthStore } from '@/core/auth/auth-store';
import SecurityPage from '@/profile/security/security-page';
import { TEST_LOCALES, createLocaleI18n, type TestLocale } from '@/test/locale-i18n';
import {
  THROTTLED_BODY_TEXTS,
  UNKNOWN_CODE,
  throttledAnswers,
  throttledWithUnknownCode,
  toResponse,
} from '@/test/throttled-answers';
import { useRegenerateRecoveryCodes, useSetupMfa } from './hooks/use-auth-admin';
import { useMfaEnrollVerify } from './hooks/use-mfa-enroll';
import { useRegenerateRecoveryCodes as useProfileRegenerate } from './hooks/use-recovery-codes';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ME = {
  id: 'u-1',
  email: 'ana@demo.test',
  displayName: 'Ana',
  role: 'agent',
  status: 'Active',
  mfaEnabled: true,
  lockedUntil: null,
  authProvider: 'local',
};
const POLICY = {
  minLength: 12,
  requireUppercase: true,
  requireNumber: true,
  requireSpecial: false,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** What the route under test answers, as `METHOD path`. */
let answers: Record<string, () => Response>;
/** Every request that is not a read. */
let sent: string[];

const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const route = `${init?.method ?? 'GET'} ${new URL(raw, 'http://localhost').pathname}`;
  if (!route.startsWith('GET ')) sent.push(route);
  const answer = answers[route];
  if (!answer) throw new Error(`unexpected fetch ${route}`);
  return answer();
});

async function wrapperIn(lng: TestLocale) {
  const i18n = await createLocaleI18n(lng);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>{children}</MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>
  );
}

/** The last error toast as a user sees it. */
function lastToast() {
  const content = vi.mocked(toast.error).mock.calls.at(-1)?.[0] as ReactElement | string;
  const { container, unmount } = render(<div>{content}</div>);
  const shown = {
    code: container.querySelector('[data-error-code]')?.getAttribute('data-error-code') ?? null,
    text: container.textContent,
  };
  unmount();
  return shown;
}

function type(testId: string, value: string) {
  fireEvent.change(screen.getByTestId(testId), { target: { value } });
}

function valuesOf(...testIds: string[]) {
  return testIds.map((id) => screen.getByTestId<HTMLInputElement>(id).value);
}

function expectNoBodyText(shown = '') {
  for (const text of THROTTLED_BODY_TEXTS) {
    expect(shown).not.toContain(text);
    expect(document.body.innerHTML).not.toContain(text);
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  sent = [];
  answers = {
    'GET /api/v1/users/me': () => json(ME),
    'GET /api/v1/auth/sessions': () => json([]),
    'GET /api/v1/auth/password-policy': () => json(POLICY),
  };
  vi.stubGlobal('fetch', fetchMock);
  useAuthStore.getState().setAuth('token', Date.now() + 3_600_000, ME, 'tenant-1', [], {});
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useAuthStore.getState().logout();
});

describe('the password change', () => {
  const ROUTE = 'POST /api/v1/auth/change-password';
  const FIELDS = ['security-password-old', 'security-password-new', 'security-password-confirm'];

  async function submitIn(lng: TestLocale) {
    render(<SecurityPage />, { wrapper: await wrapperIn(lng) });
    await screen.findByTestId('security-password-old');
    type('security-password-old', 'Old-Password-1');
    type('security-password-new', 'New-Password-1');
    type('security-password-confirm', 'New-Password-1');
    fireEvent.click(screen.getByTestId('security-password-submit'));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
  }

  it.each(throttledAnswers('12'))(
    'ChangePassword_ShouldNameTheWaitAndKeepTheThreeFields_WhenThe429Carries %s',
    async (_body, answer) => {
      answers[ROUTE] = () => toResponse(answer);
      await submitIn('en-US');

      const shown = lastToast();
      expect(shown).toEqual({ code: 'rate-limited', text: 'Wait 12 seconds and try again.' });
      expect(valuesOf(...FIELDS)).toEqual(['Old-Password-1', 'New-Password-1', 'New-Password-1']);
      expect(sent).toEqual([ROUTE]);
      expectNoBodyText(shown.text ?? '');
    },
  );

  it.each([
    ['es-419', 'Espera 12 segundos e inténtalo de nuevo.'],
    ['pt-BR', 'Aguarde 12 segundos e tente novamente.'],
  ] as const)('ChangePassword_ShouldShowTheLocaleText_InLocale %s', async (lng, text) => {
    answers[ROUTE] = () => toResponse(throttledWithUnknownCode('12'));
    await submitIn(lng);

    expect(lastToast()).toEqual({ code: 'rate-limited', text });
  });

  it('ChangePassword_ShouldKeepItsCurrentText_WhenTheFailureIsNotA429', async () => {
    answers[ROUTE] = () => json({ error: 'Current password is incorrect' }, 400);
    await submitIn('en-US');

    expect(lastToast()).toEqual({ code: null, text: 'Current password is incorrect' });
    expect(valuesOf(...FIELDS)).toEqual(['Old-Password-1', 'New-Password-1', 'New-Password-1']);
  });
});

describe('turning MFA off', () => {
  const ROUTE = 'DELETE /api/v1/auth/mfa';

  async function submit() {
    render(<SecurityPage />, { wrapper: await wrapperIn('en-US') });
    fireEvent.click(await screen.findByTestId('security-mfa-disable'));
    type('security-mfa-disable-password', 'Correct-Horse-1');
    fireEvent.click(screen.getByTestId('security-mfa-disable-confirm'));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
  }

  it.each(throttledAnswers(null))(
    'DisableMfa_ShouldAskToWaitAndKeepTheDialogOpen_WhenThe429Carries %s',
    async (_body, answer) => {
      answers[ROUTE] = () => toResponse(answer);
      await submit();

      const shown = lastToast();
      expect(shown).toEqual({ code: 'rate-limited', text: 'Wait a moment and try again.' });
      expect(valuesOf('security-mfa-disable-password')).toEqual(['Correct-Horse-1']);
      expect(screen.getByTestId('security-mfa-status')).toHaveAttribute('data-status', 'enabled');
      expect(sent).toEqual([ROUTE]);
      expectNoBodyText(shown.text ?? '');
    },
  );

  it('DisableMfa_ShouldKeepItsCurrentText_WhenTheFailureIsNotA429', async () => {
    answers[ROUTE] = () => json({ error: 'Invalid password' }, 400);
    await submit();

    expect(lastToast()).toEqual({ code: null, text: 'Invalid password' });
    expect(valuesOf('security-mfa-disable-password')).toEqual(['Correct-Horse-1']);
  });
});

describe('the first-run setup', () => {
  const ROUTE = 'POST /api/v1/setup';
  const FIELDS: Record<string, string> = {
    'setup-email': 'admin@x.test',
    'setup-password': 'PlatformPass2026!',
    'setup-display-name': 'Admin',
    'setup-platform-name': 'My platform',
    'setup-customer-name': 'Acme Corp',
    'setup-customer-tenant-id': 'acme',
    'setup-customer-admin-email': 'ops@acme.test',
    'setup-customer-admin-password': 'CustomerPass2026!',
    'setup-customer-admin-display-name': 'Ops',
  };

  function setupError() {
    const el = screen.queryByTestId('setup-error');
    return el === null ? null : { code: el.getAttribute('data-error-code'), text: el.textContent };
  }

  async function submitIn(lng: TestLocale) {
    render(<SetupPage />, { wrapper: await wrapperIn(lng) });
    for (const [id, value] of Object.entries(FIELDS)) type(id, value);
    fireEvent.click(screen.getByTestId('setup-submit'));
    await screen.findByTestId('setup-error');
  }

  it.each(throttledAnswers('12'))(
    'Setup_ShouldNameTheWaitAndKeepEveryField_WhenThe429Carries %s',
    async (_body, answer) => {
      answers[ROUTE] = () => toResponse(answer);
      await submitIn('en-US');

      expect(setupError()).toEqual({
        code: 'rate-limited',
        text: 'Wait 12 seconds and try again.',
      });
      expect(valuesOf(...Object.keys(FIELDS))).toEqual(Object.values(FIELDS));
      expect(sent).toEqual([ROUTE]);
      expectNoBodyText();
    },
  );

  it.each([
    ['es-419', 'Espera 12 segundos e inténtalo de nuevo.'],
    ['pt-BR', 'Aguarde 12 segundos e tente novamente.'],
  ] as const)('Setup_ShouldShowTheLocaleText_InLocale %s', async (lng, text) => {
    answers[ROUTE] = () => toResponse(throttledWithUnknownCode('12'));
    await submitIn(lng);

    expect(setupError()).toEqual({ code: 'rate-limited', text });
  });

  it('Setup_ShouldSendTheFormAgain_WhenTheOperatorSubmitsAfterTheWait', async () => {
    answers[ROUTE] = () => toResponse(throttledWithUnknownCode('12'));
    await submitIn('en-US');
    answers[ROUTE] = () => json({ managementApiKey: 'vk_management' });

    fireEvent.click(screen.getByTestId('setup-submit'));

    expect(await screen.findByTestId('api-key-value')).toHaveTextContent('vk_management');
    expect(sent).toEqual([ROUTE, ROUTE]);
    expect(setupError()).toBeNull();
  });

  it('Setup_ShouldKeepItsCurrentText_WhenTheFailureIsNotA429', async () => {
    answers[ROUTE] = () => json({ error: 'Platform is already configured' }, 409);
    await submitIn('en-US');

    expect(setupError()).toEqual({ code: null, text: 'Platform is already configured' });
  });
});

describe('the four routes that mint recovery codes, for a user with no codes', () => {
  interface MintCase {
    readonly route: string;
    readonly useMint: () => { mutateAsync: (vars: never) => Promise<unknown> };
    readonly vars: unknown;
  }
  const MINTS: readonly MintCase[] = [
    { route: 'POST /api/v1/auth/mfa/setup', useMint: useSetupMfa, vars: undefined },
    {
      route: 'POST /api/v1/auth/mfa/recovery-codes/regenerate',
      useMint: useRegenerateRecoveryCodes,
      vars: 'password',
    },
    {
      route: 'POST /api/v1/profile/security/mfa/enroll/verify',
      useMint: useMfaEnrollVerify,
      vars: { secret: 'S', totpCode: '123456' },
    },
    {
      route: 'POST /api/v1/profile/security/recovery-codes/regenerate',
      useMint: useProfileRegenerate,
      vars: { totpCode: '123456' },
    },
  ];
  const TEXT: Record<TestLocale, string> = {
    'en-US': 'Wait 12 seconds and try again.',
    'es-419': 'Espera 12 segundos e inténtalo de nuevo.',
    'pt-BR': 'Aguarde 12 segundos e tente novamente.',
  };

  it.each(MINTS.flatMap((mint) => TEST_LOCALES.map((lng) => ({ ...mint, lng }))))(
    'Mint_ShouldOnlyAskToWait_WhenAnswered429: $route in $lng',
    async ({ route, useMint, vars, lng }) => {
      answers[route] = () => toResponse(throttledWithUnknownCode('12'));
      const { result } = renderHook(() => useMint(), { wrapper: await wrapperIn(lng) });

      await act(async () => {
        await result.current.mutateAsync(vars as never).catch(() => undefined);
      });
      await waitFor(() => expect(toast.error).toHaveBeenCalled());

      const shown = lastToast();
      expect(shown).toEqual({ code: 'recovery-codes-throttled', text: TEXT[lng] });
      expect(shown.text).not.toContain(UNKNOWN_CODE);
      expect(sent).toEqual([route]);
    },
  );
});
