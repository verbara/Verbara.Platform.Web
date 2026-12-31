import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * What the console reads in each answer of `POST /api/v1/auth/refresh` (spec
 * `session-renewal-without-a-verdict`, "Only a verdict on a session refresh SHALL end the session").
 *
 * A success with a token renews, a 401 or a 403 refuses, and everything else says nothing about the
 * session. The refresh and the session check read the answer the same way, so both columns of the
 * table run against the real client and the real store.
 */

const REFRESH_URL = '/api/v1/auth/refresh';
const RESOURCE_URL = '/api/v1/test';
const USER = { id: 'u1', email: 'ana@demo.test', displayName: 'Ana', role: 'Agent' };
const TENANT = 'tenant-1';
const HELD_TOKEN = 'held-token';
const NEW_TOKEN = 'new-token';
const IMPERSONATION_TOKEN = 'impersonation-token';

/** What `fetch` does with a refresh: resolve with a response, or reject. */
type Answer = () => Promise<Response>;

const status =
  (code: number): Answer =>
  async () =>
    new Response(null, { status: code });

const ok =
  (body: string, contentType = 'application/json'): Answer =>
  async () =>
    new Response(body, { status: 200, headers: { 'Content-Type': contentType } });

const minted: Answer = () =>
  ok(
    JSON.stringify({
      accessToken: NEW_TOKEN,
      expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
      user: USER,
      tenantId: TENANT,
    }),
  )();

const anHtmlPage = ok('<!doctype html><title>Sign in to the network</title>', 'text/html');

type Row = readonly [string, Answer, renewal: string, check: string];

const ANSWERS: readonly Row[] = [
  ['200 with a token', minted, 'renewed', 'active'],
  ['200 with an HTML page', anHtmlPage, 'undecided', 'unknown'],
  ['200 with an empty object', ok('{}'), 'undecided', 'unknown'],
  ['200 with null', ok('null'), 'undecided', 'unknown'],
  [
    '200 with a token whose expiry is unreadable',
    ok(JSON.stringify({ accessToken: NEW_TOKEN, expiresAt: 'soon' })),
    'undecided',
    'unknown',
  ],
  ['401', status(401), 'refused', 'ended'],
  ['403', status(403), 'refused', 'ended'],
  ...[400, 404, 408, 429, 500, 502, 503, 504].map((code): Row => [
    String(code),
    status(code),
    'undecided',
    'unknown',
  ]),
  [
    'nothing, because the network failed',
    () => Promise.reject(new TypeError('Failed to fetch')),
    'undecided',
    'unknown',
  ],
];

const answersWith = (outcome: string) => ANSWERS.filter(([, , renewal]) => renewal === outcome);

/** Every request in the order it was sent, with the token it carried. */
let sent: string[];
let assignedHref: string | null;
let originalLocation: PropertyDescriptor | undefined;

/** A Platform that gives every refresh the same answer and rejects `rejected` tokens. */
function installPlatform(refresh: Answer, rejected: readonly string[] = []): void {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init?: RequestInit) => {
      const { pathname } = new URL(input, 'http://localhost');
      if (pathname === REFRESH_URL) {
        sent.push('refresh');
        return refresh();
      }
      const auth = (init?.headers as Record<string, string> | undefined)?.Authorization ?? 'none';
      sent.push(auth);
      return Promise.resolve(
        new Response('{"ok":true}', {
          status: rejected.includes(auth.replace('Bearer ', '')) ? 401 : 200,
        }),
      );
    }),
  );
}

/** Loads the client and the store afresh and signs the user in; the token is expired by default. */
async function openConsole(validForMs = -1) {
  vi.resetModules();
  const { useAuthStore } = await import('@/core/auth/auth-store');
  const client = await import('./client');
  const { useSessionRenewalStore } = await import('./session-renewal');
  useAuthStore
    .getState()
    .setAuth(HELD_TOKEN, Date.now() + validForMs, USER, TENANT, ['users:user:view'], {});
  return {
    ...client,
    store: useAuthStore,
    phase: () => useSessionRenewalStore.getState().phase,
    session: () => {
      const { user, accessToken } = useAuthStore.getState();
      return { user: user?.id ?? null, token: accessToken, openedAt: assignedHref };
    },
    impersonate: (validFor: number) =>
      useAuthStore.getState().startImpersonation(
        {
          accessToken: IMPERSONATION_TOKEN,
          expiresAt: new Date(Date.now() + validFor).toISOString(),
          targetTenantId: 'tenant-target',
          targetTenantName: 'Target',
        },
        HELD_TOKEN,
        TENANT,
      ),
  };
}

