import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A refresh that says nothing about the session leaves the user signed in, whatever asked for it:
 * a request whose token has expired, a request Platform answered 401, or a page load (spec
 * `session-renewal-without-a-verdict`). The second half pins what must not change: while Platform
 * answers the refresh 200 or 401 in time, the requests, their order and the sign-out stay as they are.
 *
 * The client, the auth store, the restore and the guard are the real ones, loaded afresh for each
 * test because they keep state in module variables. Only `fetch`, `navigator.locks` (jsdom has none)
 * and the clock are replaced.
 */

const REFRESH_URL = '/api/v1/auth/refresh';
const RESOURCE_URL = '/api/v1/test';
const USER = { id: 'u1', email: 'ana@demo.test', displayName: 'Ana', role: 'Agent' };
const TENANT = 'tenant-1';
const TOKEN_LIFETIME_MS = 15 * 60_000;

/** `anonymous-auth-throttled.v1.json`: a captured 429 of Platform's request limiter. */
const THROTTLED = (
  JSON.parse(
    readFileSync(
      resolve(process.cwd(), 'tests/fixtures/contracts/anonymous-auth-throttled.v1.json'),
      'utf-8',
    ),
  ) as { throttled: { status: number; headers: Record<string, string>; body: unknown } }
).throttled;

/** What `fetch` does with a request: resolve with a response, or reject. */
type Answer = () => Promise<Response>;

/** The refresh answers that are not a verdict on the session. */
const NO_VERDICT: readonly (readonly [string, Answer])[] = [
  [
    '429 with Retry-After',
    async () =>
      new Response(JSON.stringify(THROTTLED.body), {
        status: THROTTLED.status,
        headers: {
          'Content-Type': THROTTLED.headers['Content-Type'] ?? '',
          'Retry-After': THROTTLED.headers['Retry-After'] ?? '',
        },
      }),
  ],
  ['503', async () => new Response(null, { status: 503 })],
  ['nothing, because the network failed', () => Promise.reject(new TypeError('Failed to fetch'))],
];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

/** The time an answer takes, on the fake clock that every test of this file installs. */
function latency(ms: number): Promise<void> {
  // eslint-disable-next-line no-restricted-syntax -- no real time passes: vi.useFakeTimers() runs in beforeEach and the tests move the clock
  return new Promise((done) => setTimeout(done, ms));
}

/** Platform's refresh answer, `delayMs` after the request, for the user of these tests. */
function minted(accessToken: string, delayMs: number): Answer {
  return async () => {
    await latency(delayMs);
    return json({
      accessToken,
      expiresAt: new Date(Date.now() + TOKEN_LIFETIME_MS).toISOString(),
      user: USER,
      tenantId: TENANT,
    });
  };
}

function refused(delayMs: number): Answer {
  return async () => {
    await latency(delayMs);
    return new Response(null, { status: 401 });
  };
}

/** Every request in the order it was sent, with the token it carried. */
let sent: string[];
let assignedHref: string | null;
let originalLocation: PropertyDescriptor | undefined;

/** A Platform that takes `refreshes` in order, the last one repeated, and rejects `rejected` tokens. */
function installPlatform(refreshes: readonly Answer[], rejected: readonly string[] = []): void {
  let next = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init?: RequestInit) => {
      const { pathname } = new URL(input, 'http://localhost');
      if (pathname === REFRESH_URL) {
        sent.push('refresh');
        const answer = refreshes[Math.min(next, refreshes.length - 1)];
        next += 1;
        if (!answer) throw new Error('This test expects no refresh');
        return answer();
      }
      const auth = (init?.headers as Record<string, string> | undefined)?.Authorization ?? 'none';
      sent.push(`${pathname} ${auth}`);
      return Promise.resolve(
        rejected.includes(auth.replace('Bearer ', '')) ? json({}, 401) : json({ ok: true }),
      );
    }),
  );
}

/** The exclusivity of the browser's Web Locks. */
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

