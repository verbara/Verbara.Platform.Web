import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page, Route } from '@playwright/test';
import { test, expect, waitForAppReady } from '../../fixtures/auth.fixture';

/**
 * The console waits and renews the session by itself when a token refresh gets no verdict (change
 * `console-waits-when-sign-in-is-limited`, spec `session-renewal-without-a-verdict`).
 *
 * The sign-in is real. Routes this spec installs then answer the refresh with a captured 429 and a
 * short `Retry-After`, with a 503 without one, or by cutting the connection, until the test lets the
 * calls through to Platform again. Every assertion reads `data-*` attributes and URLs, so it holds
 * in every locale.
 *
 * The last two tests press an action while the browser is offline: it fails on screen, and it is not
 * sent when the network returns. Its text is accepted in any of the console's locales.
 *
 * Requires the console served at the suite's `baseURL` (the lab stack from
 * `docker/docker-compose.full.yml`). Run with
 * `E2E_FULL_STACK=true npm run e2e -- tests/auth/session-renewal.spec.ts`.
 */

const SHOULD_RUN = process.env.E2E_FULL_STACK === 'true';

const API_PREFIX = '/api/v1/';
const REFRESH_PATH = '/api/v1/auth/refresh';

/** A page load, a wait or two of the console, and the recovery; a budget, never a sleep. */
const TEST_BUDGET = 90_000;

/**
 * How long the console may take to renew once the calls pass. Without a `Retry-After` its first wait
 * is 10 s at most and its second 20 s, in case the first ended before the calls passed.
 */
const RECOVERY_TIMEOUT = 40_000;

/** `anonymous-auth-throttled.v1.json`: a captured 429 of Platform's request limiter. */
const THROTTLED = (
  JSON.parse(
    readFileSync(
      resolve(process.cwd(), 'tests/fixtures/contracts/anonymous-auth-throttled.v1.json'),
      'utf-8',
    ),
  ) as { throttled: { status: number; headers: Record<string, string>; body: unknown } }
).throttled;

const RETRY_AFTER_SECONDS = 3;

interface NoVerdict {
  readonly name: string;
  readonly answer: (route: Route) => Promise<void>;
  /** The console sends no other refresh sooner than this after the answer. */
  readonly minWaitMs: number;
}

const NO_VERDICTS: readonly NoVerdict[] = [
  {
    name: 'answered 429 with Retry-After',
    answer: (route) =>
      route.fulfill({
        status: THROTTLED.status,
        headers: {
          'Content-Type': THROTTLED.headers['Content-Type'] ?? 'application/json',
          'Retry-After': String(RETRY_AFTER_SECONDS),
        },
        body: JSON.stringify(THROTTLED.body),
      }),
    minWaitMs: RETRY_AFTER_SECONDS * 1000,
  },
  {
    name: 'answered 503 without Retry-After',
    answer: (route) => route.fulfill({ status: 503 }),
    minWaitMs: 5_000,
  },
  {
    name: 'cut by the network',
    answer: (route) => route.abort('connectionfailed'),
    minWaitMs: 5_000,
  },
];

/** What stands between the page and Platform until {@link Interruption.end}. */
interface Interruption {
  /** From now on every call reaches Platform. */
  readonly end: () => void;
  /** When each refresh was sent, those that reached Platform included, in ms. */
  readonly refreshesSentAt: readonly number[];
  /** The paths of the reads answered 401. */
  readonly refusedReads: ReadonlySet<string>;
}

/**
 * Gives every refresh `noVerdict`. With `refuseReads`, every read of the page is answered 401 too,
 * which is how a token that Platform no longer accepts looks to an open page.
 */