const STILL_SIGNED_IN = { user: USER.id, token: HELD_TOKEN, openedAt: null };
const SIGNED_OUT = { user: null, token: null, openedAt: '/login' };

beforeEach(() => {
  // The longest first wait: the next refresh is then too late for a request, which fails at once.
  vi.spyOn(Math, 'random').mockReturnValue(1 - Number.EPSILON);
  sessionStorage.clear();
  sent = [];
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
  if (originalLocation) Object.defineProperty(window, 'location', originalLocation);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe.each(ANSWERS)('a refresh answered %s', (_case, answer, renewal, check) => {
  const heldAfter = renewal === 'renewed' ? NEW_TOKEN : HELD_TOKEN;

  it(`RenewAccessToken_ShouldAnswer_${renewal}`, async () => {
    installPlatform(answer);
    const page = await openConsole();

    await expect(page.renewAccessToken()).resolves.toBe(renewal);

    expect(page.session()).toEqual({ ...STILL_SIGNED_IN, token: heldAfter });
    expect(sent).toEqual(['refresh']);
  });

  it(`ProbeSession_ShouldAnswer_${check}`, async () => {
    installPlatform(answer);
    const page = await openConsole();

    await expect(page.probeSession()).resolves.toBe(check);

    expect(page.session()).toEqual({ ...STILL_SIGNED_IN, token: heldAfter });
    expect(sent).toEqual(['refresh']);
  });

  it(`ProbeSession_ShouldAnswer_${check}_AndApplyNoToken_WhenImpersonating`, async () => {
    installPlatform(answer);
    const page = await openConsole();
    page.impersonate(10 * 60_000);
    const before = page.store.getState();

    await expect(page.probeSession()).resolves.toBe(check);

    expect(page.store.getState()).toEqual(before);
    expect(before.accessToken).toBe(IMPERSONATION_TOKEN);
    expect(sent).toEqual(['refresh']);
  });
});

describe('a renewal during an impersonation', () => {
  it.each([
    ['renewed', 'before', 10_000],
    ['undecided', 'after', -1_000],
  ])(
    'RenewAccessToken_ShouldAnswer_%s_AndSendNothing_When_%s_ItsExp',
    async (outcome, _when, ms) => {
      installPlatform(minted);
      const page = await openConsole();
      page.impersonate(ms);

      await expect(page.renewAccessToken()).resolves.toBe(outcome);
      await expect(
        page.renewAccessToken({ force: true, rejectedToken: IMPERSONATION_TOKEN }),
      ).resolves.toBe(outcome);

      expect(page.store.getState().accessToken).toBe(IMPERSONATION_TOKEN);
      expect(sent).toEqual([]);
    },
  );
});

describe.each(answersWith('undecided'))(
  'a request whose refresh is answered %s',
  (_case, answer) => {
    it('Request_ShouldFailUnsentAndKeepTheSession_WhenItNeedsANewToken', async () => {
      installPlatform(answer);
      const page = await openConsole();

      await expect(page.customFetch({ url: RESOURCE_URL, method: 'POST' })).rejects.toThrow();

      expect(sent).toEqual(['refresh']);
      expect(page.session()).toEqual(STILL_SIGNED_IN);
      expect(page.phase()).toBe('waiting');
    });

    it('Request_ShouldNotBeSentAgainAndKeepTheSession_WhenPlatformAnsweredIt401', async () => {
      installPlatform(answer, [HELD_TOKEN]);
      const page = await openConsole(10 * 60_000);

      await expect(page.customFetch({ url: RESOURCE_URL, method: 'POST' })).rejects.toThrow();

      expect(sent).toEqual([`Bearer ${HELD_TOKEN}`, 'refresh']);
      expect(page.session()).toEqual(STILL_SIGNED_IN);
      expect(page.phase()).toBe('waiting');
    });
  },
);

describe.each(answersWith('refused'))('a request whose refresh is answered %s', (_case, answer) => {
  it('Request_ShouldSignOut_WhenItNeedsANewToken', async () => {
    installPlatform(answer);
    const page = await openConsole();

    await expect(page.customFetch({ url: RESOURCE_URL, method: 'POST' })).rejects.toThrow(
      'Session expired',
    );

    expect(sent).toEqual(['refresh']);
    expect(page.session()).toEqual(SIGNED_OUT);
  });

  it('Request_ShouldSignOut_WhenPlatformAnsweredIt401', async () => {
    installPlatform(answer, [HELD_TOKEN]);
    const page = await openConsole(10 * 60_000);

    await expect(page.customFetch({ url: RESOURCE_URL, method: 'POST' })).rejects.toThrow();

    expect(sent).toEqual([`Bearer ${HELD_TOKEN}`, 'refresh']);
    expect(page.session()).toEqual(SIGNED_OUT);
  });
});
