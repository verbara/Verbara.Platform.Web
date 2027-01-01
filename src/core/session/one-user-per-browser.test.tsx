import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, type ReactElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes } from 'react-router';
import i18next from 'i18next';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import common from '../../../public/locales/en-US/common.json';

/**
 * A browser holds one refresh cookie, whoever signs in (spec `session-renewal-without-a-verdict`,
 * "A sign-in SHALL go after the refreshes that are still out" and "A token of another user SHALL NOT
 * be used").
 *
 * The client, the auth store, the sign-in page, the guard and the session manager are the real ones,
 * loaded afresh for each tab. The fake Platform keeps the browser's one cookie: an answer writes or
 * deletes it when it lands, and a request that was aborted leaves it alone. The clock is replaced, so
 * no test here spends real time.
 */

const REFRESH_URL = '/api/v1/auth/refresh';
const LOGIN_URL = '/api/v1/auth/login';
const MFA_URL = '/api/v1/auth/mfa/verify';
const RESOURCE_URL = '/api/v1/test';
const TENANT = 'acme';
const MINUTE = 60_000;
const LIFETIME = 15 * MINUTE;
const NEVER = Number.POSITIVE_INFINITY;
const REPLACED_LOGIN = '/login?reason=session-replaced';

interface Person {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly role: string;
}
const ANA: Person = { id: 'ana', email: 'ana@demo.test', displayName: 'Ana', role: 'Agent' };
const BEA: Person = { id: 'bea', email: 'bea@demo.test', displayName: 'Bea', role: 'Agent' };
const PEOPLE = [ANA, BEA];

/** How Platform treats one refresh; `status` 401 deletes the cookie. */
interface RefreshPlan {
  readonly delayMs?: number;
  readonly status?: 200 | 401;
  /** Replaces members of the body; `undefined` leaves one out. */
  readonly body?: Record<string, unknown>;
}

interface SignInPlan {
  readonly delayMs?: number;
  readonly status?: 200 | 401;
}

/** The user whose refresh cookie the browser holds. */
let cookie: Person | null;
/** What was sent and what landed, in order, with its time since the test began. */
let log: string[];
let signals: (AbortSignal | null | undefined)[];
/** The token of every other request. */
let requests: string[];
/** Every address the page was sent to. */
let openedPages: string[];
let messages: string[];
let refreshPlans: RefreshPlan[];
let signInPlan: SignInPlan;
let rejectedTokens: string[];
let startedAt: number;
let minted: number;
let originalLocation: PropertyDescriptor | undefined;

const seconds = () => (Date.now() - startedAt) / 1000;
const note = (event: string) => log.push(`${seconds()} ${event}`);

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** Answers after `delayMs`, unless the request is aborted first. */
function answerAfter(
  delayMs: number,
  signal: AbortSignal | null | undefined,
  land: () => Response,
): Promise<Response> {
  return new Promise((done, reject) => {
    const abort = () => reject(new DOMException('Aborted', 'AbortError'));
    if (signal?.aborted) {
      abort();
      return;
    }
    signal?.addEventListener('abort', abort);
    if (delayMs === NEVER) return;
    if (delayMs === 0) {
      done(land());
      return;
    }
    // eslint-disable-next-line no-restricted-syntax -- no real time passes: vi.useFakeTimers() runs in beforeEach and the tests move the clock
    setTimeout(() => {
      if (!signal?.aborted) done(land());
    }, delayMs);
  });
}

function tokenBody(person: Person) {
  minted += 1;
  return {
    accessToken: `${person.id}-${minted}`,
    expiresAt: new Date(Date.now() + LIFETIME).toISOString(),
    user: person,
    tenantId: TENANT,
    permissions: [],
    features: {},
  };
}

