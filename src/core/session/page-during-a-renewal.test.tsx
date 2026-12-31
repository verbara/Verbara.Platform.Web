import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18next from 'i18next';
import { useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { Link, MemoryRouter, Outlet, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import enUS from '../../../public/locales/en-US/common.json';
import es419 from '../../../public/locales/es-419/common.json';
import ptBR from '../../../public/locales/pt-BR/common.json';

/**
 * What the user sees while the console waits to renew the session: the page load, the page they are
 * on, and the notice (spec `session-renewal-without-a-verdict`, "The user SHALL be told that the
 * session is waiting" and "A renewal SHALL NOT take away the page the user is on"; spec
 * `auth-token-storage`, "A reload MUST restore the session").
 *
 * The client, the auth store, the renewal, the restore, the guard, the shell and the session manager
 * are the real ones, loaded afresh for each test. `fetch`, the clock and the random source are
 * replaced: no test here spends real time.
 */

// The rest of the shell sends requests of its own, which are not the subject here.
vi.mock('@/shell/rail', () => ({ Rail: () => null }));
vi.mock('@/shell/branding-sync', () => ({ BrandingSync: () => null }));
vi.mock('@/shell/command-palette', () => ({ CommandPalette: () => null }));
vi.mock('@/core/hooks/use-sse', () => ({ useSSE: vi.fn() }));
vi.mock('@/core/auth/recovery-codes-banner', () => ({ RecoveryCodesBanner: () => null }));

const REFRESH_URL = '/api/v1/auth/refresh';
const RESOURCE_URL = '/api/v1/test';
const USER = { id: 'u1', email: 'ana@demo.test', displayName: 'Ana', role: 'Agent' };
const TENANT = 'tenant-1';
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const LIFETIME = 15 * MINUTE;
/** How long before its expiry the console refreshes a token by itself. */
const LEAD = MINUTE;

const COMMON = { 'en-US': enUS, 'es-419': es419, 'pt-BR': ptBR } as const;
type Locale = keyof typeof COMMON;
const LOCALES = Object.keys(COMMON) as Locale[];

/** What `fetch` does with a refresh: resolve with a response, or reject. */
type Answer = () => Promise<Response>;
const status =
  (code: number, retryAfter?: string): Answer =>
  async () =>
    new Response(null, {
      status: code,
      headers: retryAfter === undefined ? {} : { 'Retry-After': retryAfter },
    });
const cut: Answer = () => Promise.reject(new TypeError('Failed to fetch'));
const silence: Answer = () => new Promise(() => undefined);
const minted =
  (accessToken: string): Answer =>
  async () =>
    new Response(
      JSON.stringify({
        accessToken,
        expiresAt: new Date(Date.now() + LIFETIME).toISOString(),
        user: USER,
        tenantId: TENANT,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
const after =
  (ms: number, answer: Answer): Answer =>
  () =>
    new Promise((done, reject) => {
      // eslint-disable-next-line no-restricted-syntax -- no real time passes: vi.useFakeTimers() runs in beforeEach and the tests move the clock
      setTimeout(() => answer().then(done, reject), ms);
    });

/** The answers still to be given, in order; the last one is repeated. */
let answers: Answer[];
/** When each refresh was sent. */
let refreshes: number[];
/** The token of every other request. */
let sent: string[];
let rejectedTokens: string[];
let startedAt: number;
const now = () => Date.now() - startedAt;

function installPlatform(): void {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init?: RequestInit) => {
      const { pathname } = new URL(input, 'http://localhost');
      if (pathname === REFRESH_URL) {
        refreshes.push(now());
        const answer = answers.length > 1 ? answers.shift() : answers[0];
        if (!answer) throw new Error('This test expects no refresh');
        return answer();
      }
      const auth = (init?.headers as Record<string, string>).Authorization ?? 'none';
      const token = auth.replace('Bearer ', '');
      sent.push(token);
      return Promise.resolve(
        new Response('{}', { status: rejectedTokens.includes(token) ? 401 : 200 }),
      );
    }),
  );
}

/** A guarded page with something half written in it. */
function Composer() {
  const [text, setText] = useState('');
  return (
    <>
      <textarea data-testid="composer" value={text} onChange={(e) => setText(e.target.value)} />
      <Link to="/other" data-testid="go-to-other">
        other
      </Link>
    </>
  );
}

function SignInPage() {
  const { state } = useLocation() as { state: { from?: { pathname: string } } | null };
  return <div data-testid="login-page" data-from={state?.from?.pathname ?? ''} />;
}

let closeTabs: (() => void)[];

/** Loads the console's modules, as a page load does. `validForMs` null is what a reload leaves. */
async function openTab(validForMs: number | null) {
  vi.resetModules();
  const { useAuthStore } = await import('@/core/auth/auth-store');
  const { customFetch } = await import('@/core/api/client');
  const { AuthGuard } = await import('@/core/auth/auth-guard');
  const { AppShell } = await import('@/shell/app-shell');
  const signIn = (token: string, validFor: number) =>
    useAuthStore.getState().setAuth(token, Date.now() + validFor, USER, TENANT, [], {});
  if (validForMs === null) useAuthStore.setState({ user: USER, tenantId: TENANT });
  else signIn('t0', validForMs);
  closeTabs.push(() => useAuthStore.getState().logout());

  const element = (
    <I18nextProvider i18n={i18next}>
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/page']}>
          <Routes>
            <Route path="/login" element={<SignInPage />} />
            <Route
              element={
                <AuthGuard>
                  <AppShell />
                </AuthGuard>
              }
            >
              {/* A second guard, as a route tree may mount. */}
              <Route
                element={
                  <AuthGuard>
                    <Outlet />
                  </AuthGuard>
                }
              >
                <Route path="/page" element={<Composer />} />
                <Route path="/other" element={<div data-testid="other-page" />} />
              </Route>
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </I18nextProvider>
  );

  return {
    signIn,
    impersonate: (validFor: number) =>
      act(() =>
        useAuthStore.getState().startImpersonation(
          {
            accessToken: 'impersonation-token',
            expiresAt: new Date(Date.now() + validFor).toISOString(),
            targetTenantId: 'tenant-target',
            targetTenantName: 'Target',
          },
          't0',
          TENANT,
        ),
      ),
    show: () => render(element),
    user: () => useAuthStore.getState().user?.id ?? null,
    token: () => useAuthStore.getState().accessToken,
    /** As after a sleep: the held token is past its expiry and nothing has asked for another. */
    expireToken: () => act(() => useAuthStore.setState({ tokenExpiry: Date.now() - 1 })),
    /** Sends a read and keeps how it ended, so a rejection is never left unhandled. */
    request: () => {
      const end: { error: unknown; ok: boolean } = { error: null, ok: false };
      customFetch({ url: RESOURCE_URL, method: 'GET' }).then(
        () => (end.ok = true),
        (error: unknown) => (end.error = error),
      );
      return end;
    },
  };
}

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

const notice = () => screen.queryByTestId('session-renewal-notice');
const noticeCode = () => notice()?.getAttribute('data-notice-code') ?? null;
const tryNowButton = () => screen.getByTestId('session-renewal-try-now');
const signInControl = () => screen.queryByTestId('session-renewal-sign-in');

/** What is on screen, whatever else is around it. */
function shown(): string {
  if (screen.queryByTestId('login-page')) return 'login';
  if (screen.queryByTestId('composer')) return 'page';
  if (screen.queryByTestId('other-page')) return 'other';
  if (notice()) return 'notice';
  return document.querySelector('[data-session-restoring] .animate-pulse') ? 'skeleton' : 'nothing';
}

const cameFrom = () => screen.getByTestId('login-page').getAttribute('data-from');
const write = (value: string) =>
  fireEvent.change(screen.getByTestId('composer'), { target: { value } });
const written = () => screen.getByTestId<HTMLTextAreaElement>('composer').value;

/** Every address the page was sent to by a page load. */
let openedPages: string[];
let originalLocation: PropertyDescriptor | undefined;

beforeAll(async () => {
  await i18next.init({
    lng: 'en-US',
    fallbackLng: false,
    defaultNS: 'common',
    resources: Object.fromEntries(LOCALES.map((lng) => [lng, { common: COMMON[lng] }])),
  });
});

beforeEach(async () => {
  await i18next.changeLanguage('en-US');
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0);
  sessionStorage.clear();
  answers = [];
  refreshes = [];
  sent = [];
  rejectedTokens = [];
  closeTabs = [];
  openedPages = [];
  startedAt = Date.now();
  installPlatform();
  // A tab alone in its browser.
  vi.stubGlobal('BroadcastChannel', undefined);

  originalLocation = Object.getOwnPropertyDescriptor(window, 'location');
  const { origin, href } = window.location;
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      origin,
      pathname: '/page',
      search: '',
      hash: '',
      get href() {
        return openedPages.at(-1) ?? href;
      },
      set href(value: string) {
        openedPages.push(value);
      },
    },
  });
});

