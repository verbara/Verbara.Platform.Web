import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import i18next from 'i18next';
import { useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import enUS from '../../../public/locales/en-US/common.json';

/**
 * How the live connections and the data on screen come back when the console renews the session by
 * itself (spec `realtime-connection-lifecycle`, "A server close that forbids a reconnect MUST be
 * resolved against the session"; spec `session-renewal-without-a-verdict`, "The console SHALL recover
 * by itself when the token is renewed").
 *
 * The client, the renewal, the stores, the query client, the guard, the session manager, the event
 * stream's hook, the realtime bootstrap, the hub and the agent teardown are the real ones, loaded
 * afresh for each test. SignalR's `HubConnection` is real too, over the in-memory transport. `fetch`,
 * `EventSource`, the clock and the random source are replaced: no test here spends real time.
 */
vi.mock('@microsoft/signalr', async (importOriginal) => {
  const { withInMemoryTransport } = await import('@/test/signalr-harness');
  return withInMemoryTransport(await importOriginal<typeof import('@microsoft/signalr')>());
});

import { hubServer } from '@/test/signalr-harness';

const REFRESH_URL = '/api/v1/auth/refresh';
const AGENT_ME_URL = '/api/v1/agents/me';
const AGENT_STATE_URL = '/api/v1/agents/me/state';
const FIRST_READ = '/api/v1/test/first';
const LATE_READ = '/api/v1/test/late';
const SESSION_ENDED = 'open:/login?reason=session-ended';
const USER = { id: 'u1', email: 'ana@demo.test', displayName: 'Ana', role: 'Agent' };
const OTHER_USER = { id: 'u2', email: 'leo@demo.test', displayName: 'Leo', role: 'Agent' };
const TENANT = 'tenant-1';
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const LIFETIME = 15 * MINUTE;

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
  (accessToken: string, user = USER): Answer =>
  async () =>
    new Response(
      JSON.stringify({
        accessToken,
        expiresAt: new Date(Date.now() + LIFETIME).toISOString(),
        user,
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
/** Every read that reached Platform: its path and its token. */
let reads: { url: string; token: string }[];
let rejectedTokens: string[];
/** What Platform says of the agent. */
let agentState: string;
/** In order: the agent set offline, the session cleared, a request without a token, a page load. */
let events: string[];
/** Whether a page load came with the last sign-out, before the guard could open the sign-in page. */
let leftAtOnce: boolean;
let startedAt: number;
const now = () => Date.now() - startedAt;
const readsOf = (url: string) => reads.filter((r) => r.url === url).map((r) => r.token);

function installPlatform(): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const { pathname } = new URL(input, 'http://localhost');
      if (pathname === REFRESH_URL) {
        refreshes.push(now());
        const answer = answers.length > 1 ? answers.shift() : answers[0];
        if (!answer) throw new Error('This test expects no refresh');
        return answer();
      }
      const auth = (init?.headers as Record<string, string>).Authorization ?? 'none';
      const token = auth.replace('Bearer ', '');
      if (token === 'none') events.push(`without-a-token:${pathname}`);
      if (rejectedTokens.includes(token)) return new Response('{}', { status: 401 });
      if (pathname === AGENT_STATE_URL) {
        events.push('agent-offline');
        return new Response(null, { status: 204 });
      }
      reads.push({ url: pathname, token });
      const body = pathname === AGENT_ME_URL ? { agentId: 'agent-1', state: agentState } : {};
      return new Response(JSON.stringify(body), { status: 200 });
    }),
  );
}

/** The browser's event stream, which cannot tell why it was refused. */
class FakeEventSource {
  static instances: FakeEventSource[] = [];
  readonly token: string | null;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;

  constructor(url: string) {
    this.token = new URL(url, 'http://localhost').searchParams.get('token');
    FakeEventSource.instances.push(this);
  }
  addEventListener(): void {}
  close(): void {
    this.closed = true;
  }
}
const streams = () => FakeEventSource.instances.map((s) => s.token);
const endStream = () => act(() => FakeEventSource.instances.at(-1)?.onerror?.());

function installLocks(): void {
  let chain: Promise<unknown> = Promise.resolve();
  const request = <T,>(_name: string, body: () => Promise<T>): Promise<T> => {
    const run = chain.then(body);
    chain = run.catch(() => undefined);
    return run;
  };
  Object.defineProperty(navigator, 'locks', { value: { request }, configurable: true });
}
function removeLocks(): void {
  Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true });
}

function SignInPage() {
  const { state } = useLocation() as { state: { from?: { pathname: string } } | null };
  return <div data-testid="login-page" data-from={state?.from?.pathname ?? ''} />;
}