async function interrupt(
  page: Page,
  noVerdict: NoVerdict,
  { refuseReads }: { refuseReads: boolean },
): Promise<Interruption> {
  let isOver = false;
  const refreshesSentAt: number[] = [];
  const refusedReads = new Set<string>();

  await page.route(`**${API_PREFIX}**`, async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === REFRESH_PATH) {
      refreshesSentAt.push(performance.now());
      await (isOver ? route.continue() : noVerdict.answer(route));
      return;
    }
    const isRead = request.method() === 'GET' && request.resourceType() === 'fetch';
    if (!isOver && refuseReads && isRead) {
      refusedReads.add(pathname);
      await route.fulfill({ status: 401 });
      return;
    }
    await route.continue();
  });

  return {
    end: () => {
      isOver = true;
    },
    refreshesSentAt,
    refusedReads,
  };
}

/** The paths the page's main frame visits from now on. */
function recordVisits(page: Page): readonly string[] {
  const visited: string[] = [];
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) visited.push(new URL(frame.url()).pathname);
  });
  return visited;
}

/** The shortest time between two refreshes, or `Infinity` with fewer than two. */
function shortestGap(sentAt: readonly number[]): number {
  return Math.min(...sentAt.slice(1).map((at, i) => at - (sentAt[i] ?? 0)));
}

test.describe('Session renewal (full stack, stubbed refreshes)', () => {
  test.skip(!SHOULD_RUN, 'requires E2E_FULL_STACK=true and docker-compose.full.yml');

  for (const noVerdict of NO_VERDICTS) {
    test(`a reload whose refresh is ${noVerdict.name} waits and lands on its page`, async ({
      demoAdminPage: page,
    }) => {
      test.setTimeout(TEST_BUDGET);
      await page.goto('/admin/users');
      await waitForAppReady(page);
      const visited = recordVisits(page);
      const interruption = await interrupt(page, noVerdict, { refuseReads: false });

      await page.reload();

      const notice = page.getByTestId('session-renewal-notice');
      await expect(notice).toHaveAttribute('data-notice-code', 'session-renewal-waiting');
      await expect(page.getByTestId('session-renewal-sign-in')).toBeVisible();

      interruption.end();
      await expect(page.getByTestId('user-menu-trigger')).toBeVisible({
        timeout: RECOVERY_TIMEOUT,
      });
      await expect(notice).toHaveCount(0);
      await expect(page).toHaveURL(/\/admin\/users$/);

      expect(visited).not.toContain('/login');
      expect(interruption.refreshesSentAt.length).toBeGreaterThanOrEqual(2);
      expect(shortestGap(interruption.refreshesSentAt)).toBeGreaterThanOrEqual(noVerdict.minWaitMs);
    });

    test(`an open page whose refresh is ${noVerdict.name} stays, shows the notice and loses it`, async ({
      demoAdminPage: page,
    }) => {
      test.setTimeout(TEST_BUDGET);
      await page.goto('/admin/users');
      await waitForAppReady(page);
      const teamsLink = page.getByTestId('sidebar-link-teams');
      if (!(await teamsLink.isVisible())) await page.getByTestId('sidebar-group-people').click();
      await expect(teamsLink).toBeVisible();
      const visited = recordVisits(page);
      const interruption = await interrupt(page, noVerdict, { refuseReads: true });

      // Opening another page reads its data, which is what asks for the refresh.
      await teamsLink.click();

      const notice = page.getByTestId('session-renewal-notice');
      await expect(notice).toHaveAttribute('data-notice-code', 'session-renewal-waiting');
      await expect(page.getByTestId('user-menu-trigger')).toBeVisible();
      await expect(page.locator('[data-session-restoring]')).toHaveCount(0);
      await expect(page).toHaveURL(/\/admin\/teams$/);

      // The page reads its data again once the session is renewed.
      const readAgain = page.waitForResponse(
        (response) =>
          response.status() === 200 &&
          interruption.refusedReads.has(new URL(response.url()).pathname),
        { timeout: RECOVERY_TIMEOUT },
      );
      interruption.end();
      await readAgain;
      await expect(notice).toHaveCount(0);
      await expect(page).toHaveURL(/\/admin\/teams$/);

      expect(visited).not.toContain('/login');
      expect(shortestGap(interruption.refreshesSentAt)).toBeGreaterThanOrEqual(noVerdict.minWaitMs);
    });
  }
});

