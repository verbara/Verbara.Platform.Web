import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ReactElement, ReactNode } from 'react';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { onlineManager, QueryClientProvider, useQuery } from '@tanstack/react-query';
import i18next from 'i18next';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * What a request does while the console has no usable token (spec
 * `session-renewal-without-a-verdict`, "A request SHALL wait at most 10 seconds for a renewed token"
 * and "An action SHALL NOT be sent after it has failed in front of the user").
 *
 * The client, the auth store, the renewal, the query client and the transfer's hook are the real
 * ones. Each tab is its own module graph. `fetch`, `navigator.locks` (jsdom has none),
 * `navigator.onLine`, the clock and the random source are replaced: no test here spends real time.
 */

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: toastError } }));

const REFRESH_URL = '/api/v1/auth/refresh';
const RESOURCE_URL = '/api/v1/test';
const TRANSFER_URL = '/api/v1/conversations/c1/transfer';
const USER = { id: 'u1', email: 'ana@demo.test', displayName: 'Ana', role: 'Agent' };
const OTHER_USER = { id: 'u2', email: 'bea@demo.test', displayName: 'Bea', role: 'Agent' };
const TENANT = 'tenant-1';
const HELD_TOKEN = 'held-token';
const MINUTE = 60_000;
const EXPIRED = -1;
const VALID = 15 * MINUTE;
/** Before its expiry, but inside the 30 s in which the console refreshes ahead. */
const ABOUT_TO_EXPIRE = 20_000;

const LOCALES = ['en-US', 'es-419', 'pt-BR'] as const;
const COMMON = Object.fromEntries(
  LOCALES.map((lng) => [
    lng,
    JSON.parse(
      readFileSync(resolve(process.cwd(), `public/locales/${lng}/common.json`), 'utf-8'),
    ) as { session: { renewal: { requestWaiting: string; requestOffline: string } } },
  ]),
);
const waitingText = (lng: string) => COMMON[lng]?.session.renewal.requestWaiting;

/** What `fetch` does with a request: resolve with a response, or reject. */
type Answer = (signal: AbortSignal | null | undefined) => Promise<Response>;

const status =
  (code: number, retryAfter?: string): Answer =>
  async () =>
    new Response(null, {
      status: code,
      headers: retryAfter === undefined ? {} : { 'Retry-After': retryAfter },
    });