let closeTabs: (() => Promise<void>)[];

/** Loads the console's modules and opens a guarded page with its live connections and its reads. */
async function openTab(validForMs: number) {
  vi.resetModules();
  const { useAuthStore } = await import('@/core/auth/auth-store');
  const { customFetch } = await import('@/core/api/client');
  const { queryClient } = await import('@/core/api/query-client');
  const { useSessionRenewalStore } = await import('@/core/api/session-renewal');
  const { useAgentMe } = await import('@/core/api/hooks/use-agents');
  const { AuthGuard } = await import('@/core/auth/auth-guard');
  const { SessionManager } = await import('@/core/session/session-manager');
  const { useSSE } = await import('@/core/hooks/use-sse');
  const { useRealtimeStore } = await import('@/core/stores/realtime-store');
  const { stopPlatformHub } = await import('@/core/realtime/platform-hub');
  const { useRealtimeBootstrap } = await import('@/core/realtime/use-realtime-bootstrap');

  const signIn = (token: string, validFor: number, user = USER) =>
    useAuthStore
      .getState()
      .setAuth(token, Date.now() + validFor, user, TENANT, ['contacts:conversation:handle'], {
        realtimePushSignalR: true,
      });
  signIn('t0', validForMs);
  useAuthStore.subscribe((state, before) => {
    if (!before.user || state.user) return;
    events.push('signed-out');
    queueMicrotask(() => (leftAtOnce = events.at(-1) !== 'signed-out'));
  });

  const useRead = (url: string) =>
    useQuery({ queryKey: [url], queryFn: () => customFetch({ url, method: 'GET' }) });
  function LateRead() {
    const { status: end } = useRead(LATE_READ);
    return <span data-testid="late-read">{end}</span>;
  }
  function Page() {
    useSSE();
    const { refetch } = useRead(FIRST_READ);
    const [hasLateRead, setHasLateRead] = useState(false);
    return (
      <>
        <SessionManager />
        <span data-testid="agent-status">{useAgentMe().data?.state}</span>
        <button data-testid="refetch" onClick={() => void refetch()} />
        <button data-testid="open-late-read" onClick={() => setHasLateRead(true)} />
        {hasLateRead && <LateRead />}
      </>
    );
  }
  /** As in `App`: the realtime bootstrap lives outside the guard. */
  function Console() {
    useRealtimeBootstrap();
    return (
      <Routes>
        <Route path="/login" element={<SignInPage />} />
        <Route
          path="/page"
          element={
            <AuthGuard>
              <Page />
            </AuthGuard>
          }
        />
      </Routes>
    );
  }

  render(
    <I18nextProvider i18n={i18next}>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/page']}>
          <Console />
        </MemoryRouter>
      </QueryClientProvider>
    </I18nextProvider>,
  );
  await advance(0);
  expect(useRealtimeStore.getState().connectionState).toBe('connected');
  expect(streams()).toEqual(['t0']);
  expect(readsOf(FIRST_READ)).toEqual(['t0']);
  expect(readsOf(AGENT_ME_URL)).toEqual(['t0']);

  closeTabs.push(async () => {
    useAuthStore.getState().logout();
    queryClient.clear();
    await stopPlatformHub().catch(() => undefined);
  });

  return {
    signIn: (token: string, user = USER) => act(() => signIn(token, LIFETIME, user)),
    signOut: () => act(() => useAuthStore.getState().logout()),
    impersonate: () =>
      act(() =>
        useAuthStore.getState().startImpersonation(
          {
            accessToken: 'impersonation-token',
            expiresAt: new Date(Date.now() + LIFETIME).toISOString(),
            targetTenantId: 'tenant-target',
            targetTenantName: 'Target',
          },
          't0',
          TENANT,
        ),
      ),
    isImpersonating: () => useAuthStore.getState().impersonation?.active === true,
    /** As after a sleep: the held token is past its expiry and nothing has asked for another. */
    expireToken: () => act(() => useAuthStore.setState({ tokenExpiry: Date.now() - 1 })),
    /** The first read again, as a poll asks for it. */
    refetch: () => fireEvent.click(screen.getByTestId('refetch')),
    openLateRead: () => fireEvent.click(screen.getByTestId('open-late-read')),
    /** Sends a request of its own and forgets how it ends. */
    request: () => void customFetch({ url: '/api/v1/test/other', method: 'GET' }).catch(() => {}),
    user: () => useAuthStore.getState().user?.id ?? null,
    token: () => useAuthStore.getState().accessToken,
    hub: () => useRealtimeStore.getState().connectionState,
    renewal: () => useSessionRenewalStore.getState().phase,
  };
}