function installPlatform(): void {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init?: RequestInit): Promise<Response> => {
      const { pathname } = new URL(input, 'http://localhost');
      const signal = init?.signal;

      if (pathname === REFRESH_URL) {
        const plan = refreshPlans.shift() ?? {};
        const owner = cookie;
        note(`refresh of ${owner?.id ?? 'nobody'}`);
        signals.push(signal);
        return answerAfter(plan.delayMs ?? 0, signal, () => {
          if (owner === null || plan.status === 401) {
            cookie = null;
            return new Response(null, { status: 401 });
          }
          cookie = owner;
          return json({ ...tokenBody(owner), ...plan.body });
        });
      }

      if (pathname === LOGIN_URL || pathname === MFA_URL) {
        note(pathname === LOGIN_URL ? 'sign-in' : 'mfa step');
        const { email } = JSON.parse(String(init?.body)) as { email?: string };
        const person = PEOPLE.find((p) => p.email === email) ?? BEA;
        return answerAfter(signInPlan.delayMs ?? 0, signal, () => {
          if (signInPlan.status === 401) return json({ error: 'invalid' }, 401);
          cookie = person;
          note(`signed in as ${person.id}`);
          return json(tokenBody(person));
        });
      }

      // The brand of the sign-in page.
      if (pathname !== RESOURCE_URL) return Promise.resolve(json(null, 404));
      const token = (init?.headers as Record<string, string> | undefined)?.Authorization ?? 'none';
      requests.push(token.replace('Bearer ', ''));
      return Promise.resolve(
        json({ ok: true }, rejectedTokens.includes(requests.at(-1) ?? '') ? 401 : 200),
      );
    }),
  );
}

/** The exclusivity of the browser's Web Locks, shared by every tab. */
function installLocks(): void {
  let chain: Promise<unknown> = Promise.resolve();
  Object.defineProperty(globalThis.navigator, 'locks', {
    configurable: true,
    value: {
      request: <T,>(_name: string, body: () => Promise<T>): Promise<T> => {
        const turn = chain.then(body);
        chain = turn.catch(() => undefined);
        return turn;
      },
    },
  });
}

function removeLocks(): void {
  Object.defineProperty(globalThis.navigator, 'locks', { value: undefined, configurable: true });
}

let openTabs: (() => void)[];
const i18n = i18next.createInstance();

beforeAll(async () => {
  await i18n.init({
    lng: 'en-US',
    resources: { 'en-US': { common } },
    ns: ['common'],
    defaultNS: 'common',
  });
});

/** Opens a tab where `person` is signed in, or nobody. */
async function openTab(person: Person | null, validForMs = 10 * MINUTE) {
  vi.resetModules();
  sessionStorage.clear();
  const { useAuthStore } = await import('@/core/auth/auth-store');
  const client = await import('@/core/api/client');
  const renewal = await import('@/core/api/session-renewal');
  const { LoginPage } = await import('@/core/auth/login-page');
  const { AuthGuard } = await import('@/core/auth/auth-guard');
  const { SessionManager } = await import('./session-manager');
  if (person) {
    useAuthStore
      .getState()
      .setAuth(`${person.id}-0`, Date.now() + validForMs, person, TENANT, [], {});
  }
  openTabs.push(() => useAuthStore.getState().logout());

  const show = (element: ReactElement, at: string, isStrict = false) =>
    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter initialEntries={[at]}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="*" element={element} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </I18nextProvider>,
      isStrict ? { wrapper: StrictMode } : {},
    );

  return {
    ...client,
    store: useAuthStore,
    phase: () => renewal.useSessionRenewalStore.getState().phase,
    held: () => {
      const { user, accessToken } = useAuthStore.getState();
      return { user: user?.id ?? null, token: accessToken };
    },
    signOut: () => useAuthStore.getState().logout(),
    /** A refresh that always reaches Platform. */
    refresh: () =>
      client.renewAccessToken({
        force: true,
        rejectedToken: useAuthStore.getState().accessToken,
      }),
    openLogin: (at = '/login') => show(<div>another page</div>, at),
    /** As `main.tsx` renders it: in development every component mounts twice. */
    openLoginInStrictMode: () => show(<div>another page</div>, '/login', true),
    /** What a reload leaves: the stored user, and no token. */
    reload: () => {
      useAuthStore.setState({ accessToken: null, tokenExpiry: null });
      return show(
        <AuthGuard>
          <div>guarded page</div>
        </AuthGuard>,
        '/agent',
      );
    },
    runSessionManager: () => show(<SessionManager />, '/agent'),
    impersonate: () =>
      useAuthStore.getState().startImpersonation(
        {
          accessToken: 'impersonation-token',
          expiresAt: new Date(Date.now() + 60 * MINUTE).toISOString(),
          targetTenantId: 'target',
          targetTenantName: 'Target',
        },
        useAuthStore.getState().accessToken ?? '',
        TENANT,
      ),
  };
}

