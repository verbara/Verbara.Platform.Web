import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The renewal of the session (spec `session-renewal-without-a-verdict`): how long the console waits
 * after a refresh without a verdict, what the clock and the network change, who may send a refresh,
 * and whose session it is.
 *
 * The client, the auth store and the renewal are the real ones. Each tab is its own module graph, so
 * it holds its own token and its own renewal, as two browser tabs do. `fetch`, `navigator.locks`
 * (jsdom has none), the clock and the random source are replaced: no test here spends real time.
 */

const REFRESH_URL = '/api/v1/auth/refresh';
const RESOURCE_URL = '/api/v1/test';
const USER = { id: 'u1', email: 'ana@demo.test', displayName: 'Ana', role: 'Agent' };
const OTHER_USER = { id: 'u2', email: 'bea@demo.test', displayName: 'Bea', role: 'Agent' };
const TENANT = 'tenant-1';
const HELD_TOKEN = 'held-token';
const NEW_TOKEN = 'new-token';
const MINUTE = 60_000;

/** What `fetch` does with a refresh: resolve with a response, or reject. */
type Answer = (signal: AbortSignal | null | undefined) => Promise<Response>;

const status =
  (code: number, retryAfter?: string): Answer =>
  async () =>
    new Response(null, {
      status: code,
      headers: retryAfter === undefined ? {} : { 'Retry-After': retryAfter },
    });
const cut: Answer = () => Promise.reject(new TypeError('Failed to fetch'));
const mintedFor =
  (user: typeof USER): Answer =>
  async () =>
    new Response(
      JSON.stringify({
        accessToken: NEW_TOKEN,
        expiresAt: new Date(Date.now() + 15 * MINUTE).toISOString(),
        user,
        tenantId: TENANT,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
const minted = mintedFor(USER);
/** An answer that never comes. An aborted request rejects, as the browser's `fetch` does. */
const silence: Answer = (signal) =>
  new Promise((_resolve, reject) => {
    signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  });
const after =
  (ms: number, answer: Answer): Answer =>
  (signal) =>
    new Promise((resolve, reject) => {
      signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      // eslint-disable-next-line no-restricted-syntax -- no real time passes: vi.useFakeTimers() runs in beforeEach and the tests move the clock
      setTimeout(() => answer(signal).then(resolve, reject), ms);
    });

/** When each refresh was sent, in ms since the test began, and what `fetch` was given for it. */
let sentAt: number[];
let signals: (AbortSignal | null | undefined)[];
/** Every other request, with the token it carried. */
let requests: string[];
let startedAt: number;

/** Answers the refreshes in order, the last answer repeated. */
function installPlatform(...answers: readonly Answer[]): void {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init?: RequestInit) => {
      const { pathname } = new URL(input, 'http://localhost');
      if (pathname !== REFRESH_URL) {
        requests.push((init?.headers as Record<string, string>).Authorization ?? 'none');
        return Promise.resolve(new Response('{"ok":true}', { status: 200 }));
      }
      const answer = answers[Math.min(sentAt.length, answers.length - 1)];
      sentAt.push(Date.now() - startedAt);
      signals.push(init?.signal);
      if (!answer) throw new Error('This test expects no refresh');
      return answer(init?.signal);
    }),
  );
}