const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    // The hub and its transport talk over chains of microtasks.
    for (let i = 0; i < 10; i++) await vi.advanceTimersByTimeAsync(0);
  });

/** Platform ends the hub without allowing a reconnect. */
async function closeHub(): Promise<void> {
  act(() => hubServer.pushRevocation());
  await advance(0);
}

let originalLocation: PropertyDescriptor | undefined;

beforeAll(async () => {
  await i18next.init({
    lng: 'en-US',
    fallbackLng: false,
    defaultNS: 'common',
    resources: { 'en-US': { common: enUS } },
  });
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0);
  sessionStorage.clear();
  hubServer.reset();
  FakeEventSource.instances = [];
  answers = [];
  refreshes = [];
  reads = [];
  rejectedTokens = [];
  events = [];
  leftAtOnce = false;
  agentState = 'Break';
  closeTabs = [];
  startedAt = Date.now();
  installPlatform();
  installLocks();
  vi.stubGlobal('EventSource', FakeEventSource);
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
        return href;
      },
      set href(value: string) {
        events.push(`open:${value}`);
      },
    },
  });
});

afterEach(async () => {
  cleanup();
  for (const close of closeTabs) await close();
  if (originalLocation) Object.defineProperty(window, 'location', originalLocation);
  removeLocks();
  hubServer.reset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('the idle timeout during a renewal', () => {
  it('IdleTimeout_ShouldSignTheUserOut_WhenTheRenewalIsPaused', async () => {
    answers = [status(503)];
    // Signed in with no idle limit of the tenant's own: 30 minutes.
    const tab = await openTab(10 * MINUTE);

    await advance(30 * MINUTE - 1);
    expect({ user: tab.user(), phase: tab.renewal() }).toEqual({ user: USER.id, phase: 'paused' });
    expect(events).toEqual([]);
    await advance(1);

    expect(events).toEqual(['signed-out', 'open:/login']);
    expect({ user: tab.user(), phase: tab.renewal() }).toEqual({ user: null, phase: 'idle' });
    const sent = refreshes.length;
    await advance(30 * MINUTE);
    expect(refreshes).toHaveLength(sent);
  });
});

describe('a session check without a verdict', () => {
  it.each([
    ['429', status(429, '60'), MINUTE],
    ['503', status(503), 5 * SECOND],
    ['nothing, because the network failed', cut, 5 * SECOND],
  ])('HubClose_ShouldStartTheHubAgainOnce_WhenTheCheckIsAnswered %s', async (...row) => {
    const [, first, wait] = row;
    answers = [first, minted('t1')];
    const tab = await openTab(10 * MINUTE);

    await closeHub();
    expect(tab.hub()).toBe('ended');
    await advance(wait - 1);
    expect({ hub: tab.hub(), user: tab.user() }).toEqual({ hub: 'ended', user: USER.id });
    expect(refreshes).toEqual([0]);
    await advance(1);

    expect(tab.hub()).toBe('connected');
    expect(hubServer.bearers).toEqual(['t0', 't1']);
    expect(refreshes).toEqual([0, wait]);
    expect(events).toEqual([]);
  });

  it('HubClose_ShouldStartTheHubAgainOnce_WhenTheCheckIsAnsweredAfter25Seconds', async () => {
    answers = [after(25 * SECOND, minted('t1'))];
    const tab = await openTab(10 * MINUTE);

    await closeHub();
    await advance(24 * SECOND);
    expect(tab.hub()).toBe('ended');
    await advance(SECOND);

    expect(tab.hub()).toBe('connected');
    expect(hubServer.bearers).toEqual(['t0', 't1']);
    expect(refreshes).toEqual([0]);
  });

  describe.each([
    ['401', status(401)],
    ['403', status(403)],
  ])('and then a %s', (_code, refusal) => {
    it('Renewal_ShouldRunTheSessionEndedSignOut_WhenTheHeldTokenIsStillValid', async () => {
      agentState = 'Available';
      answers = [status(429, '60'), refusal];
      const tab = await openTab(10 * MINUTE);

      await closeHub();
      await advance(MINUTE - 1);
      expect(events).toEqual([]);
      await advance(1);

      expect(events).toEqual(['agent-offline', 'signed-out', SESSION_ENDED]);
      expect(refreshes).toEqual([0, MINUTE]);
      expect(tab.user()).toBeNull();
      expect(hubServer.bearers).toEqual(['t0']);
    });

    it.each(['Break', 'Available'])(
      'Renewal_ShouldRunTheSessionEndedSignOut_WhenTheHeldTokenExpiredMeanwhileAndTheAgentIs %s',
      async (state) => {
        agentState = state;
        answers = [status(429, '120'), refusal];
        const tab = await openTab(MINUTE + 10 * SECOND);

        await closeHub();
        await advance(2 * MINUTE);
        await advance(2 * SECOND);

        expect(events).toEqual(['signed-out', SESSION_ENDED]);
        expect(tab.user()).toBeNull();
        expect(leftAtOnce).toBe(true);
        expect(refreshes).toEqual([0, 2 * MINUTE]);
      },
    );
  });

  it('Renewal_ShouldRunTheSessionEndedSignOut_WhenTheCheckItselfIsRefusedAfter25Seconds', async () => {
    answers = [after(25 * SECOND, status(401))];
    await openTab(10 * MINUTE);

    await closeHub();
    await advance(25 * SECOND);

    expect(events).toEqual(['signed-out', SESSION_ENDED]);
    expect(refreshes).toEqual([0]);
  });

  it('Renewal_ShouldRunTheSessionEndedSignOut_WhenItWasAlreadyWaitingAsTheHubClosed', async () => {
    // The refresh ahead of the expiry has no verdict; the hub is closed during its wait.
    answers = [status(429, '30'), status(401)];
    const tab = await openTab(MINUTE);
    await advance(0);
    expect(tab.renewal()).toBe('waiting');
    await advance(10 * SECOND);

    await closeHub();
    expect(refreshes).toEqual([0]);
    await advance(20 * SECOND);

    expect(events).toEqual(['signed-out', SESSION_ENDED]);
    expect(refreshes).toEqual([0, 30 * SECOND]);
  });

  it('SignOut_ShouldEndTheWaitQuietly_WhenTheUserSignsOutDuringIt', async () => {
    answers = [status(429, '60'), status(401)];
    const tab = await openTab(10 * MINUTE);
    await closeHub();
    await advance(10 * SECOND);

    tab.signOut();
    await advance(5 * MINUTE);

    expect(events).toEqual(['signed-out']);
    expect(refreshes).toEqual([0]);
  });

  it('Renewal_ShouldLeaveTheRedirectToTheGuard_WhenTheCheckGotItsAnswerInAnEarlierRenewal', async () => {
    answers = [status(429, '60'), minted('t1'), status(503), status(401)];
    const tab = await openTab(10 * MINUTE);
    await closeHub();
    await advance(MINUTE);
    expect(tab.hub()).toBe('connected');

    // Another renewal, of which no session check is part.
    tab.expireToken();
    tab.request();
    await advance(5 * SECOND);

    expect(refreshes).toHaveLength(4);
    expect(events).toEqual(['signed-out']);
    expect(screen.getByTestId('login-page')).toHaveAttribute('data-from', '/page');
  });

  it('Renewal_ShouldLeaveTheRedirectToTheGuard_WhenTheCheckBelongedToThePreviousUser', async () => {
    answers = [status(429, '60'), status(503), status(401)];
    const tab = await openTab(10 * MINUTE);
    await closeHub();
    tab.signIn('b0', OTHER_USER);
    await advance(0);
    expect(hubServer.bearers).toEqual(['t0', 'b0']);

    tab.expireToken();
    tab.request();
    await advance(5 * SECOND);

    expect(refreshes).toEqual([0, 0, 5 * SECOND]);
    expect(events).toEqual(['signed-out']);
    expect(screen.getByTestId('login-page')).toBeInTheDocument();
  });

  it.each([
    ['429', status(429, '60')],
    ['nothing, because the network failed', cut],
    ['nothing at all', silence],
  ])('Impersonation_ShouldStartNoRenewal_WhenItsCheckIsAnswered %s', async (_name, answer) => {
    answers = [answer];
    const tab = await openTab(10 * MINUTE);
    tab.impersonate();
    await advance(0);
    expect(tab.hub()).toBe('connected');

    await closeHub();
    await advance(5 * MINUTE);

    expect(refreshes).toEqual([0]);
    expect(tab.renewal()).toBe('idle');
    expect(tab.hub()).toBe('ended');
    expect(tab.isImpersonating()).toBe(true);
    expect(tab.token()).toBe('impersonation-token');
    expect(events).toEqual([]);
  });
});

describe.each([
  ['with Web Locks', installLocks],
  ['without Web Locks', removeLocks],
])('a refresh ahead of the expiry while a session check is out, %s', (_name, prepare) => {
  it('ProactiveRefresh_ShouldSendNothing_WhenTheCheckBroughtAToken', async () => {
    prepare();
    answers = [after(3 * SECOND, minted('t1')), minted('t2')];
    const tab = await openTab(MINUTE + 5 * SECOND);
    await advance(4 * SECOND);

    // The check is out from 4 s to 7 s; the refresh ahead of the expiry falls due at 5 s.
    await closeHub();
    await advance(MINUTE);

    expect(refreshes).toEqual([4 * SECOND]);
    expect(tab.token()).toBe('t1');
    expect(tab.hub()).toBe('connected');
  });
});

describe('the recovery when the token is renewed', () => {
  it('LiveConnections_ShouldOpenAgainWithTheNewToken_WhenTheyEndedWhileTheTokenWasExpired', async () => {
    answers = [status(429, '120'), minted('t1')];
    const tab = await openTab(MINUTE);
    await advance(MINUTE + SECOND);

    // Platform ends both at the token's expiry, and leaves the hub free to reconnect.
    endStream();
    act(() => hubServer.pushExpiryClose());
    await advance(50 * SECOND);
    expect(tab.hub()).toBe('disconnected');
    expect(streams()).toEqual(['t0']);
    expect(refreshes).toEqual([0]);
    await advance(9 * SECOND);

    expect(refreshes).toEqual([0, 2 * MINUTE]);
    expect(streams()).toEqual(['t0', 't1']);
    expect(tab.hub()).toBe('connected');
    expect(hubServer.bearers).toEqual(['t0', 't1']);
  });

  it('Reads_ShouldBeRequestedOnceMore_WhenTheHeldTokenHadExpired', async () => {
    agentState = 'Available';
    answers = [status(429, '120'), minted('t1')];
    const tab = await openTab(MINUTE);
    expect(screen.getByTestId('agent-status')).toHaveTextContent('Available');
    await advance(MINUTE + SECOND);
    // One read fails because the session waits; Platform sets the agent offline meanwhile.
    tab.openLateRead();
    await advance(5 * SECOND);
    expect(screen.getByTestId('late-read')).toHaveTextContent('error');
    expect(readsOf(LATE_READ)).toEqual([]);
    agentState = 'Offline';

    await advance(MINUTE);

    expect(readsOf(FIRST_READ)).toEqual(['t0', 't1']);
    expect(readsOf(LATE_READ)).toEqual(['t1']);
    expect(readsOf(AGENT_ME_URL)).toEqual(['t0', 't1']);
    expect(screen.getByTestId('late-read')).toHaveTextContent('success');
    expect(screen.getByTestId('agent-status')).toHaveTextContent('Offline');
  });

  it('Reads_ShouldBeRequestedOnceMore_WhenPlatformHadRejectedTheHeldToken', async () => {
    answers = [status(429, '60'), minted('t1')];
    const tab = await openTab(10 * MINUTE);
    rejectedTokens = ['t0'];
    tab.request();
    await advance(MINUTE);

    expect(readsOf(FIRST_READ)).toEqual(['t0', 't1']);
    expect(readsOf(AGENT_ME_URL)).toEqual(['t0', 't1']);
  });

  it('Reads_ShouldEachBeSentOnce_WhenTheyWereWaitingForTheTokenAsItCame', async () => {
    answers = [status(503), minted('t1')];
    const tab = await openTab(10 * MINUTE);
    tab.expireToken();
    tab.refetch();
    tab.openLateRead();
    await advance(SECOND);
    expect(readsOf(FIRST_READ)).toEqual(['t0']);
    expect(readsOf(LATE_READ)).toEqual([]);
    await advance(5 * SECOND);

    expect(refreshes).toEqual([0, 5 * SECOND]);
    expect(readsOf(LATE_READ)).toEqual(['t1']);
    expect(readsOf(FIRST_READ)).toEqual(['t0', 't1']);
  });

  it('Reads_ShouldNotBeRequestedAgain_WhenTheTokenWasUsableAllAlong', async () => {
    answers = [status(429, '30'), minted('t1')];
    const tab = await openTab(MINUTE);
    await advance(0);
    expect(tab.renewal()).toBe('waiting');
    await advance(MINUTE);

    expect(tab.token()).toBe('t1');
    expect(readsOf(FIRST_READ)).toEqual(['t0']);
    expect(readsOf(AGENT_ME_URL)).toEqual(['t0']);
  });

  it('Reads_ShouldNotBeRequestedAgain_WhenTheFirstRefreshIsAnsweredWithAToken', async () => {
    answers = [minted('t1')];
    const tab = await openTab(10 * MINUTE);
    tab.expireToken();
    tab.request();
    await advance(MINUTE);

    expect(tab.token()).toBe('t1');
    expect(readsOf(FIRST_READ)).toEqual(['t0']);
    expect(readsOf(AGENT_ME_URL)).toEqual(['t0']);
  });
});