const TEAMS_PATH = '/api/v1/admin/teams';
const USERS_PATH = '/api/v1/admin/users';

/** The text of an action that got no answer offline, in every locale the console ships. */
const OFFLINE_TEXTS = ['en-US', 'es-419', 'pt-BR'].map(
  (locale) =>
    (
      JSON.parse(
        readFileSync(resolve(process.cwd(), `public/locales/${locale}/common.json`), 'utf-8'),
      ) as { session: { renewal: { requestOffline: string } } }
    ).session.renewal.requestOffline,
);

interface OfflineAction {
  readonly name: string;
  /** Whether the request is held unanswered, instead of failing at once as an offline one does. */
  readonly isHeld: boolean;
  /** When the action fails on screen, counted from the click. */
  readonly failsAfterMs: number;
  readonly failsBeforeMs: number;
}

const OFFLINE_ACTIONS: readonly OfflineAction[] = [
  { name: 'the network refuses', isHeld: false, failsAfterMs: 0, failsBeforeMs: 5_000 },
  // The console's own limit is 10 s; the rest is for a slow machine.
  { name: 'nobody answers', isHeld: true, failsAfterMs: 9_500, failsBeforeMs: 13_000 },
];

test.describe('An action pressed offline (full stack)', () => {
  test.skip(!SHOULD_RUN, 'requires E2E_FULL_STACK=true and docker-compose.full.yml');

  for (const action of OFFLINE_ACTIONS) {
    test(`an action that ${action.name} fails on screen and is not sent later`, async ({
      demoAdminPage: page,
    }) => {
      test.setTimeout(TEST_BUDGET);
      const teamName = `e2e-offline-${Date.now()}`;
      await page.goto('/admin/teams');
      await waitForAppReady(page);
      await page.getByTestId('teams-create-btn').click();
      await page.getByTestId('team-form-name').fill(teamName);

      let sent = 0;
      page.on('request', (request) => {
        if (request.method() === 'POST' && new URL(request.url()).pathname === TEAMS_PATH)
          sent += 1;
      });
      const held: Route[] = [];
      if (action.isHeld) {
        await page.route(`**${TEAMS_PATH}`, async (route) => {
          if (route.request().method() === 'POST') held.push(route);
          else await route.continue();
        });
      }

      await page.context().setOffline(true);
      expect(await page.evaluate(() => navigator.onLine)).toBe(false);
      const pressedAt = performance.now();
      await page.getByTestId('team-form-submit').click();

      const failure = page.locator('[data-sonner-toast][data-type="error"] [data-title]');
      await expect(failure).toBeVisible({ timeout: action.failsBeforeMs });
      expect(performance.now() - pressedAt).toBeGreaterThanOrEqual(action.failsAfterMs);
      expect(OFFLINE_TEXTS).toContain((await failure.innerText()).trim());
      await expect(page.getByTestId('team-form-name')).toHaveValue(teamName);
      expect(sent).toBe(1);
      expect(held).toHaveLength(action.isHeld ? 1 : 0);

      await page.context().setOffline(false);
      expect(await page.evaluate(() => navigator.onLine)).toBe(true);
      // The console gave the held request up, so letting it go now must reach nobody.
      for (const route of held) await route.continue();

      // A read that starts after the network returned: an action kept for later would go before it.
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('team-form-name')).toBeHidden();
      const usersRead = page.waitForResponse(
        (response) => response.status() === 200 && new URL(response.url()).pathname === USERS_PATH,
      );
      await page.getByTestId('sidebar-link-users').click();
      await usersRead;
      expect(sent).toBe(1);

      // Platform's own list has the last word.
      const teamsRead = page.waitForResponse(
        (response) =>
          response.request().method() === 'GET' &&
          response.status() === 200 &&
          new URL(response.url()).pathname === TEAMS_PATH,
      );
      await page.goto('/admin/teams');
      const { items } = (await (await teamsRead).json()) as { items: { name: string }[] };
      expect(items.map((team) => team.name)).not.toContain(teamName);
      expect(sent).toBe(1);
    });
  }
});