/** Loads the console's modules as a page load does, and signs the user in with the given token. */
async function openConsole(token: string | null, validForMs = 0) {
  vi.resetModules();
  const { useAuthStore } = await import('@/core/auth/auth-store');
  const { customFetch } = await import('@/core/api/client');
  const { AuthGuard } = await import('@/core/auth/auth-guard');
  useAuthStore.setState({
    user: USER,
    tenantId: TENANT,
    permissions: [],
    features: {},
    accessToken: token,
    tokenExpiry: token === null ? null : Date.now() + validForMs,
  });

  return {
    signedInUser: () => useAuthStore.getState().user?.id ?? null,
    accessToken: () => useAuthStore.getState().accessToken,
    /** Lets the held token reach its expiry, as an idle console does. */
    expireToken: () => useAuthStore.setState({ tokenExpiry: Date.now() - 1 }),
    /** Sends a request and keeps how it ended, so a rejection is never left unhandled. */
    request: () => {
      const outcome = { settled: 'pending' as unknown };
      customFetch({ url: RESOURCE_URL, method: 'GET' }).then(
        (value) => (outcome.settled = value),
        (error: unknown) => (outcome.settled = error),
      );
      return outcome;
    },
    /** Opens a guarded page, as a reload does: a user in the store and no token. */
    loadGuardedPage: () =>
      render(
        <MemoryRouter initialEntries={['/admin']}>
          <Routes>
            <Route
              path="/admin"
              element={
                <AuthGuard>
                  <div>guarded page</div>
                </AuthGuard>
              }
            />
            <Route path="/login" element={<div>login page</div>} />
          </Routes>
        </MemoryRouter>,
      ),
  };
}

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

/** Whether the sign-in page was opened, by a page load or by the router. */
const loginOpened = () => assignedHref !== null || screen.queryByText('login page') !== null;

/** Past the 10 s a request may wait, and past the first wait of a console that tries again. */
const LONG_ENOUGH_MS = 11_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0);
  sessionStorage.clear();
  sent = [];
  installLocks();

  assignedHref = null;
  originalLocation = Object.getOwnPropertyDescriptor(window, 'location');
  const { origin, href } = window.location;
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      origin,
      pathname: '/admin',
      search: '',
      hash: '',
      get href() {
        return assignedHref ?? href;
      },
      set href(value: string) {
        assignedHref = value;
      },
    },
  });
});