type Tab = Awaited<ReturnType<typeof openTab>>;

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

function press(person: Person): void {
  fireEvent.change(screen.getByTestId('login-email'), { target: { value: person.email } });
  fireEvent.change(screen.getByTestId('login-password'), { target: { value: 'Correct-Horse-1' } });
  fireEvent.click(screen.getByTestId('login-submit'));
}

function pressMfaCode(): void {
  '123456'.split('').forEach((digit, i) => {
    fireEvent.change(screen.getByTestId(`login-mfa-digit-${i}`), { target: { value: digit } });
  });
}

/** The end of every order test: the browser's next refresh is this person's, and so is the tab. */
async function expectNextRefreshIsFor(tab: Tab, person: Person): Promise<void> {
  const asked = tab.refresh();
  await advance(0);
  await expect(asked).resolves.toBe('renewed');
  expect(log.at(-1)).toBe(`${seconds()} refresh of ${person.id}`);
  expect(tab.held()).toEqual({ user: person.id, token: `${person.id}-${minted}` });
  expect(cookie).toBe(person);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0);
  vi.stubEnv('VITE_DEFAULT_TENANT_ID', TENANT);
  cookie = ANA;
  log = [];
  signals = [];
  requests = [];
  openedPages = [];
  messages = [];
  refreshPlans = [];
  signInPlan = {};
  rejectedTokens = [];
  openTabs = [];
  minted = 0;
  startedAt = Date.now();
  installLocks();
  installPlatform();
  vi.stubGlobal(
    'BroadcastChannel',
    class {
      onmessage = null;
      postMessage(message: { type: string }) {
        messages.push(message.type);
      }
      close() {}
    },
  );

  originalLocation = Object.getOwnPropertyDescriptor(window, 'location');
  const { origin, href, hostname } = window.location;
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      origin,
      hostname,
      pathname: '/login',
      search: '',
      hash: '',
      get href() {
        return openedPages.at(-1) ?? href;
      },
      set href(value: string) {
        note('page left');
        openedPages.push(value);
      },
    },
  });
});