afterEach(() => {
  cleanup();
  closeTabs.forEach((close) => close());
  if (originalLocation) Object.defineProperty(window, 'location', originalLocation);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('a page load whose refresh has no verdict', () => {
  it.each([
    ['429', status(429, '60'), MINUTE],
    ['503', status(503), 5 * SECOND],
    ['nothing, because the network failed', cut, 5 * SECOND],
  ])('PageLoad_ShouldOpenThePageAfterTwoRefreshes_WhenTheFirstIsAnswered %s', async (...row) => {
    const [, first, wait] = row;
    answers = [first, minted('t1')];
    const tab = await openTab(null);

    tab.show();
    await advance(0);
    expect(shown()).toBe('notice');
    await advance(wait - 1);
    expect(shown()).toBe('notice');
    expect(refreshes).toEqual([0]);
    await advance(1);

    expect(shown()).toBe('page');
    expect(notice()).toBeNull();
    expect(refreshes).toEqual([0, wait]);
    expect(openedPages).toEqual([]);
  });

  it('PageLoad_ShouldShowTheNoticeInsteadOfTheSkeleton_WhenTheRefreshIsAnswered429', async () => {
    answers = [after(SECOND, status(429, '60'))];
    const tab = await openTab(null);

    tab.show();
    expect(shown()).toBe('skeleton');
    await advance(SECOND);

    expect(shown()).toBe('notice');
    expect(noticeCode()).toBe('session-renewal-waiting');
    expect(notice()).toHaveAttribute('role', 'status');
    expect(notice()).toHaveTextContent(enUS.session.renewal.waiting);
    expect(screen.getAllByTestId('session-renewal-notice')).toHaveLength(1);
    expect(document.querySelector('.animate-pulse')).toBeNull();
    expect(screen.getByRole('main')).toContainElement(notice());
    expect(signInControl()).toBeInTheDocument();
  });

  it('PageLoad_ShouldShowTheNoticeAt10Seconds_WhenTheRefreshIsUnanswered', async () => {
    answers = [after(25 * SECOND, minted('t1'))];
    const tab = await openTab(null);

    tab.show();
    await advance(9_999);
    expect(shown()).toBe('skeleton');
    await advance(1);
    expect(shown()).toBe('notice');
    expect(noticeCode()).toBe('session-renewal-waiting');

    await advance(15 * SECOND);
    expect(shown()).toBe('page');
    expect(tab.token()).toBe('t1');
    expect(refreshes).toEqual([0]);
  });

  it('SignInControl_ShouldStopTheRenewalAndKeepThePage_WhenItIsPressed', async () => {
    answers = [status(429, '60')];
    const tab = await openTab(null);
    tab.show();
    await advance(0);

    fireEvent.click(screen.getByTestId('session-renewal-sign-in'));
    await advance(0);

    expect(shown()).toBe('login');
    expect(cameFrom()).toBe('/page');
    expect(tab.user()).toBeNull();
    await advance(10 * MINUTE);
    expect(refreshes).toEqual([0]);
    expect(shown()).toBe('login');
    expect(openedPages).toEqual([]);
  });

  it.each([401, 403])('PageLoad_ShouldOpenTheSignInPage_WhenTheNextRefreshIs %s', async (code) => {
    answers = [status(429, '60'), status(code)];
    const tab = await openTab(null);
    tab.show();
    await advance(MINUTE - 1);
    expect(shown()).toBe('notice');
    await advance(1);

    expect(shown()).toBe('login');
    expect(cameFrom()).toBe('/page');
    expect(openedPages).toEqual([]);
    await advance(10 * MINUTE);
    expect(refreshes).toEqual([0, MINUTE]);
  });

  it('PageLoad_ShouldOpenTheSignInPageByTheRouter_WhenARequestWaitsForTheTokenToo', async () => {
    answers = [status(503), status(401)];
    const tab = await openTab(null);
    tab.show();
    const request = tab.request();
    await advance(5 * SECOND);

    expect(request).toEqual({ ok: false, error: new Error('Session expired') });
    expect(shown()).toBe('login');
    expect(cameFrom()).toBe('/page');
    expect(openedPages).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('PageLoad_ShouldOpenThePage_WhenTheSameUserSignsInDuringTheWait', async () => {
    answers = [status(429, '60')];
    const tab = await openTab(null);
    tab.show();
    await advance(SECOND);
    expect(shown()).toBe('notice');

    act(() => tab.signIn('t1', LIFETIME));
    await advance(2 * MINUTE);

    expect(shown()).toBe('page');
    expect(refreshes).toEqual([0]);
  });

  it('TryNow_ShouldSendOneRefresh_WhenItIsPressedTwiceAfterTheRetryAfter', async () => {
    answers = [status(429, '60')];
    const tab = await openTab(null);
    tab.show();
    await advance(4 * MINUTE - 1);
    expect(noticeCode()).toBe('session-renewal-waiting');
    expect(screen.queryByTestId('session-renewal-try-now')).toBeNull();

    // The fifth answer in a row.
    await advance(1);
    expect(noticeCode()).toBe('session-renewal-paused');
    expect(notice()).toHaveTextContent(enUS.session.renewal.paused);
    expect(refreshes).toHaveLength(5);
    await advance(MINUTE - 1);
    expect(tryNowButton()).toBeDisabled();
    await advance(1);
    expect(tryNowButton()).toBeEnabled();

    answers = [after(SECOND, minted('t1'))];
    fireEvent.click(tryNowButton());
    fireEvent.click(tryNowButton());
    expect(tryNowButton()).toBeDisabled();
    await advance(SECOND);

    expect(refreshes).toHaveLength(6);
    expect(shown()).toBe('page');
    expect(notice()).toBeNull();
  });

  it.each(LOCALES)('Notice_ShouldBeInTheUsersLanguage_WhenItIs %s', async (locale) => {
    await i18next.changeLanguage(locale);
    const texts = COMMON[locale].session.renewal;
    answers = [status(429, '1')];
    const tab = await openTab(null);
    tab.show();
    await advance(0);
    expect(noticeCode()).toBe('session-renewal-waiting');
    expect(notice()).toHaveTextContent(texts.waiting);
    expect(signInControl()).toHaveTextContent(texts.signIn);

    await advance(4 * SECOND);
    expect(noticeCode()).toBe('session-renewal-paused');
    expect(notice()).toHaveTextContent(texts.paused);
    expect(tryNowButton()).toHaveTextContent(texts.tryNow);
  });
});

describe('an open page during a renewal', () => {
  it('Composer_ShouldKeepItsText_WhenTheConsoleRendersAgainDuringTheWait', async () => {
    answers = [minted('t1')];
    const tab = await openTab(null);
    tab.show();
    await advance(0);
    write('half a reply');

    answers = [status(429, '60'), minted('t2')];
    tab.expireToken();
    tab.request();
    await advance(30 * SECOND);
    expect(noticeCode()).toBe('session-renewal-waiting');
    // The sign-in page is offered only where there is no page to lose.
    expect(signInControl()).toBeNull();
    // Another language renders every text of the console again.
    await act(() => i18next.changeLanguage('pt-BR'));
    expect(notice()).toHaveTextContent(ptBR.session.renewal.waiting);
    expect(written()).toBe('half a reply');

    await advance(30 * SECOND);
    expect(tab.token()).toBe('t2');
    expect(notice()).toBeNull();
    expect(written()).toBe('half a reply');
    expect(openedPages).toEqual([]);
  });

  it('Notice_ShouldAppearOnlyAtTheExpiry_WhenTheHeldTokenStillWorks', async () => {
    // The proactive refresh, one minute ahead of the expiry.
    answers = [status(429, '90')];
    const tab = await openTab(LIFETIME);
    tab.show();
    await advance(LIFETIME - LEAD);
    expect(refreshes).toEqual([LIFETIME - LEAD]);
    expect(notice()).toBeNull();
    await advance(LEAD - 1);
    expect(notice()).toBeNull();
    await advance(1);

    expect(noticeCode()).toBe('session-renewal-waiting');
    expect(shown()).toBe('page');
  });

  it('Notice_ShouldNotAppear_WhenTheRenewalEndsBeforeTheExpiry', async () => {
    answers = [status(429, '30'), minted('t1')];
    const tab = await openTab(LIFETIME);
    const seen: (string | null)[] = [];
    tab.show();
    for (let minute = 0; minute < 20; minute += 1) {
      await advance(MINUTE);
      seen.push(noticeCode());
    }

    expect(tab.token()).toBe('t1');
    expect(new Set(seen)).toEqual(new Set([null]));
  });

  it('Notice_ShouldAppear_WhenPlatformRejectsTheHeldTokenDuringTheRenewal', async () => {
    answers = [status(429, '90')];
    const tab = await openTab(LIFETIME);
    tab.show();
    await advance(LIFETIME - LEAD);
    expect(notice()).toBeNull();

    rejectedTokens = ['t0'];
    tab.request();
    await advance(0);

    expect(noticeCode()).toBe('session-renewal-waiting');
    expect(refreshes).toHaveLength(1);
  });

  it('Page_ShouldStay_WhenTheMachineGoesOfflineAndTheTokenExpires', async () => {
    answers = [cut];
    const tab = await openTab(10 * MINUTE);
    tab.show();
    write('half a reply');
    window.dispatchEvent(new Event('offline'));
    await advance(10 * MINUTE - 1);
    expect(notice()).toBeNull();
    expect(shown()).toBe('page');
    await advance(1);
    expect(noticeCode()).not.toBeNull();

    await advance(15 * MINUTE);
    expect(shown()).toBe('page');
    expect(written()).toBe('half a reply');
    expect(tab.user()).toBe(USER.id);
    expect(openedPages).toEqual([]);
  });

  it.each([
    ['nobody touches anything', false],
    ['a request waits for the token', true],
  ])('Page_ShouldGoToSignInKeepingTheLocation_WhenTheSessionEndedAnd %s', async (...row) => {
    const [, isARequestWaiting] = row;
    // Reloaded and restored earlier; the proactive refresh then outlives the token.
    answers = [minted('t1'), status(429, '90'), status(401)];
    const tab = await openTab(null);
    tab.show();
    await advance(LIFETIME - LEAD + 85 * SECOND);
    expect(shown()).toBe('page');
    expect(noticeCode()).toBe('session-renewal-waiting');
    const request = isARequestWaiting ? tab.request() : null;
    await advance(5 * SECOND);

    expect(shown()).toBe('login');
    expect(cameFrom()).toBe('/page');
    expect(tab.user()).toBeNull();
    expect(tab.token()).toBeNull();
    expect(openedPages).toEqual([]);
    expect(refreshes).toHaveLength(3);
    if (request) expect(request.error).toEqual(new Error('Session expired'));
    await advance(10 * MINUTE);
    expect(refreshes).toHaveLength(3);
  });

  it('Page_ShouldStay_WhenTheRenewalIsRefusedWhileTheHeldTokenStillWorks', async () => {
    answers = [status(429, '30'), status(401)];
    const tab = await openTab(LIFETIME);
    tab.show();
    await advance(LIFETIME - LEAD + 30 * SECOND);

    expect(refreshes).toHaveLength(2);
    expect(shown()).toBe('page');
    expect(tab.user()).toBe(USER.id);
  });

  it.each([
    ['restored by a reload', null],
    ['signed in by the form', LIFETIME],
  ])('OtherPage_ShouldOpen_WhenTheFirstRefreshIsUnansweredInAPage %s', async (...row) => {
    const [, validForMs] = row;
    answers = [minted('t1')];
    const tab = await openTab(validForMs);
    tab.show();
    await advance(0);
    answers = [silence];
    tab.expireToken();
    tab.request();
    await advance(3 * SECOND);
    expect(shown()).toBe('page');
    expect(notice()).toBeNull();

    fireEvent.click(screen.getByTestId('go-to-other'));
    await advance(0);
    expect(shown()).toBe('other');
    expect(document.querySelector('[data-session-restoring]')).toBeNull();

    // And once the renewal is in progress, too.
    await advance(7 * SECOND);
    expect(shown()).toBe('other');
    expect(noticeCode()).toBe('session-renewal-waiting');
  });

  it('Page_ShouldStay_WhenTheSameUserSignedInAfterARefusedPageLoad', async () => {
    answers = [status(401)];
    const tab = await openTab(null);
    tab.show();
    await advance(0);
    expect(shown()).toBe('login');
    cleanup();

    tab.signIn('t1', LIFETIME);
    tab.show();
    await advance(0);
    answers = [status(429, '60')];
    tab.expireToken();
    fireEvent.click(screen.getByTestId('go-to-other'));
    await advance(0);

    expect(shown()).toBe('other');
    expect(noticeCode()).toBe('session-renewal-waiting');
  });

  it('User_ShouldStaySignedInUntilARequest_WhenABackgroundRefreshIsRefusedAtOnce', async () => {
    answers = [status(401)];
    const tab = await openTab(LIFETIME);
    tab.show();
    // The session manager asks for a refresh by itself; no renewal is in progress.
    tab.expireToken();
    await advance(0);
    expect(refreshes).toHaveLength(1);
    expect(tab.user()).toBe(USER.id);

    tab.request();
    await advance(0);
    expect(tab.user()).toBeNull();
    expect(openedPages).toEqual(['/login']);
  });

  it('Page_ShouldStay_WhenAnImpersonationTokenExpiredWhileTheMachineSlept', async () => {
    const tab = await openTab(LIFETIME);
    tab.show();
    tab.impersonate(MINUTE);
    await advance(0);
    // The clock moves and the timers do not.
    vi.setSystemTime(Date.now() + 2 * MINUTE);

    fireEvent.click(screen.getByTestId('go-to-other'));
    await advance(0);

    expect(shown()).toBe('other');
    expect(tab.user()).toBe(USER.id);
    expect(refreshes).toEqual([]);
  });

  it('Page_ShouldGoToSignIn_WhenTheGuardsOwnRefreshIsRefusedAtOnce', async () => {
    answers = [status(401)];
    const tab = await openTab(LIFETIME);
    tab.show();
    await advance(0);
    tab.expireToken();
    fireEvent.click(screen.getByTestId('go-to-other'));
    await advance(0);

    expect(shown()).toBe('login');
    expect(cameFrom()).toBe('/other');
    expect(openedPages).toEqual([]);
  });
});