afterEach(() => {
  cleanup();
  if (originalLocation) Object.defineProperty(window, 'location', originalLocation);
  Object.defineProperty(globalThis.navigator, 'locks', { value: undefined, configurable: true });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe.each(NO_VERDICT)('a refresh answered %s', (_case, answer) => {
  it('Session_ShouldStaySignedIn_WhenARequestNeedsANewToken', async () => {
    installPlatform([answer]);
    const page = await openConsole('expired-token', -1);

    page.request();
    await advance(LONG_ENOUGH_MS);

    expect(sent).toContain('refresh');
    expect({ user: page.signedInUser(), loginOpened: loginOpened() }).toEqual({
      user: USER.id,
      loginOpened: false,
    });
  });

  it('Session_ShouldStaySignedIn_WhenPlatformAnsweredARequest401', async () => {
    installPlatform([answer], ['held-token']);
    const page = await openConsole('held-token', TOKEN_LIFETIME_MS);

    page.request();
    await advance(LONG_ENOUGH_MS);

    expect(sent.slice(0, 2)).toEqual([`${RESOURCE_URL} Bearer held-token`, 'refresh']);
    expect({ user: page.signedInUser(), loginOpened: loginOpened() }).toEqual({
      user: USER.id,
      loginOpened: false,
    });
  });

  it('Session_ShouldStaySignedIn_WhenAPageLoads', async () => {
    installPlatform([answer]);
    const page = await openConsole(null);

    page.loadGuardedPage();
    await advance(LONG_ENOUGH_MS);

    expect(sent).toContain('refresh');
    expect({ user: page.signedInUser(), loginOpened: loginOpened() }).toEqual({
      user: USER.id,
      loginOpened: false,
    });
  });
});

describe('a Platform that answers every refresh 200 or 401 in time', () => {
  it('Console_ShouldSendTheSameRequestsInTheSameOrder_WhenUsedAcrossTokenPeriods', async () => {
    installPlatform(
      [minted('t1', 9_000), minted('t2', 3_000), minted('t3', 3_000), refused(2_000)],
      ['t2'],
    );
    const page = await openConsole('t0', TOKEN_LIFETIME_MS);

    // The held token, an expired one, and an expired one whose successor Platform rejects.
    const first = page.request();
    await advance(0);
    page.expireToken();
    const second = page.request();
    await advance(9_000);
    page.expireToken();
    const third = page.request();
    await advance(3_000);
    await advance(3_000);

    expect([first.settled, second.settled, third.settled]).toEqual([
      { ok: true },
      { ok: true },
      { ok: true },
    ]);
    expect(sent).toEqual([
      `${RESOURCE_URL} Bearer t0`,
      'refresh',
      `${RESOURCE_URL} Bearer t1`,
      'refresh',
      `${RESOURCE_URL} Bearer t2`,
      'refresh',
      `${RESOURCE_URL} Bearer t3`,
    ]);
    expect({ user: page.signedInUser(), loginOpened: loginOpened() }).toEqual({
      user: USER.id,
      loginOpened: false,
    });

    // The session ends: one refresh, the request is not sent, and nothing follows it.
    sent.length = 0;
    page.expireToken();
    const last = page.request();
    await advance(2_000);
    await advance(TOKEN_LIFETIME_MS);

    expect(last.settled).toEqual(new Error('Session expired'));
    expect(sent).toEqual(['refresh']);
    expect({
      user: page.signedInUser(),
      token: page.accessToken(),
      openedAt: assignedHref,
    }).toEqual({ user: null, token: null, openedAt: '/login' });
  });

  it('Console_ShouldSignOut_WhenTheRefreshAfterA401IsRefused', async () => {
    installPlatform([refused(2_000)], ['held-token']);
    const page = await openConsole('held-token', TOKEN_LIFETIME_MS);

    const request = page.request();
    await advance(2_000);
    await advance(TOKEN_LIFETIME_MS);

    expect(request.settled).toBeInstanceOf(Error);
    expect(sent).toEqual([`${RESOURCE_URL} Bearer held-token`, 'refresh']);
    expect({
      user: page.signedInUser(),
      token: page.accessToken(),
      openedAt: assignedHref,
    }).toEqual({ user: null, token: null, openedAt: '/login' });
  });

  it('PageLoad_ShouldShowThePageAfterOneRefresh_WhenItIsAnswered200', async () => {
    installPlatform([minted('t1', 2_000)]);
    const page = await openConsole(null);

    page.loadGuardedPage();
    await advance(1_999);
    expect(screen.queryByText('guarded page')).toBeNull();
    await advance(1);

    expect(screen.queryByText('guarded page')).not.toBeNull();
    expect(page.accessToken()).toBe('t1');
    expect(loginOpened()).toBe(false);
    expect(sent).toEqual(['refresh']);
  });

  it('PageLoad_ShouldOpenTheSignInPageAfterOneRefresh_WhenItIsAnswered401', async () => {
    installPlatform([refused(2_000)]);
    const page = await openConsole(null);

    page.loadGuardedPage();
    await advance(1_999);
    expect(loginOpened()).toBe(false);
    await advance(1);
    await advance(TOKEN_LIFETIME_MS);

    // By the router, not by loading the page again.
    expect(screen.queryByText('login page')).not.toBeNull();
    expect(assignedHref).toBeNull();
    expect(page.accessToken()).toBeNull();
    expect(sent).toEqual(['refresh']);
  });
});