const ok: Answer = async () => new Response('{"ok":true}', { status: 200 });
const cut: Answer = () => Promise.reject(new TypeError('Failed to fetch'));
const minted =
  (accessToken: string): Answer =>
  async () =>
    new Response(
      JSON.stringify({
        accessToken,
        expiresAt: new Date(Date.now() + VALID).toISOString(),
        user: USER,
        tenantId: TENANT,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
/** An answer that never comes. An aborted request rejects, as the browser's `fetch` does. */
const silence: Answer = (signal) =>
  new Promise((_resolve, reject) => {
    signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  });
/** One that does not even settle when it is aborted. */
const neverSettles: Answer = () => new Promise(() => undefined);
const after =
  (ms: number, answer: Answer): Answer =>
  (signal) =>
    new Promise((done, reject) => {
      signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      // eslint-disable-next-line no-restricted-syntax -- no real time passes: vi.useFakeTimers() runs in beforeEach and the tests move the clock
      setTimeout(() => answer(signal).then(done, reject), ms);
    });

interface Sent {
  readonly at: number;
  readonly path: string;
  readonly token: string;
  readonly signal: AbortSignal | null | undefined;
}

let refreshes: Pick<Sent, 'at' | 'signal'>[];
/** Every other request, in order. */
let sent: Sent[];
let startedAt: number;
const now = () => Date.now() - startedAt;
const sentTokens = () => sent.map(({ at, token }) => `${at} ${token}`);

interface Platform {
  /** The answers to the refreshes, in order, the last one repeated. */
  readonly refresh?: readonly Answer[];
  /** The tokens Platform answers 401. */
  readonly rejected?: readonly string[];
  /** The answer to every other request. */
  readonly answer?: Answer;
}

function installPlatform({ refresh = [], rejected = [], answer = ok }: Platform): void {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init?: RequestInit) => {
      const { pathname } = new URL(input, 'http://localhost');
      if (pathname === REFRESH_URL) {
        const next = refresh[Math.min(refreshes.length, refresh.length - 1)];
        refreshes.push({ at: now(), signal: init?.signal });
        if (!next) throw new Error('This test expects no refresh');
        return next(init?.signal);
      }
      const auth = (init?.headers as Record<string, string>).Authorization ?? 'none';
      const token = auth.replace('Bearer ', '');
      sent.push({ at: now(), path: pathname, token, signal: init?.signal });
      return rejected.includes(token) ? status(401)(init?.signal) : answer(init?.signal);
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

type Variant = 'customFetch' | 'customFetchWithHeaders';
const VARIANTS: readonly Variant[] = ['customFetch', 'customFetchWithHeaders'];

let closeTabs: (() => void)[];

async function openTab(validForMs: number) {
  vi.resetModules();
  const { useAuthStore } = await import('@/core/auth/auth-store');
  const client = await import('@/core/api/client');
  const { queryClient } = await import('@/core/api/query-client');
  const { useTransferConversation } = await import('@/core/api/hooks/use-conversations');
  const signIn = (token = HELD_TOKEN, user = USER, validFor = validForMs) =>
    useAuthStore.getState().setAuth(token, Date.now() + validFor, user, TENANT, [], {});
  signIn();
  // As the app's provider does: from here on, the query library listens to the network.
  queryClient.mount();
  closeTabs.push(() => {
    queryClient.unmount();
    useAuthStore.getState().logout();
  });

  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return {
    ...client,
    signIn,
    impersonate: () =>
      useAuthStore.getState().startImpersonation(
        {
          accessToken: 'impersonation-token',
          expiresAt: new Date(Date.now() + VALID).toISOString(),
          targetTenantId: 'tenant-target',
          targetTenantName: 'Target',
        },
        useAuthStore.getState().accessToken ?? '',
        TENANT,
      ),
    signOut: () => useAuthStore.getState().logout(),
    endImpersonation: () => useAuthStore.getState().endImpersonation(),
    held: () => {
      const { user, accessToken } = useAuthStore.getState();
      return { user: user?.id ?? null, token: accessToken };
    },
    /** Sends a request and keeps how and when it ended, so a rejection is never left unhandled. */
    request: (variant: Variant = 'customFetch', signal?: AbortSignal, method = 'POST') => {
      const end: { at: number | null; ok: boolean; error: unknown } = {
        at: null,
        ok: false,
        error: null,
      };
      client[variant]({ url: RESOURCE_URL, method, ...(signal && { signal }) }).then(
        () => Object.assign(end, { at: now(), ok: true }),
        (error: unknown) => Object.assign(end, { at: now(), error }),
      );
      return end;
    },
    /** The transfer of a conversation, by the hook its dialog uses. */
    transfer: () => {
      const { result } = renderHook(() => useTransferConversation(), { wrapper });
      act(() => result.current.mutate({ id: 'c1', targetQueueId: 'q1' }));
    },
    /** A screen that reads. */
    read: () =>
      renderHook(
        () =>
          useQuery({
            queryKey: ['a-read'],
            queryFn: () => client.customFetch({ url: RESOURCE_URL, method: 'GET' }),
          }),
        { wrapper },
      ).result,
  };
}

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const drawAlways = (draw: number) => vi.spyOn(Math, 'random').mockReturnValue(draw);
/** The top of `Math.random()`, which never answers 1. The waits are rounded to the millisecond. */
const TOP = 1 - Number.EPSILON;

let online: boolean;
function reportNetwork(isBack: boolean): void {
  online = isBack;
  window.dispatchEvent(new Event(isBack ? 'online' : 'offline'));
}

/** The codes of the refusals shown, in order. */
const shownCodes = () =>
  toastError.mock.calls.map(([content]) => {
    cleanup();
    render(<div data-testid="toast">{content as ReactElement}</div>);
    return screen.getByTestId('toast').firstElementChild?.getAttribute('data-error-code');
  });

const PENDING = { at: null, ok: false, error: null };
const waitingSince = (at: number) => ({
  at,
  ok: false,
  error: expect.objectContaining({ name: 'SessionWaitingError', message: waitingText('en-US') }),
});

let assignedHref: string | null;
let originalLocation: PropertyDescriptor | undefined;

beforeAll(async () => {
  await i18next.init({
    lng: 'en-US',
    fallbackLng: false,
    defaultNS: 'common',
    resources: Object.fromEntries(LOCALES.map((lng) => [lng, { common: COMMON[lng] ?? {} }])),
  });
});

beforeEach(async () => {
  await i18next.changeLanguage('en-US');
  vi.useFakeTimers();
  drawAlways(0);
  sessionStorage.clear();
  toastError.mockClear();
  refreshes = [];
  sent = [];
  closeTabs = [];
  startedAt = Date.now();
  online = true;
  vi.spyOn(window.navigator, 'onLine', 'get').mockImplementation(() => online);
  installLocks();

  assignedHref = null;
  originalLocation = Object.getOwnPropertyDescriptor(window, 'location');
  const { origin, href } = window.location;
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      origin,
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
  closeTabs.forEach((close) => close());
  onlineManager.setOnline(true);
  if (originalLocation) Object.defineProperty(window, 'location', originalLocation);
  removeLocks();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe.each(VARIANTS)('%s, when the console has to renew the token', (variant) => {
  it('Request_ShouldUseTheHeldToken_WhenARenewalIsInProgressBeforeItsExpiry', async () => {
    installPlatform({ refresh: [status(429, '60')] });
    const tab = await openTab(ABOUT_TO_EXPIRE);

    const first = tab.request(variant);
    await advance(0);
    const second = tab.request(variant);
    await advance(0);

    expect([first.ok, second.ok]).toEqual([true, true]);
    expect(sentTokens()).toEqual([`0 ${HELD_TOKEN}`, `0 ${HELD_TOKEN}`]);
    expect(refreshes).toHaveLength(1);
  });

  it('Request_ShouldUseTheHeldTokenAfter10Seconds_WhenTheRefreshItAskedForIsUnanswered', async () => {
    installPlatform({ refresh: [silence] });
    const tab = await openTab(ABOUT_TO_EXPIRE);

    const request = tab.request(variant);
    await advance(9_999);
    expect(sent).toEqual([]);
    await advance(1);

    expect(request).toEqual({ at: 10_000, ok: true, error: null });
    expect(sentTokens()).toEqual([`10000 ${HELD_TOKEN}`]);
  });

  it('Request_ShouldBeSentOnceWithTheNewToken_WhenTheNextRefreshIsDueIn6Seconds', async () => {
    drawAlways(TOP);
    installPlatform({ refresh: [status(429, '1'), minted('t1')] });
    const tab = await openTab(EXPIRED);

    const request = tab.request(variant);
    await advance(5_999);
    expect(request).toEqual(PENDING);
    await advance(1);

    expect(request).toEqual({ at: 6_000, ok: true, error: null });
    await advance(MINUTE);
    expect(sentTokens()).toEqual(['6000 t1']);
  });

  it('Request_ShouldFailAtOnceAndNeverBeSent_WhenTheNextRefreshIsDueIn60Seconds', async () => {
    installPlatform({ refresh: [status(429, '60'), minted('t1')] });
    const tab = await openTab(EXPIRED);

    const first = tab.request(variant);
    await advance(0);
    expect(first).toEqual(waitingSince(0));
    await advance(1_000);
    const second = tab.request(variant);
    await advance(0);
    expect(second).toEqual(waitingSince(1_000));

    await advance(2 * MINUTE);
    expect(tab.held()).toEqual({ user: USER.id, token: 't1' });
    expect(sent).toEqual([]);
  });

  it('Request_ShouldFailAsSoonAsTheNextRefreshIsTooLate_WhenItWasWaiting', async () => {
    installPlatform({ refresh: [status(503), status(429, '60')] });
    const tab = await openTab(EXPIRED);

    const request = tab.request(variant);
    await advance(4_999);
    expect(request).toEqual(PENDING);
    await advance(1);

    expect(request).toEqual(waitingSince(5_000));
    expect(refreshes.map(({ at }) => at)).toEqual([0, 5_000]);
  });

  it('Request_ShouldFailAt10Seconds_WhenTheFirstRefreshIsAnsweredAfter25', async () => {
    installPlatform({ refresh: [after(25_000, minted('t1'))] });
    const tab = await openTab(EXPIRED);

    const request = tab.request(variant);
    await advance(9_900);
    expect(request).toEqual(PENDING);
    await advance(100);
    expect(request).toEqual(waitingSince(10_000));

    await advance(15_000);
    expect(refreshes.map(({ at, signal }) => [at, signal?.aborted])).toEqual([[0, false]]);
    expect(tab.held()).toEqual({ user: USER.id, token: 't1' });
    await advance(10 * MINUTE);
    expect(sent).toEqual([]);
  });

  it('Request_ShouldFailAt10Seconds_WhenTheRefreshIsSentAt6AndAnswered8Later', async () => {
    drawAlways(TOP);
    installPlatform({ refresh: [status(429, '1'), after(8_000, minted('t1'))] });
    const tab = await openTab(EXPIRED);
    void tab.renewAccessToken();
    await advance(0);

    const request = tab.request(variant);
    await advance(9_900);
    expect(request).toEqual(PENDING);
    await advance(100);
    expect(request).toEqual(waitingSince(10_000));

    await advance(4_000);
    expect(refreshes.map(({ at, signal }) => [at, signal?.aborted])).toEqual([
      [0, false],
      [6_000, false],
    ]);
    expect(tab.held()).toEqual({ user: USER.id, token: 't1' });
    await advance(10 * MINUTE);
    expect(sent).toEqual([]);
  });

  it('Request_ShouldFailAt10Seconds_WhenAnotherTabHoldsTheLock', async () => {
    installPlatform({ refresh: [silence, minted('t1')] });
    const other = await openTab(EXPIRED);
    const tab = await openTab(EXPIRED);
    void other.renewAccessToken();
    await advance(3_000);

    const request = tab.request(variant);
    await advance(9_900);
    expect(request).toEqual(PENDING);
    await advance(100);
    expect(request).toEqual(waitingSince(13_000));
    expect(refreshes).toHaveLength(1);

    // The other tab gives its refresh up after 150 s, and this tab's goes out.
    await advance(137_000);
    expect(tab.held()).toEqual({ user: USER.id, token: 't1' });
    expect(sent).toEqual([]);
  });

  it('Request_ShouldKeepItsOwn10Seconds_WhenItSharesARefreshAskedForEarlier', async () => {
    installPlatform({ refresh: [after(12_000, minted('t1'))] });
    const tab = await openTab(EXPIRED);
    void tab.renewAccessToken();
    await advance(4_000);

    const request = tab.request(variant);
    await advance(7_999);
    expect(request).toEqual(PENDING);
    await advance(1);

    expect(request).toEqual({ at: 12_000, ok: true, error: null });
    expect(sentTokens()).toEqual(['12000 t1']);
    expect(refreshes).toHaveLength(1);
  });

  it('Request_ShouldNotBeSent_WhenTheMachineSleptPastItsDeadline', async () => {
    installPlatform({ refresh: [after(5_000, minted('t1'))] });
    const tab = await openTab(EXPIRED);

    const request = tab.request(variant);
    await advance(1_000);
    vi.setSystemTime(Date.now() + 60 * MINUTE);
    await advance(4_000);

    expect(tab.held()).toEqual({ user: USER.id, token: 't1' });
    expect(request).toEqual(waitingSince(60 * MINUTE + 5_000));
    await advance(MINUTE);
    expect(sent).toEqual([]);
  });

  it.each([
    ['the first refresh', silence],
    ['the next refresh of a renewal', status(429, '1')],
  ])('Request_ShouldStopWaiting_WhenItIsAbortedDuring_%s', async (_case, first) => {
    drawAlways(TOP);
    installPlatform({ refresh: [first, after(500, minted('t1'))] });
    const tab = await openTab(EXPIRED);
    const controller = new AbortController();

    const request = tab.request(variant, controller.signal);
    await advance(3_000);
    expect(request).toEqual(PENDING);
    controller.abort();
    await advance(0);

    expect(request).toEqual({
      at: 3_000,
      ok: false,
      error: expect.objectContaining({ name: 'AbortError' }),
    });
    await advance(MINUTE);
    expect(refreshes[0]?.signal?.aborted).toBe(false);
    expect(sent).toEqual([]);
  });

  it('Request_ShouldNotBeSentForAnotherUser_WhenTheyChangeDuringTheWait', async () => {
    drawAlways(TOP);
    installPlatform({ refresh: [status(429, '1'), minted('t1')] });
    const tab = await openTab(EXPIRED);

    const request = tab.request(variant);
    await advance(1_000);
    tab.signIn('token-of-bea', OTHER_USER, VALID);
    await advance(0);

    expect(request).toMatchObject({ at: 1_000, ok: false, error: expect.any(Error) });
    await advance(MINUTE);
    expect(sent).toEqual([]);
  });

  it('Request_ShouldBeSentWithTheirNewToken_WhenTheSameUserSignsInAgainDuringTheWait', async () => {
    installPlatform({ refresh: [status(503)] });
    const tab = await openTab(EXPIRED);

    const request = tab.request(variant);
    await advance(1_000);
    tab.signIn('token-again', USER, VALID);
    await advance(0);

    expect(request).toEqual({ at: 1_000, ok: true, error: null });
    expect(sentTokens()).toEqual(['1000 token-again']);
  });

  it('Request_ShouldFailWithoutNavigating_WhenTheRenewalItWaitsForIsRefused', async () => {
    installPlatform({ refresh: [status(503), status(401)] });
    const tab = await openTab(EXPIRED);

    const request = tab.request(variant);
    await advance(5_000);

    expect(request).toEqual({ at: 5_000, ok: false, error: new Error('Session expired') });
    expect(tab.held()).toEqual({ user: null, token: null });
    expect(assignedHref).toBeNull();
    expect(sent).toEqual([]);
  });

  describe('after Platform answered the request 401', () => {
    it('Request_ShouldFailAt10Seconds_WhenTheForcedRefreshIsAnsweredAfter25', async () => {
      installPlatform({ refresh: [after(25_000, minted('t1'))], rejected: [HELD_TOKEN] });
      const tab = await openTab(VALID);

      const request = tab.request(variant);
      await advance(9_900);
      expect(request).toEqual(PENDING);
      await advance(100);
      expect(request).toEqual(waitingSince(10_000));

      await advance(15_000);
      expect(tab.held()).toEqual({ user: USER.id, token: 't1' });
      await advance(MINUTE);
      expect(sentTokens()).toEqual([`0 ${HELD_TOKEN}`]);
    });

    it('Request_ShouldHaveOneDeadline_WhenItWaitedBeforeItWasSentToo', async () => {
      installPlatform({ refresh: [after(4_000, minted('t1')), silence], rejected: ['t1'] });
      const tab = await openTab(EXPIRED);

      const request = tab.request(variant);
      await advance(9_900);
      expect(sentTokens()).toEqual(['4000 t1']);
      expect(request).toEqual(PENDING);
      await advance(100);

      expect(request).toEqual(waitingSince(10_000));
      expect(refreshes.map(({ at }) => at)).toEqual([0, 4_000]);
    });

    it('Request_ShouldBeSentAgainOnce_WhenTheTokenIsRenewedWithin10Seconds', async () => {
      drawAlways(TOP);
      installPlatform({ refresh: [status(429, '1'), minted('t1')], rejected: [HELD_TOKEN] });
      const tab = await openTab(VALID);

      const request = tab.request(variant);
      await advance(6_000);

      expect(request).toEqual({ at: 6_000, ok: true, error: null });
      expect(sentTokens()).toEqual([`0 ${HELD_TOKEN}`, '6000 t1']);
    });

    it('NextRequest_ShouldNotCarryTheRejectedToken_WhenTheForcedRefreshIsAnswered429', async () => {
      installPlatform({ refresh: [status(429, '60'), minted('t1')], rejected: [HELD_TOKEN] });
      const tab = await openTab(VALID);

      const first = tab.request(variant);
      await advance(0);
      const second = tab.request(variant);
      await advance(0);

      expect([first, second]).toEqual([waitingSince(0), waitingSince(0)]);
      expect(sentTokens()).toEqual([`0 ${HELD_TOKEN}`]);
      expect(refreshes).toHaveLength(1);
      expect(tab.held()).toEqual({ user: USER.id, token: HELD_TOKEN });

      await advance(MINUTE);
      const third = tab.request(variant);
      await advance(0);
      expect(third.ok).toBe(true);
      expect(sentTokens()).toEqual([`0 ${HELD_TOKEN}`, '60000 t1']);
    });

    it('NextRequest_ShouldNotCarryTheRejectedToken_WhenAnImpersonationCameBetween', async () => {
      installPlatform({ refresh: [status(429, '60')], rejected: [HELD_TOKEN] });
      const tab = await openTab(VALID);

      tab.request(variant);
      await advance(0);
      tab.impersonate();
      tab.endImpersonation();
      const next = tab.request(variant);
      await advance(0);

      expect(next.error).toMatchObject({ name: 'SessionWaitingError' });
      expect(sentTokens()).toEqual([`0 ${HELD_TOKEN}`]);
    });

    it('Request_ShouldNotBeSentAgain_WhenAnotherUserSignedInMeanwhile', async () => {
      // Without Web Locks a forced refresh always reaches the network.
      removeLocks();
      installPlatform({ refresh: [silence], answer: after(1_000, status(401)) });
      const tab = await openTab(VALID);

      const request = tab.request(variant);
      await advance(500);
      tab.signIn('token-of-bea', OTHER_USER, VALID);
      await advance(500);

      expect(request).toEqual({ at: 1_000, ok: false, error: new Error('Session expired') });
      await advance(MINUTE);
      expect(sentTokens()).toEqual([`0 ${HELD_TOKEN}`]);
      expect(refreshes).toEqual([]);
      expect(tab.held()).toEqual({ user: OTHER_USER.id, token: 'token-of-bea' });
    });

    it('Request_ShouldReportThe401_WhenNobodyIsSignedInAndTheRefreshHasNoVerdict', async () => {
      installPlatform({ refresh: [status(503)], answer: status(401) });
      const tab = await openTab(VALID);
      tab.signOut();

      const request = tab.request(variant);
      await advance(0);

      expect(request.error).toMatchObject({ name: 'UnauthorizedError' });
      expect(assignedHref).toBeNull();
    });

    it('NextRequest_ShouldWaitForTheNewToken_WhenTheForcedRefreshIsStillOut', async () => {
      installPlatform({ refresh: [after(2_000, minted('t1'))], rejected: [HELD_TOKEN] });
      const tab = await openTab(VALID);

      const first = tab.request(variant);
      await advance(1_000);
      const second = tab.request(variant);
      await advance(1_000);

      expect([first.ok, second.ok]).toEqual([true, true]);
      expect(sentTokens()).toEqual([`0 ${HELD_TOKEN}`, '2000 t1', '2000 t1']);
      expect(refreshes).toHaveLength(1);
    });
  });
});

describe('the text of a request that was not sent', () => {
  it.each(LOCALES)('Error_ShouldCarryTheLocalizedText_In_%s', async (lng) => {
    await i18next.changeLanguage(lng);
    installPlatform({ refresh: [status(429, '60')] });
    const tab = await openTab(EXPIRED);

    const request = tab.request();
    await advance(0);

    expect(waitingText(lng)).toBeTruthy();
    expect((request.error as Error).message).toBe(waitingText(lng));
  });
});

describe('a transfer', () => {
  it('Transfer_ShouldFailOnceAndNeverBeSent_WhenTheSessionIsWaiting', async () => {
    installPlatform({ refresh: [status(429, '60'), minted('t1')] });
    const tab = await openTab(EXPIRED);

    tab.transfer();
    await advance(0);
    expect(toastError).toHaveBeenCalledTimes(1);

    await advance(2 * MINUTE);
    expect(tab.held().token).toBe('t1');
    expect(sent).toEqual([]);
    expect(shownCodes()).toEqual(['conversation-failed']);
  });

  describe.each([
    ['a valid token', VALID, [TRANSFER_URL]],
    ['an expired token', EXPIRED, []],
  ] as const)('pressed offline with %s', (_case, validFor, tried) => {
    it('Transfer_ShouldFailWithin10SecondsAndNotBeSentLater_WhenTheRequestFailsAtOnce', async () => {
      installPlatform({ refresh: [cut], answer: cut });
      const tab = await openTab(validFor);
      reportNetwork(false);

      tab.transfer();
      await advance(10_000);
      expect(toastError).toHaveBeenCalledTimes(1);

      installPlatform({ refresh: [minted('t1')] });
      await advance(50_000);
      reportNetwork(true);
      await advance(10 * MINUTE);
      expect(sent.map(({ path }) => path)).toEqual(tried);
      expect(shownCodes()).toEqual(['conversation-failed']);
    });

    it.each([
      ['stays pending', silence],
      ['never settles, not even when it is aborted', neverSettles],
    ])(
      'Transfer_ShouldFailWithin10SecondsAndNotBeSentLater_WhenTheRequest_%s',
      async (_how, answer) => {
        installPlatform({ refresh: [answer], answer });
        const tab = await openTab(validFor);
        reportNetwork(false);

        tab.transfer();
        await advance(9_999);
        expect(toastError).not.toHaveBeenCalled();
        await advance(1);
        expect(toastError).toHaveBeenCalledTimes(1);
        // The browser drops an aborted request, so it cannot go out when the network returns.
        expect(sent.map(({ path, signal }) => [path, signal?.aborted])).toEqual(
          tried.map((path) => [path, true]),
        );

        await advance(50_000);
        reportNetwork(true);
        await advance(10 * MINUTE);
        expect(sent.map(({ path }) => path)).toEqual(tried);
      },
    );
  });

  it('Transfer_ShouldFailAtOnce_WhenItIsPressedOfflineAndTheRequestFails', async () => {
    installPlatform({ answer: cut });
    const tab = await openTab(VALID);
    reportNetwork(false);

    tab.transfer();
    await advance(0);

    expect(shownCodes()).toEqual(['conversation-failed']);
  });
});

describe('a request issued while the browser is offline', () => {
  it.each(LOCALES)('Action_ShouldFailWithTheLocalizedText_In_%s', async (lng) => {
    await i18next.changeLanguage(lng);
    installPlatform({ answer: cut });
    const tab = await openTab(VALID);
    reportNetwork(false);

    const requests = VARIANTS.map((variant) => tab.request(variant));
    await advance(0);

    const { requestOffline } = COMMON[lng]!.session.renewal;
    for (const request of requests) {
      expect(request).toMatchObject({ at: 0, error: { message: requestOffline } });
      expect((request.error as Error).cause).toBeInstanceOf(TypeError);
    }
  });

  it('Action_ShouldKeepPlatformsRefusal_WhenItIsAnsweredAfterAll', async () => {
    installPlatform({ answer: status(409) });
    const tab = await openTab(VALID);
    reportNetwork(false);

    const request = tab.request();
    await advance(0);

    expect(request.error).toMatchObject({ name: 'ApiError', status: 409 });
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    'Action_ShouldFailAt10SecondsAndBeAborted_WhenItIsA_%s',
    async (method) => {
      installPlatform({ answer: silence });
      const tab = await openTab(VALID);
      reportNetwork(false);

      const request = tab.request('customFetch', undefined, method);
      await advance(9_999);
      expect(request).toEqual(PENDING);
      await advance(1);

      expect(request).toMatchObject({ at: 10_000, ok: false });
      expect(sent[0]?.signal?.aborted).toBe(true);
    },
  );

  it('Action_ShouldFailWithin10SecondsOfThePress_WhenItIsAnswered401OnTheWay', async () => {
    installPlatform({
      refresh: [after(3_000, minted('t1'))],
      rejected: [HELD_TOKEN],
      answer: silence,
    });
    const tab = await openTab(VALID);
    reportNetwork(false);

    const request = tab.request();
    await advance(9_999);
    expect(sentTokens()).toEqual([`0 ${HELD_TOKEN}`, '3000 t1']);
    expect(request).toEqual(PENDING);
    await advance(1);

    expect(request).toMatchObject({ at: 10_000, ok: false, error: expect.any(TypeError) });
  });

  it('Action_ShouldEndWhenTheNetworkReturns_WhenTheMachineSleptPastItsLimit', async () => {
    installPlatform({ answer: silence });
    const tab = await openTab(VALID);
    reportNetwork(false);

    const request = tab.request();
    await advance(1_000);
    vi.setSystemTime(Date.now() + MINUTE);
    reportNetwork(true);
    await advance(0);

    expect(request.error).toBeInstanceOf(TypeError);
    expect(sent[0]?.signal?.aborted).toBe(true);
  });

  it('Action_ShouldStillBeAborted_WhenItsCallerAbortsIt', async () => {
    installPlatform({ answer: silence });
    const tab = await openTab(VALID);
    reportNetwork(false);
    const controller = new AbortController();

    const request = tab.request('customFetch', controller.signal);
    await advance(1_000);
    controller.abort();
    await advance(0);

    expect(request).toMatchObject({ at: 1_000, error: { name: 'AbortError' } });
    expect(sent[0]?.signal?.aborted).toBe(true);
  });

  it('Query_ShouldWaitForTheNetwork_AsItDoesByDefault', async () => {
    installPlatform({});
    const tab = await openTab(VALID);
    reportNetwork(false);

    const read = tab.read();
    await advance(MINUTE);
    expect(sent).toEqual([]);
    expect(read.current.fetchStatus).toBe('paused');
    reportNetwork(true);
    await advance(0);

    expect(read.current.data).toEqual({ ok: true });
    expect(sentTokens()).toEqual([`60000 ${HELD_TOKEN}`]);
  });

  it.each([
    ['a read', false, 'GET'],
    ['an action with the network up', true, 'POST'],
  ])('Request_ShouldHaveNoLimitOfItsOwn_WhenItIs_%s', async (_case, isOnline, method) => {
    installPlatform({ answer: after(30_000, ok) });
    const tab = await openTab(VALID);
    if (!isOnline) reportNetwork(false);

    const request = tab.request('customFetch', undefined, method);
    await advance(30_000);

    expect(request).toEqual({ at: 30_000, ok: true, error: null });
    expect(sent[0]?.signal).toBeUndefined();
  });
});