/** The exclusivity of the browser's Web Locks, shared by every tab. */
function installLocks(): void {
  let chain: Promise<unknown> = Promise.resolve();
  Object.defineProperty(globalThis.navigator, 'locks', {
    configurable: true,
    value: {
      request: <T>(_name: string, body: () => Promise<T>): Promise<T> => {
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

/** Opens a tab where the user is signed in with an expired token, unless told otherwise. */
async function openTab(validForMs = -1) {
  vi.resetModules();
  const { useAuthStore } = await import('@/core/auth/auth-store');
  const client = await import('./client');
  const renewal = await import('./session-renewal');
  const signIn = (token = HELD_TOKEN, user = USER, validFor = validForMs) =>
    useAuthStore.getState().setAuth(token, Date.now() + validFor, user, TENANT, [], {});
  signIn();
  openTabs.push(() => useAuthStore.getState().logout());
  return {
    ...client,
    tryNow: renewal.tryNow,
    currentRenewal: renewal.currentRenewal,
    renewal: () => renewal.useSessionRenewalStore.getState(),
    phase: () => renewal.useSessionRenewalStore.getState().phase,
    canTryNow: () => renewal.useSessionRenewalStore.getState().canTryNow,
    signIn,
    signOut: () => useAuthStore.getState().logout(),
    held: () => {
      const { user, tenantId, accessToken } = useAuthStore.getState();
      return { user: user?.id ?? null, tenant: tenantId, token: accessToken };
    },
    impersonate: () =>
      useAuthStore.getState().startImpersonation(
        {
          accessToken: 'impersonation-token',
          expiresAt: new Date(Date.now() + 60 * MINUTE).toISOString(),
          targetTenantId: 'tenant-target',
          targetTenantName: 'Target',
        },
        useAuthStore.getState().accessToken ?? '',
        TENANT,
      ),
    endImpersonation: () => useAuthStore.getState().endImpersonation(),
  };
}

const HELD = { user: USER.id, tenant: TENANT, token: HELD_TOKEN };
const RENEWED = { ...HELD, token: NEW_TOKEN };
const SIGNED_OUT = { user: null, tenant: null, token: null };

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** The machine sleeps: the clock moves on and no timer runs. */
const sleep = (ms: number) => vi.setSystemTime(Date.now() + ms);
const reportNetworkBack = () => window.dispatchEvent(new Event('online'));
const drawAlways = (draw: number) => vi.spyOn(Math, 'random').mockReturnValue(draw);
/** The top of `Math.random()`, which never answers 1. The waits are rounded to the millisecond. */
const TOP = 1 - Number.EPSILON;

const gaps = () => sentAt.slice(1).map((at, i) => at - (sentAt[i] ?? 0));

beforeEach(() => {
  vi.useFakeTimers();
  drawAlways(0);
  sessionStorage.clear();
  sentAt = [];
  signals = [];
  requests = [];
  openTabs = [];
  startedAt = Date.now();
  installLocks();
});

afterEach(() => {
  openTabs.forEach((signOut) => signOut());
  removeLocks();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('the wait after a refresh without a verdict', () => {
  it.each([
    [429, 0, 60_000],
    [429, TOP, 90_000],
    [503, 0, 60_000],
    [503, TOP, 90_000],
  ])('Wait_ShouldHonourRetryAfter60_When%iAndTheDrawIs%d', async (code, draw, expected) => {
    drawAlways(draw);
    installPlatform(status(code, '60'));
    const tab = await openTab();

    await expect(tab.renewAccessToken()).resolves.toBe('undecided');
    expect(tab.renewal()).toEqual({
      phase: 'waiting',
      nextRefreshAt: startedAt + expected,
      canTryNow: false,
    });
    await advance(expected - 1);
    expect(sentAt).toEqual([0]);
    await advance(1);

    expect(sentAt).toEqual([0, expected]);
  });

  it('Wait_ShouldHonourRetryAfter60_WhenASuccessIsNotAToken', async () => {
    installPlatform(async () => new Response('<html>', { headers: { 'Retry-After': '60' } }));
    const tab = await openTab();

    void tab.renewAccessToken();
    await advance(59_999);
    expect(sentAt).toEqual([0]);
    await advance(1);

    expect(sentAt).toEqual([0, 60_000]);
  });

  it('Wait_ShouldSpreadAShortRetryAfterOverFiveSeconds_WhenHalfOfItIsLess', async () => {
    drawAlways(TOP);
    installPlatform(status(429, '1'));
    const tab = await openTab();

    void tab.renewAccessToken();
    await advance(6_000);

    expect(sentAt).toEqual([0, 6_000]);
  });

  describe.each([
    ['no HTTP answer', cut],
    ['503', status(503)],
    ['429', status(429)],
    ['429 with Retry-After 0', status(429, '0')],
    ['429 with Retry-After 1.5', status(429, '1.5')],
    ['429 with Retry-After soon', status(429, 'soon')],
    ['429 with a date', status(429, 'Wed, 30 Dec 2026 07:28:00 GMT')],
  ] as const)('answered %s', (_case, answer) => {
    it.each([
      ['5, 10, 20 and 40 s', 0, [5_000, 10_000, 20_000, 40_000]],
      ['10, 20, 40 and 80 s', TOP, [10_000, 20_000, 40_000, 80_000]],
    ] as const)('Wait_ShouldDoubleTo_%s', async (_waits, draw, expected) => {
      drawAlways(draw);
      installPlatform(answer);
      const tab = await openTab();

      void tab.renewAccessToken();
      await advance(expected.reduce((sum, ms) => sum + ms, 0));

      expect(gaps()).toEqual(expected);
    });
  });

  it.each([
    ['a day', '86400'],
    ['too large for a safe integer', '99999999999999999999'],
    ['too large for a number', '9'.repeat(400)],
  ])('Wait_ShouldCountRetryAfterAs900Seconds_WhenItIs %s', async (_case, retryAfter) => {
    installPlatform(status(429, retryAfter));
    const tab = await openTab();

    void tab.renewAccessToken();
    await advance(899_999);
    expect(sentAt).toEqual([0]);
    await advance(1);

    expect(sentAt).toEqual([0, 900_000]);
  });

  it.each([0, 0.5, TOP])(
    'Tab_ShouldSendAtMostSixRefreshesInTenMinutes_WhenAll503AndTheDrawIs%d',
    async (draw) => {
      drawAlways(draw);
      installPlatform(status(503));
      const tab = await openTab();

      // A poll, the event stream and the hub all keep asking.
      for (let second = 0; second < 600; second += 5) {
        void tab.renewAccessToken();
        void tab.customFetch({ url: RESOURCE_URL, method: 'GET' }).catch(() => undefined);
        await advance(5_000);
      }

      expect(sentAt.length).toBeGreaterThan(4);
      expect(sentAt.length).toBeLessThanOrEqual(6);
      expect(tab.held()).toEqual(HELD);
    },
  );

  it('Tabs_ShouldNotComeBackTogether_When100AreRefusedAtTheSameInstant', async () => {
    // Tabs share nothing here, so one tab that lives the same instant 100 times stands for 100.
    installPlatform(status(503));
    const tab = await openTab();
    const returns: number[] = [];

    for (let i = 0; i < 100; i += 1) {
      drawAlways(i / 100);
      tab.signIn(`token-${i}`);
      const refusedAt = Date.now() - startedAt;
      void tab.renewAccessToken();
      await advance(10_000);
      returns.push((sentAt.at(-1) ?? 0) - refusedAt);
      tab.signOut();
    }

    expect(Math.min(...returns)).toBe(5_000);
    const perSecond = new Map<number, number>();
    for (const ms of returns) {
      const second = Math.floor(ms / 1000);
      perSecond.set(second, (perSecond.get(second) ?? 0) + 1);
    }
    expect(returns).toHaveLength(100);
    expect(Math.max(...perSecond.values())).toBeLessThanOrEqual(25);
  });

  it('Renewal_ShouldEndAndApplyTheToken_WhenALaterRefreshIsAnswered200', async () => {
    installPlatform(status(503), minted);
    const tab = await openTab();

    void tab.renewAccessToken();
    await advance(0);
    const settled = tab.currentRenewal()?.settled;
    await advance(5_000);

    await expect(settled).resolves.toBe('renewed');
    expect(tab.held()).toEqual(RENEWED);
    expect(tab.phase()).toBe('idle');
    await advance(10 * MINUTE);
    expect(sentAt).toEqual([0, 5_000]);
  });

  it.each([401, 403])('Renewal_ShouldEndRefused_WhenALaterRefreshIsAnswered%i', async (code) => {
    installPlatform(status(503), status(code));
    const tab = await openTab();

    void tab.renewAccessToken();
    await advance(0);
    const settled = tab.currentRenewal()?.settled;
    await advance(5_000);

    await expect(settled).resolves.toBe('refused');
    expect(tab.phase()).toBe('idle');
    await advance(10 * MINUTE);
    expect(sentAt).toEqual([0, 5_000]);
  });

  it('Renewal_ShouldAskTheServer_WhenTheHeldTokenIsStillValid', async () => {
    installPlatform(status(503), minted);
    const tab = await openTab(10 * MINUTE);

    void tab.renewAccessToken({ force: true, rejectedToken: HELD_TOKEN });
    await advance(5_000);

    expect(sentAt).toEqual([0, 5_000]);
    expect(tab.held()).toEqual(RENEWED);
  });

  it('Renewal_ShouldNotStart_WhenNobodyIsSignedIn', async () => {
    installPlatform(status(429, '60'));
    const tab = await openTab();
    tab.signOut();

    await tab.renewAccessToken({ force: true, rejectedToken: null });
    await advance(10 * MINUTE);

    expect(sentAt).toEqual([0]);
    expect(tab.phase()).toBe('idle');
  });
});

describe('a refresh with no answer', () => {
  it('Renewal_ShouldStartAfterTenSecondsAndEndWithThatAnswer_WhenItIsA200', async () => {
    installPlatform(after(25_000, minted));
    const tab = await openTab();
    let outcome: string | null = null;

    void tab.renewAccessToken().then((value) => (outcome = value));
    await advance(9_999);
    expect([outcome, tab.phase()]).toEqual([null, 'idle']);
    await advance(1);
    expect([outcome, tab.phase()]).toEqual(['undecided', 'waiting']);
    expect(tab.renewal().nextRefreshAt).toBeNull();
    await advance(15_000);

    expect(tab.held()).toEqual(RENEWED);
    expect(tab.phase()).toBe('idle');
    expect(sentAt).toEqual([0]);
  });

  it('Wait_ShouldStartAtTheAnswerAndCountItOnce_WhenA503ComesAfter40Seconds', async () => {
    installPlatform(after(40_000, status(503)), status(503));
    const tab = await openTab();

    void tab.renewAccessToken();
    for (let second = 0; second < 40; second += 1) {
      void tab.renewAccessToken();
      await advance(1_000);
    }
    expect(sentAt).toEqual([0]);
    await advance(4_999);
    expect(sentAt).toEqual([0]);
    await advance(1);
    expect(sentAt).toEqual([0, 45_000]);

    // The second answer without a verdict, not the third.
    await advance(10_000);
    expect(sentAt).toEqual([0, 45_000, 55_000]);
  });

  it('SlowRefreshOfARenewal_ShouldCountOnce_WhenItIsNotTheFirst', async () => {
    installPlatform(status(503), after(40_000, status(503)), status(503));
    const tab = await openTab();

    void tab.renewAccessToken();
    await advance(5_000 + 40_000);
    expect(sentAt).toEqual([0, 5_000]);
    await advance(10_000);

    expect(sentAt).toEqual([0, 5_000, 55_000]);
  });

  it('RefreshBehindAnotherTab_ShouldBeSentInItsTurnAndCountOnce_WhenTheTurnTakes40Seconds', async () => {
    installPlatform(after(40_000, minted), status(503));
    const first = await openTab();
    const second = await openTab();

    void first.renewAccessToken();
    void second.renewAccessToken();
    await advance(10_000);
    expect(second.phase()).toBe('waiting');
    await advance(30_000);
    expect(sentAt).toEqual([0, 40_000]);
    await advance(5_000);

    expect(sentAt).toEqual([0, 40_000, 45_000]);
    expect(second.held()).toEqual(HELD);
  });

  it('Refresh_ShouldBeGivenUpAfter150SecondsAndFreeTheOtherTab_WhenNobodyAnswers', async () => {
    installPlatform(silence, minted);
    const first = await openTab();
    const second = await openTab();

    void first.renewAccessToken();
    void second.renewAccessToken();
    await advance(149_999);
    expect(sentAt).toEqual([0]);
    expect(signals[0]?.aborted).not.toBe(true);
    await advance(1);

    expect(signals[0]?.aborted).toBe(true);
    expect(first.held()).toEqual(HELD);
    expect(first.phase()).toBe('waiting');
    expect(sentAt).toEqual([0, 150_000]);
    expect(second.held()).toEqual(RENEWED);
    // The wait of the first tab starts when its refresh is given up.
    await advance(4_999);
    expect(sentAt).toHaveLength(2);
    await advance(1);
    expect(sentAt).toEqual([0, 150_000, 155_000]);
  });
});

describe('a wait, the clock and the network', () => {
  /** Five answers without a verdict: the renewal is paused and waits 300 s. */
  async function openPausedTab(answer: Answer) {
    installPlatform(answer);
    const tab = await openTab();
    void tab.renewAccessToken();
    await advance(75_000);
    expect(tab.phase()).toBe('paused');
    return tab;
  }

  it('Refresh_ShouldBeSentWithin15Seconds_WhenAnHourPassedAsleep', async () => {
    await openPausedTab(status(503));
    await advance(10_000);
    const before = sentAt.length;

    sleep(60 * MINUTE);
    await advance(15_000);

    expect(sentAt).toHaveLength(before + 1);
  });

  it('Refresh_ShouldBeSentAtOnce_WhenThePageIsSeenAgainAfterTheWaitEnded', async () => {
    await openPausedTab(status(503));
    const before = sentAt.length;

    sleep(60 * MINUTE);
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(0);

    expect(sentAt).toHaveLength(before + 1);
  });

  it('Wait_ShouldNotGrow_WhenTheClockIsSetBack', async () => {
    installPlatform(status(429, '60'));
    const tab = await openTab();
    void tab.renewAccessToken();
    await advance(15_000);

    vi.setSystemTime(Date.now() - 60 * MINUTE);
    await advance(44_999);
    expect(sentAt).toHaveLength(1);
    await advance(1);

    expect(sentAt).toHaveLength(2);
  });

  it.each([
    [0, 7_000],
    [0.5, 12_000],
    [TOP, 17_000],
  ])('Refresh_ShouldBeSentWithin10Seconds_WhenTheNetworkIsBackAndTheDrawIs%d', async (draw, at) => {
    await openPausedTab(cut);
    const lastSent = sentAt.at(-1) ?? 0;
    const before = sentAt.length;
    await advance(7_000);
    drawAlways(draw);

    reportNetworkBack();
    await advance(10_000);

    expect((sentAt[before] ?? 0) - lastSent).toBe(at);
  });

  it.each([0, 0.5, TOP])(
    'Refresh_ShouldBeSentWithin10Seconds_WhenTheWaitEndedAsleepAndTheDrawIs%d',
    async (draw) => {
      await openPausedTab(cut);
      await advance(1_000);
      const before = sentAt.length;
      sleep(60 * MINUTE);
      drawAlways(draw);

      const reportedAt = Date.now() - startedAt;
      reportNetworkBack();
      await advance(10_000);

      expect(sentAt.length).toBeGreaterThan(before);
      expect((sentAt[before] ?? 0) - reportedAt).toBe(Math.round(draw * 10_000));
    },
  );

  it('Count_ShouldStartAgain_WhenTheNetworkIsBack', async () => {
    const tab = await openPausedTab(cut);
    await advance(7_000);

    reportNetworkBack();
    expect(tab.phase()).toBe('waiting');
    await advance(0);
    const last = sentAt.at(-1) ?? 0;
    await advance(15_000);

    // The first two waits of a new count: 5 s, then 10 s.
    expect(sentAt.slice(-2).map((ms) => ms - last)).toEqual([5_000, 15_000]);
    expect(tab.phase()).toBe('waiting');
  });

  it('Refresh_ShouldNotBeSentBeforeRetryAfter_WhenTheNetworkIsBack', async () => {
    installPlatform(status(429, '60'));
    const tab = await openTab();
    void tab.renewAccessToken();
    await advance(10_000);

    reportNetworkBack();
    await advance(49_999);
    expect(sentAt).toEqual([0]);
    await advance(1);

    expect(sentAt).toEqual([0, 60_000]);
  });

  it.each([0, 0.3, TOP])(
    'Refreshes_ShouldStay5SecondsApart_WhenTheNetworkIsBackTwentyTimesIn60SecondsAndTheDrawIs%d',
    async (draw) => {
      installPlatform(cut);
      const tab = await openTab();
      void tab.renewAccessToken();
      await advance(0);
      drawAlways(draw);

      for (let i = 0; i < 20; i += 1) {
        reportNetworkBack();
        await advance(3_000);
      }

      expect(sentAt.length).toBeGreaterThan(3);
      expect(Math.min(...gaps())).toBeGreaterThanOrEqual(5_000);
    },
  );

  it('NetworkBack_ShouldChangeNothing_WhenARefreshIsOutOrNoRenewalStarted', async () => {
    installPlatform(after(40_000, status(503)));
    const tab = await openTab();
    reportNetworkBack();
    await advance(20_000);
    expect(sentAt).toEqual([]);

    void tab.renewAccessToken();
    await advance(12_000);
    reportNetworkBack();
    await advance(20_000);

    expect(sentAt).toHaveLength(1);
  });
});

describe('who may send a refresh', () => {
  it.each([
    ['with', installLocks],
    ['without', removeLocks],
  ])('Askers_ShouldSendNone_WhenTheRenewalWaits_%sWebLocks', async (_case, locks) => {
    locks();
    installPlatform(status(429, '60'));
    const tab = await openTab();
    void tab.renewAccessToken();
    await advance(0);

    const outcomes = await Promise.all([
      ...Array.from({ length: 6 }, () => tab.renewAccessToken()),
      tab.renewAccessToken(60_000),
      tab.renewAccessToken({ force: true, rejectedToken: HELD_TOKEN }),
    ]);
    const probes = await Promise.all([tab.probeSession(), tab.probeSession()]);
    await advance(59_999);

    expect(outcomes).toEqual(Array.from({ length: 8 }, () => 'undecided'));
    expect(probes).toEqual(['unknown', 'unknown']);
    expect(sentAt).toEqual([0]);
    expect(tab.held()).toEqual(HELD);
  });

  it('Askers_ShouldBeAnsweredAtOnce_WhenTheRenewalWaitsAndAnotherTabHasTheLock', async () => {
    installPlatform(status(429, '60'), silence);
    const waiting = await openTab();
    const other = await openTab();
    void waiting.renewAccessToken();
    await advance(1_000);
    void other.renewAccessToken();
    await advance(0);
    const answers: string[] = [];

    void waiting.renewAccessToken().then((outcome) => answers.push(outcome));
    void waiting.probeSession().then((verdict) => answers.push(verdict));
    await advance(0);

    expect(answers.sort()).toEqual(['undecided', 'unknown']);
    expect(sentAt).toEqual([0, 1_000]);
  });

  it('Askers_ShouldShareTheRefreshOfTheRenewal_WhenItIsOut', async () => {
    installPlatform(status(503), after(2_000, minted));
    const tab = await openTab();
    void tab.renewAccessToken();
    await advance(6_000);

    const asked = [tab.renewAccessToken(), tab.renewAccessToken()];
    await advance(1_000);

    await expect(Promise.all(asked)).resolves.toEqual(['renewed', 'renewed']);
    expect(sentAt).toEqual([0, 5_000]);
  });

  it('SessionCheck_ShouldStartTheRenewal_WhenItGetsNoVerdict', async () => {
    installPlatform(status(429, '60'), minted);
    const tab = await openTab(10 * MINUTE);

    await expect(tab.probeSession()).resolves.toBe('unknown');
    expect(tab.phase()).toBe('waiting');
    await advance(60_000);

    expect(sentAt).toEqual([0, 60_000]);
    expect(tab.held()).toEqual(RENEWED);
  });

  it.each([
    ['with', installLocks],
    ['without', removeLocks],
  ])(
    'Tab_ShouldHaveOneRefreshOut_WhenACheckAndARequestAskTogether_%sWebLocks',
    async (_case, locks) => {
      locks();
      installPlatform(after(30_000, status(503)));
      const tab = await openTab();

      void tab.probeSession();
      void tab.renewAccessToken();
      await advance(34_999);
      expect(sentAt).toEqual([0]);
      await advance(1);

      // One refresh, counted once although two asked.
      expect(sentAt).toEqual([0, 35_000]);
    },
  );

  it('OtherTab_ShouldSendItsOwnRefreshAtOnce_WhenThisOneWaits', async () => {
    installPlatform(status(429, '60'), minted);
    const waiting = await openTab();
    const other = await openTab();
    void waiting.renewAccessToken();
    await advance(1_000);

    await expect(other.renewAccessToken()).resolves.toBe('renewed');

    expect(sentAt).toEqual([0, 1_000]);
    expect(waiting.held()).toEqual(HELD);
    expect(waiting.phase()).toBe('waiting');
  });
});

describe('a renewal that keeps failing', () => {
  it.each([
    ['429 with Retry-After 60', status(429, '60'), 4 * 60_000, 0, 300_000],
    ['429 with Retry-After 60', status(429, '60'), 4 * 90_000, TOP, 450_000],
    ['503', status(503), 75_000, 0, 300_000],
    ['503', status(503), 150_000, TOP, 450_000],
    ['nothing', cut, 75_000, 0, 300_000],
    ['nothing', cut, 150_000, TOP, 450_000],
  ])(
    'Renewal_ShouldPauseAtTheFifth_WhenAnswered_%s_%#',
    async (_case, answer, fifthAt, draw, wait) => {
      drawAlways(draw);
      installPlatform(answer);
      const tab = await openTab();
      void tab.renewAccessToken();

      await advance(fifthAt - 1);
      expect([sentAt.length, tab.phase()]).toEqual([4, 'waiting']);
      await advance(1);
      expect([sentAt.length, tab.phase()]).toEqual([5, 'paused']);
      expect(tab.held()).toEqual(HELD);

      await advance(wait - 1);
      expect(sentAt).toHaveLength(5);
      await advance(1);
      expect(sentAt).toHaveLength(6);
      expect(tab.phase()).toBe('paused');
    },
  );

  it('PausedRenewal_ShouldHealByItself_WhenItsNextRefreshIsAnswered200', async () => {
    const down = status(503);
    installPlatform(down, down, down, down, down, minted);
    const tab = await openTab();
    void tab.renewAccessToken();
    await advance(75_000 + 300_000);

    expect(tab.held()).toEqual(RENEWED);
    expect(tab.renewal()).toEqual({ phase: 'idle', nextRefreshAt: null, canTryNow: false });
  });

  it.each([
    ['Retry-After 60', '60', 240_000, 60_000],
    ['no Retry-After', undefined, 75_000, 5_000],
  ])('TryNow_ShouldSendExactlyOneAndOnlyThen_When_%s', async (_case, header, pausedAt, enabled) => {
    installPlatform(status(429, header));
    const tab = await openTab();
    void tab.renewAccessToken();
    await advance(pausedAt);
    expect(tab.phase()).toBe('paused');

    await advance(enabled - 1);
    expect(tab.canTryNow()).toBe(false);
    tab.tryNow();
    await advance(0);
    expect(sentAt).toHaveLength(5);

    await advance(1);
    expect(tab.canTryNow()).toBe(true);
    tab.tryNow();
    tab.tryNow();
    await advance(0);
    expect(tab.canTryNow()).toBe(false);
    expect(sentAt).toHaveLength(6);
  });

  it('TryNow_ShouldBeOfferedAt900Seconds_WhenRetryAfterIsADayAndTheWaitIsLonger', async () => {
    drawAlways(TOP);
    installPlatform(status(429, '86400'));
    const tab = await openTab();
    void tab.renewAccessToken();
    await advance(4 * 1_350_000 + 899_999);
    expect([tab.phase(), tab.canTryNow(), sentAt.length]).toEqual(['paused', false, 5]);
    await advance(1);
    expect(tab.canTryNow()).toBe(true);
  });

  it('TryNow_ShouldStayDisabled_WhileTheRefreshIsOut', async () => {
    const down = status(503);
    installPlatform(down, down, down, down, down, silence);
    const tab = await openTab();
    void tab.renewAccessToken();
    await advance(80_000);
    tab.tryNow();
    await advance(100_000);

    expect(tab.canTryNow()).toBe(false);
    tab.tryNow();
    await advance(0);
    expect(sentAt).toHaveLength(6);
  });
});

describe('whose session it is', () => {
  type Tab = Awaited<ReturnType<typeof openTab>>;
  const changes: readonly (readonly [string, (tab: Tab) => void])[] = [
    ['TheUserSignsOut', (tab) => tab.signOut()],
    ['AnotherUserSignsIn', (tab) => tab.signIn('other-token', OTHER_USER)],
    ['ASignInBringsANewToken', (tab) => tab.signIn('signed-in-again')],
    ['AnImpersonationStarts', (tab) => tab.impersonate()],
  ];

  it.each(changes)('Renewal_ShouldStopAndSendNothing_When%s', async (_case, change) => {
    installPlatform(status(429, '60'));
    const tab = await openTab(10 * MINUTE);
    void tab.renewAccessToken({ force: true, rejectedToken: HELD_TOKEN });
    await advance(1_000);
    const settled = tab.currentRenewal()?.settled;

    change(tab);
    const after = tab.held();
    await expect(settled).resolves.toBe('undecided');
    expect(tab.phase()).toBe('idle');
    await advance(30 * MINUTE);

    expect(sentAt).toEqual([0]);
    expect(tab.held()).toEqual(after);
  });

  describe.each(changes)('%s while a refresh is out', (_case, change) => {
    it.each([
      ['429', status(429, '60')],
      ['nothing', cut],
      ['401', status(401)],
      ['200', minted],
    ])('Answer_ShouldChangeNothingAndStartNothing_WhenItIs_%s', async (_answer, answer) => {
      installPlatform(after(3_000, answer));
      const tab = await openTab();
      let outcome: string | null = null;
      void tab.renewAccessToken().then((value) => (outcome = value));
      await advance(1_000);

      change(tab);
      const held = tab.held();
      await advance(30 * MINUTE);

      expect(outcome).toBe('undecided');
      expect(tab.held()).toEqual(held);
      expect(tab.phase()).toBe('idle');
      expect(sentAt).toEqual([0]);
      expect(signals[0]?.aborted).not.toBe(true);
    });
  });

  it('LateToken_ShouldNotBeStored_WhenTheUserSignedOutDuringTheRenewal', async () => {
    installPlatform(after(20_000, minted));
    const tab = await openTab();
    void tab.renewAccessToken();
    await advance(12_000);
    expect(tab.phase()).toBe('waiting');

    tab.signOut();
    await advance(8_000);

    expect(signals[0]?.aborted).not.toBe(true);
    expect(tab.held()).toEqual(SIGNED_OUT);
    expect(tab.phase()).toBe('idle');
  });

  it('Refresh_ShouldNotBeSent_WhenTheUserSignedOutBeforeItsTurn', async () => {
    installPlatform(after(5_000, minted));
    const first = await openTab();
    const second = await openTab();
    void first.renewAccessToken();
    void second.renewAccessToken();
    await advance(1_000);

    second.signOut();
    await advance(10 * MINUTE);

    expect(sentAt).toEqual([0]);
    expect(second.held()).toEqual(SIGNED_OUT);
  });

  it('NextUser_ShouldGetTheirOwnRefresh_WhenThePreviousOneIsStillOut', async () => {
    installPlatform(after(4_000, status(401)), mintedFor(OTHER_USER));
    const tab = await openTab();
    void tab.renewAccessToken();
    await advance(1_000);
    tab.signIn('other-token', OTHER_USER);

    const asked = tab.renewAccessToken();
    await advance(3_000);

    await expect(asked).resolves.toBe('renewed');
    expect(sentAt).toEqual([0, 4_000]);
    expect(tab.held()).toEqual({ user: OTHER_USER.id, tenant: TENANT, token: NEW_TOKEN });
  });

  it.each([
    ['active', 200, minted],
    ['ended', 401, status(401)],
  ] as const)(
    'SessionCheck_ShouldReport_%s_WhenA%iComesAfter20SecondsDuringAnImpersonation',
    async (verdict, _code, answer) => {
      installPlatform(after(20_000, answer));
      const tab = await openTab(10 * MINUTE);
      tab.impersonate();
      const held = tab.held();

      const check = tab.probeSession();
      await advance(20_000);

      await expect(check).resolves.toBe(verdict);
      expect(tab.held()).toEqual(held);
      expect(tab.phase()).toBe('idle');
    },
  );

  it('SessionCheck_ShouldStartNoRenewal_WhenItGetsNoVerdictDuringAnImpersonation', async () => {
    installPlatform(after(20_000, status(503)));
    const tab = await openTab(10 * MINUTE);
    tab.impersonate();

    const check = tab.probeSession();
    await advance(20_000);

    await expect(check).resolves.toBe('unknown');
    expect(tab.phase()).toBe('idle');
    await advance(10 * MINUTE);
    expect(sentAt).toEqual([0]);
  });
});