afterEach(() => {
  cleanup();
  openTabs.forEach((signOut) => signOut());
  if (originalLocation) Object.defineProperty(window, 'location', originalLocation);
  removeLocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const LOCKS = [
  ['with', installLocks],
  ['without', removeLocks],
] as const;

describe.each(LOCKS)('a sign-in after a refresh of this tab, %s Web Locks', (_case, locks) => {
  beforeEach(locks);

  it.each([200, 401] as const)(
    'SignIn_ShouldBeSentAfterTheAnswer_WhenTheRefreshOfThePreviousUserIsAnswered%i',
    async (status) => {
      const tab = await openTab(ANA);
      refreshPlans = [{ delayMs: 3_000, status }];
      void tab.refresh();
      await advance(1_000);
      tab.signOut();
      tab.openLogin();

      press(BEA);
      await advance(1_999);
      expect(log).toEqual(['0 refresh of ana']);
      expect(screen.getByTestId('login-submit')).toBeDisabled();
      await advance(1);

      expect(log).toEqual(['0 refresh of ana', '3 sign-in', '3 signed in as bea']);
      expect(signals[0]?.aborted).toBe(false);
      await expectNextRefreshIsFor(tab, BEA);
    },
  );

  it.each([
    [4, 10],
    [30, 30],
  ])(
    'SignIn_ShouldAbortTheRefreshAndGo_WhenItHasBeenOutFor%iSecondsUnanswered',
    async (pressedAt, sentAt) => {
      const tab = await openTab(ANA);
      // It is answered after a minute, for whoever still listens.
      refreshPlans = [{ delayMs: MINUTE }];
      void tab.refresh();
      await advance(pressedAt * 1000);
      tab.signOut();
      tab.openLogin();

      press(BEA);
      await advance((sentAt - pressedAt) * 1000);

      expect(signals[0]?.aborted).toBe(true);
      expect(log).toEqual(['0 refresh of ana', `${sentAt} sign-in`, `${sentAt} signed in as bea`]);
      const held = tab.held();
      await advance(MINUTE);
      expect(cookie).toBe(BEA);
      expect(tab.held()).toEqual(held);
      expect(tab.phase()).toBe('idle');
      await expectNextRefreshIsFor(tab, BEA);
    },
  );

  it('MfaStep_ShouldBeSentAfterTheAnswer_WhenARefreshIsOut', async () => {
    const tab = await openTab(ANA);
    refreshPlans = [{ delayMs: 3_000, status: 401 }];
    void tab.refresh();
    await advance(1_000);
    tab.signOut();
    tab.store.getState().setMfaPending('mfa-1', BEA.email, TENANT);
    tab.openLogin();

    pressMfaCode();
    await advance(2_000);

    expect(log).toEqual(['0 refresh of ana', '3 mfa step', '3 signed in as bea']);
    await expectNextRefreshIsFor(tab, BEA);
  });

  it.each([
    ['answered', 7_000],
    ['never answered', NEVER],
  ])(
    'MfaStep_ShouldNeverBeSent_WhenItIsCancelledWhileTheRefreshIsOutAnd %s',
    async (_end, delayMs) => {
      const tab = await openTab(ANA);
      refreshPlans = [{ delayMs }];
      void tab.refresh();
      await advance(1_000);
      tab.signOut();
      tab.store.getState().setMfaPending('mfa-1', BEA.email, TENANT);
      tab.openLogin();

      pressMfaCode();
      await advance(500);
      fireEvent.click(screen.getByTestId('login-mfa-cancel'));
      await advance(MINUTE);

      expect(log).toEqual(['0 refresh of ana']);
      expect(tab.held()).toEqual({ user: null, token: null });
    },
  );

  it('SignIn_ShouldNeverBeSent_WhenTheUserLeavesForForgotPasswordWhileARefreshIsOut', async () => {
    const tab = await openTab(ANA);
    refreshPlans = [{ delayMs: 7_000 }];
    void tab.refresh();
    await advance(1_000);
    tab.signOut();
    tab.openLogin();

    press(BEA);
    await advance(500);
    fireEvent.click(screen.getByTestId('login-forgot-password'));
    await advance(MINUTE);

    expect(log).toEqual(['0 refresh of ana']);
    expect(tab.held()).toEqual({ user: null, token: null });
  });

  it('SignIn_ShouldBeSent_WhenAnMfaStepWasCancelledJustBefore', async () => {
    const tab = await openTab(ANA);
    refreshPlans = [{ delayMs: 7_000 }];
    void tab.refresh();
    await advance(1_000);
    tab.signOut();
    tab.store.getState().setMfaPending('mfa-1', BEA.email, TENANT);
    tab.openLogin();
    pressMfaCode();
    await advance(500);
    fireEvent.click(screen.getByTestId('login-mfa-cancel'));

    press(BEA);
    await advance(MINUTE);

    expect(log).toEqual(['0 refresh of ana', '7 sign-in', '7 signed in as bea']);
    await expectNextRefreshIsFor(tab, BEA);
  });

  it('SignInAndMfaStep_ShouldBeSent_WhenReactMountsTwice', async () => {
    const tab = await openTab(null);
    signInPlan = { status: 401 };
    tab.openLoginInStrictMode();
    press(BEA);
    await advance(0);
    act(() => tab.store.getState().setMfaPending('mfa-1', BEA.email, TENANT));
    pressMfaCode();
    await advance(0);

    expect(log).toEqual(['0 sign-in', '0 mfa step']);
  });

  it('SignIn_ShouldBeSentAfterTheSessionCheck_WhenOneIsOut', async () => {
    const tab = await openTab(ANA);
    refreshPlans = [{ delayMs: 3_000 }];
    void tab.probeSession();
    await advance(1_000);
    tab.signOut();
    tab.openLogin();

    press(BEA);
    await advance(2_000);

    expect(log).toEqual(['0 refresh of ana', '3 sign-in', '3 signed in as bea']);
    await expectNextRefreshIsFor(tab, BEA);
  });

  it('Refresh_ShouldWaitForTheSignIn_WhenItIsAskedForWhileOneIsOut', async () => {
    const tab = await openTab(ANA);
    signInPlan = { delayMs: 2_000, status: 401 };
    tab.openLogin();
    press(BEA);
    await advance(1_000);

    const asked = tab.refresh();
    await advance(999);
    expect(log).toEqual(['0 sign-in']);
    await advance(1);

    await expect(asked).resolves.toBe('renewed');
    expect(log).toEqual(['0 sign-in', '2 refresh of ana']);
  });

  it('SignIn_ShouldBeSentAtOnceAndOnce_WhenNoRefreshIsOut', async () => {
    const tab = await openTab(null);
    tab.openLogin();
    press(BEA);
    await advance(0);
    expect(log).toEqual(['0 sign-in', '0 signed in as bea']);
    await advance(MINUTE);
    expect(log).toHaveLength(2);
    await expectNextRefreshIsFor(tab, BEA);
  });

  it('MfaStep_ShouldBeSentAtOnceAndOnce_WhenNoRefreshIsOut', async () => {
    const tab = await openTab(null);
    tab.store.getState().setMfaPending('mfa-1', BEA.email, TENANT);
    tab.openLogin();
    pressMfaCode();
    await advance(0);
    expect(log).toEqual(['0 mfa step', '0 signed in as bea']);
    await advance(MINUTE);
    expect(log).toHaveLength(2);
    await expectNextRefreshIsFor(tab, BEA);
  });

  it('SignIn_ShouldBeGivenUpAndFreeTheForm_WhenNobodyAnswersFor150Seconds', async () => {
    const tab = await openTab(null);
    signInPlan = { delayMs: NEVER };
    tab.openLogin();
    press(BEA);
    await advance(149_999);
    expect(screen.queryByTestId('login-error')).toBeNull();
    await advance(1);
    expect(screen.getByTestId('login-error')).toHaveAttribute(
      'data-error-code',
      'invalid-credentials',
    );

    signInPlan = {};
    press(BEA);
    await advance(0);
    await expectNextRefreshIsFor(tab, BEA);
  });

  it.each([
    ['ItsAnswer', 3_000, 3],
    ['TheAbort', NEVER, 10],
  ])('SingleSignOn_ShouldLeaveThePageAfter%s_WhenARefreshIsOut', async (_end, delayMs, leftAt) => {
    const tab = await openTab(ANA);
    refreshPlans = [{ delayMs }];
    void tab.refresh();
    await advance(1_000);
    tab.signOut();
    tab.openLogin();

    fireEvent.click(screen.getByTestId('login-sso-button'));
    await advance(leftAt * 1000 - 1_001);
    expect(openedPages).toEqual([]);
    await advance(1);

    expect(openedPages).toEqual([
      expect.stringContaining('/api/v1/auth/oidc/login?tenant_id=acme'),
    ]);
    expect(signals[0]?.aborted).toBe(leftAt === 10);
  });
});

describe('a sign-in and the other tabs', () => {
  it('SignIn_ShouldTakeItsTurn_WhenTheRefreshOfAnotherTabIsOut', async () => {
    const first = await openTab(ANA);
    const second = await openTab(null);
    refreshPlans = [{ delayMs: 3_000 }];
    signInPlan = { delayMs: 2_000 };
    void first.refresh();
    await advance(1_000);
    second.openLogin();
    press(BEA);
    await advance(3_000);
    expect(log).toEqual(['0 refresh of ana', '3 sign-in']);

    // The first tab asks again while the sign-in is out.
    const asked = first.refresh();
    await advance(1_000);

    expect(log.slice(1, 4)).toEqual(['3 sign-in', '5 signed in as bea', '5 refresh of bea']);
    await expect(asked).resolves.toBe('replaced');
    await expectNextRefreshIsFor(second, BEA);
  });

  it('MfaStep_ShouldTakeItsTurn_WhenTheRefreshOfAnotherTabIsOut', async () => {
    const first = await openTab(ANA);
    const second = await openTab(null);
    refreshPlans = [{ delayMs: 3_000 }];
    void first.refresh();
    await advance(1_000);
    second.store.getState().setMfaPending('mfa-1', BEA.email, TENANT);
    second.openLogin();
    pressMfaCode();
    await advance(2_000);

    expect(log).toEqual(['0 refresh of ana', '3 mfa step', '3 signed in as bea']);
    await expectNextRefreshIsFor(second, BEA);
  });

  it('SignIn_ShouldGoAfter10SecondsAndLeaveTheOtherTabAlone_WhenItsRefreshIsNotAnswered', async () => {
    const first = await openTab(ANA);
    const second = await openTab(null);
    refreshPlans = [{ delayMs: NEVER }];
    void first.refresh();
    await advance(1_000);
    second.openLogin();
    press(BEA);
    await advance(9_999);
    expect(log).toEqual(['0 refresh of ana']);
    await advance(1);

    expect(log).toEqual(['0 refresh of ana', '11 sign-in', '11 signed in as bea']);
    expect(signals[0]?.aborted).toBe(false);
    // Given up by its own tab at 150 s, which frees the lock.
    await advance(139_000);
    await expectNextRefreshIsFor(second, BEA);
  });

  it('RefreshOfThisTab_ShouldNotBeSent_WhenItStillQueuedAsTheSignInWent', async () => {
    const first = await openTab(ANA);
    const second = await openTab(ANA);
    refreshPlans = [{ delayMs: 12_000 }];
    signInPlan = { delayMs: 5_000 };
    void first.refresh();
    void second.refresh();
    await advance(1_000);
    second.openLogin();
    press(BEA);
    await advance(14_000);

    expect(log).toEqual(['0 refresh of ana', '11 sign-in']);
    await advance(1_000);
    expect(log.at(-1)).toBe('16 signed in as bea');
    await expectNextRefreshIsFor(second, BEA);
  });

  it('SignIn_ShouldBeSentOnceWithoutTheLock_WhenTheLockCannotBeHad', async () => {
    const tab = await openTab(null);
    Object.defineProperty(globalThis.navigator, 'locks', {
      configurable: true,
      value: { request: () => Promise.reject(new DOMException('Denied', 'SecurityError')) },
    });
    tab.openLogin();
    press(BEA);
    await advance(MINUTE);

    expect(log).toEqual(['0 sign-in', '0 signed in as bea']);
    expect(tab.held()).toEqual({ user: BEA.id, token: 'bea-1' });
  });

  it('SingleSignOn_ShouldLeaveThePageAtOnce_WhenOnlyAnotherTabHasARefreshOut', async () => {
    const first = await openTab(ANA);
    const second = await openTab(null);
    refreshPlans = [{ delayMs: NEVER }];
    void first.refresh();
    await advance(1_000);
    second.openLogin();

    fireEvent.click(screen.getByTestId('login-sso-button'));
    await advance(0);

    expect(openedPages).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(false);
  });
});

describe('a token of another user', () => {
  /** What asks for the refresh in the tab of the first user, and how long after it starts. */
  const askers: readonly (readonly [string, (tab: Tab) => unknown, afterMs: number])[] = [
    [
      'ARequestNeedsIt',
      (tab) => {
        tab.store.setState({ tokenExpiry: Date.now() - 1 });
        return tab.customFetch({ url: RESOURCE_URL, method: 'POST' });
      },
      0,
    ],
    [
      'ARequestWasAnswered401',
      (tab) => {
        rejectedTokens = ['ana-0'];
        return tab.customFetch({ url: RESOURCE_URL, method: 'POST' });
      },
      0,
    ],
    [
      'TheTokenIsAboutToExpire',
      (tab) => {
        // A long idle window: the idle warning, which pauses this timer, never opens.
        tab.store.setState({ sessionIdleTimeoutMinutes: 60 });
        tab.runSessionManager();
      },
      9 * MINUTE,
    ],
    ['TheSessionIsChecked', (tab) => tab.probeSession(), 0],
    ['ThePageIsReloaded', (tab) => tab.reload(), 0],
  ];

  /** The tab of ANA, in a browser where BEA signed in in another tab. */
  async function openBothTabs() {
    const ana = await openTab(ANA);
    const bea = await openTab(BEA);
    cookie = BEA;
    return { ana, bea };
  }

  it.each(askers)('Tab_ShouldEndAtTheSignInPage_When%s', async (asker, ask, afterMs) => {
    const { ana, bea } = await openBothTabs();

    const asked = Promise.resolve(ask(ana)).catch((error: unknown) => error);
    await advance(afterMs);
    const outcome = await asked;

    expect(ana.held()).toEqual({ user: null, token: null });
    expect(openedPages).toEqual([REPLACED_LOGIN]);
    expect(requests.filter((token) => token !== 'ana-0')).toEqual([]);
    expect(screen.queryByText('guarded page')).toBeNull();
    // The other tabs are not told: the cookie is good and belongs to their session.
    expect(messages).toEqual([]);
    expect(ana.phase()).toBe('idle');
    if (asker.startsWith('ARequest')) expect(outcome).toEqual(new Error('Session expired'));
    if (asker === 'TheSessionIsChecked') expect(outcome).toBe('unknown');

    cleanup();
    ana.openLogin(openedPages[0]);
    expect(screen.getByTestId('login-notice')).toHaveAttribute(
      'data-notice-code',
      'session-replaced',
    );
    cleanup();
    expect(bea.held()).toEqual({ user: BEA.id, token: 'bea-0' });
    await expectNextRefreshIsFor(bea, BEA);
  });

  it('Renewal_ShouldEndReplaced_WhenTheNextAnswerIsForAnotherUser', async () => {
    const tab = await openTab(ANA);
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 503 }));
    void tab.refresh();
    await advance(0);
    expect(tab.phase()).toBe('waiting');
    cookie = BEA;

    await advance(5_000);

    expect(tab.held()).toEqual({ user: null, token: null });
    expect(openedPages).toEqual([REPLACED_LOGIN]);
    await advance(10 * MINUTE);
    expect(log.filter((line) => line.includes('refresh'))).toEqual(['5 refresh of bea']);
  });

  it('Token_ShouldBeInstalledWithoutANotice_WhenTheSameUserSignedInAgainElsewhere', async () => {
    const first = await openTab(ANA);
    const second = await openTab(null);
    second.openLogin();
    press(ANA);
    await advance(0);

    await expectNextRefreshIsFor(first, ANA);
    expect(openedPages).toEqual([]);
  });

  it('Token_ShouldNotBeInstalled_WhenOnlyTheCaseOfTheTenantDiffers', async () => {
    const tab = await openTab(ANA);
    refreshPlans = [{ body: { tenantId: 'Acme' } }];

    const asked = tab.refresh();
    await advance(0);

    await expect(asked).resolves.toBe('replaced');
    expect(tab.held()).toEqual({ user: null, token: null });
    expect(openedPages).toEqual([REPLACED_LOGIN]);
  });

  it('Token_ShouldChangeNothing_WhenNobodyIsSignedInInThisTab', async () => {
    const tab = await openTab(null);

    const asked = tab.refresh();
    await advance(0);

    await expect(asked).resolves.toBe('undecided');
    expect(tab.held()).toEqual({ user: null, token: null });
    expect(openedPages).toEqual([]);
    expect(messages).toEqual([]);
  });

  it.each([
    ['active', 'TheOperator', ANA],
    ['unknown', 'AnotherUser', BEA],
  ] as const)(
    'SessionCheck_ShouldAnswer_%s_WhenItIsFor%s_DuringAnImpersonation',
    async (verdict, _who, owner) => {
      const tab = await openTab(ANA);
      tab.impersonate();
      const before = tab.store.getState();
      cookie = owner;

      const check = tab.probeSession();
      await advance(0);

      await expect(check).resolves.toBe(verdict);
      expect(tab.store.getState()).toEqual(before);
      expect(openedPages).toEqual([]);
      expect(messages).toEqual([]);
      expect(tab.phase()).toBe('idle');
    },
  );

  it.each([
    ['NoUser', { user: undefined }],
    ['AUserWithoutAnId', { user: { email: ANA.email } }],
    ['NoTenant', { tenantId: undefined }],
  ])('Token_ShouldNotBeInstalledAndTheUserStays_WhenTheAnswerNames%s', async (_case, body) => {
    const tab = await openTab(ANA);
    refreshPlans = [{ body }];

    const asked = tab.refresh();
    await advance(0);

    await expect(asked).resolves.toBe('undecided');
    expect(tab.held()).toEqual({ user: ANA.id, token: 'ana-0' });
    expect(tab.phase()).toBe('waiting');
    expect(openedPages).toEqual([]);
  });
});
