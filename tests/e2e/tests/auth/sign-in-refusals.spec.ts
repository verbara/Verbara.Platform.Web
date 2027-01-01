import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page, Response, Route } from '@playwright/test';
import { test, expect } from '@playwright/test';

/**
 * Sign-in refusals say what happened (change `sign-in-refusals-say-what-happened`, task 3.2), and the
 * sign-in and password-recovery forms ask to wait on a 429 (change
 * `console-waits-when-sign-in-is-limited`).
 *
 * The refusals are answered by routes this spec installs, with the status, headers and `error` code
 * of the host change's frozen fixtures copied verbatim, or with the captured 429 of
 * `anonymous-auth-throttled.v1.json` and a `Retry-After` of the test's own, so the console's mapping is exercised
 * whatever tenant state the lab holds. Every assertion reads `data-*` attributes only, so it holds
 * in every locale.
 *
 * Requires the console served at the suite's `baseURL` (the lab stack from
 * `docker/docker-compose.full.yml`). Run with
 * `E2E_FULL_STACK=true npm run e2e -- tests/auth/sign-in-refusals.spec.ts`.
 */

const SHOULD_RUN = process.env.E2E_FULL_STACK === 'true';

const LOGIN_PATH = '/api/v1/auth/login';
const MFA_VERIFY_PATH = '/api/v1/auth/mfa/verify';
const API_KEY_LOGIN_PATH = '/api/v1/auth/login/apikey';
const FORGOT_PATH = '/api/v1/auth/forgot-password';
const RESET_PATH = '/api/v1/auth/reset-password';

/** A page load and one or two stubbed round trips; the budget covers a cold console bundle. */
const TEST_BUDGET = 45_000;

/**
 * How long the MFA step may take to give way to the sign-in form after a spent challenge: the
 * console keeps the refusal on screen for about 3 s before it clears the challenge. A bound for
 * `expect`, never a sleep.
 */
const RETURN_TO_SIGN_IN_TIMEOUT = 10_000;

/** Throwaway credentials: every answer below comes from a stubbed route, never from Platform. */
const ACCOUNT = { email: 'e2e-refusal@example.test', password: 'E2e-Refusal-Pass-1!' };

// sign-in-refusal-codes.v1.json `tenantSuspended` (status, headers, body.error).
const TENANT_SUSPENDED = {
  status: 403,
  headers: { 'Content-Type': 'application/json' },
  body: { error: 'tenant-suspended' },
} as const;

// mfa-verify-refusals.v1.json `exhausted` (status, headers, body.error).
const MFA_CHALLENGE_EXHAUSTED = {
  status: 401,
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: { error: 'mfa-challenge-exhausted' },
} as const;

/**
 * The MFA challenge a password sign-in answers for an account with MFA enrolled. Not part of the
 * host change's fixtures: it is the existing, unchanged sign-in wire, shaped as the login page reads
 * it (`requiresMfa` + `mfaToken`).
 */
const MFA_CHALLENGE = {
  status: 200,
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: { requiresMfa: true, mfaToken: 'e2e-mfa-challenge-token' },
} as const;

// anonymous-auth-throttled.v1.json `throttled` (status, Content-Type, body), with a short wait.
const CAPTURED_429 = (
  JSON.parse(
    readFileSync(
      resolve(process.cwd(), 'tests/fixtures/contracts/anonymous-auth-throttled.v1.json'),
      'utf-8',
    ),
  ) as { throttled: { status: number; headers: Record<string, string>; body: unknown } }
).throttled;
const ASKED_TO_WAIT: Stub = {
  status: CAPTURED_429.status,
  headers: {
    'Content-Type': CAPTURED_429.headers['Content-Type'] ?? 'application/json',
    'Retry-After': '2',
  },
  body: CAPTURED_429.body,
};

type Stub = { status: number; headers: Record<string, string>; body: unknown };

function isPost(response: Response, path: string): boolean {
  return response.request().method() === 'POST' && new URL(response.url()).pathname === path;
}

/** Answers POSTs to `path` with `stub`; any other method goes on to the server. */
async function stubPost(page: Page, path: string, stub: Stub): Promise<void> {
  await page.route(`**${path}`, async (route: Route) => {
    if (route.request().method() !== 'POST') {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: stub.status,
      headers: stub.headers,
      body: JSON.stringify(stub.body),
    });
  });
}

/** Fills the password form and submits it, fenced on the sign-in response. */
async function submitPasswordSignIn(page: Page): Promise<Response> {
  await page.getByTestId('login-email').fill(ACCOUNT.email);
  await page.getByTestId('login-password').fill(ACCOUNT.password);

  const signIn = page.waitForResponse((response) => isPost(response, LOGIN_PATH));
  await page.getByTestId('login-submit').click();
  return signIn;
}

test.describe('Sign-in refusals (full stack, stubbed refusals)', () => {
  test.skip(!SHOULD_RUN, 'requires E2E_FULL_STACK=true and docker-compose.full.yml');

  test('a sign-in answered 403 tenant-suspended shows the tenant-suspended message and stays on the login page', async ({
    page,
  }) => {
    test.setTimeout(TEST_BUDGET);
    await stubPost(page, LOGIN_PATH, TENANT_SUSPENDED);

    await page.goto('/login');
    const refused = await submitPasswordSignIn(page);
    expect(refused.status()).toBe(TENANT_SUSPENDED.status);

    await expect(page.getByTestId('login-error')).toHaveAttribute(
      'data-error-code',
      'tenant-suspended',
    );
    await expect(page).toHaveURL(/\/login/);
  });

  test('an MFA verify answered 401 mfa-challenge-exhausted shows the challenge-exhausted message and returns to the sign-in form', async ({
    page,
  }) => {
    test.setTimeout(TEST_BUDGET);
    await stubPost(page, LOGIN_PATH, MFA_CHALLENGE);
    await stubPost(page, MFA_VERIFY_PATH, MFA_CHALLENGE_EXHAUSTED);

    await page.goto('/login');
    const challenged = await submitPasswordSignIn(page);
    expect(challenged.status()).toBe(MFA_CHALLENGE.status);
    await expect(page.getByTestId('login-mfa-section')).toBeVisible();

    // The sixth digit submits the code.
    const verify = page.waitForResponse((response) => isPost(response, MFA_VERIFY_PATH));
    for (const [i, digit] of ['1', '2', '3', '4', '5', '6'].entries()) {
      await page.getByTestId(`login-mfa-digit-${i}`).fill(digit);
    }
    expect((await verify).status()).toBe(MFA_CHALLENGE_EXHAUSTED.status);

    await expect(page.getByTestId('login-mfa-error')).toHaveAttribute(
      'data-error-code',
      'challenge-exhausted',
    );

    await expect(page.getByTestId('login-mfa-section')).toBeHidden({
      timeout: RETURN_TO_SIGN_IN_TIMEOUT,
    });
    await expect(page.getByTestId('login-email')).toBeVisible();
    await expect(page.getByTestId('login-submit')).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test('a password sign-in answered 429 asks to wait and keeps what the user typed', async ({
    page,
  }) => {
    test.setTimeout(TEST_BUDGET);
    await stubPost(page, LOGIN_PATH, ASKED_TO_WAIT);

    await page.goto('/login');
    expect((await submitPasswordSignIn(page)).status()).toBe(ASKED_TO_WAIT.status);

    await expect(page.getByTestId('login-error')).toHaveAttribute(
      'data-error-code',
      'rate-limited',
    );
    await expect(page.getByTestId('login-email')).toHaveValue(ACCOUNT.email);
    await expect(page.getByTestId('login-password')).toHaveValue(ACCOUNT.password);
    await expect(page.getByTestId('login-submit')).toBeEnabled();
    await expect(page).toHaveURL(/\/login/);
  });

  test('an API-key sign-in answered 429 asks to wait and keeps the key', async ({ page }) => {
    test.setTimeout(TEST_BUDGET);
    await stubPost(page, API_KEY_LOGIN_PATH, ASKED_TO_WAIT);

    await page.goto('/login');
    await page.getByTestId('login-apikey-toggle').click();
    await page.getByTestId('login-apikey-input').fill('e2e-throwaway-key');
    const refused = page.waitForResponse((response) => isPost(response, API_KEY_LOGIN_PATH));
    await page.getByTestId('login-apikey-submit').click();
    expect((await refused).status()).toBe(ASKED_TO_WAIT.status);

    await expect(page.getByTestId('login-error')).toHaveAttribute(
      'data-error-code',
      'rate-limited',
    );
    await expect(page.getByTestId('login-apikey-input')).toHaveValue('e2e-throwaway-key');
    await expect(page).toHaveURL(/\/login/);
  });

  test('a forgot-password request answered 429 asks to wait and does not confirm', async ({
    page,
  }) => {
    test.setTimeout(TEST_BUDGET);
    await stubPost(page, FORGOT_PATH, ASKED_TO_WAIT);

    await page.goto('/forgot-password');
    await page.getByTestId('forgot-tenant').fill('demo');
    await page.getByTestId('forgot-email').fill(ACCOUNT.email);
    const refused = page.waitForResponse((response) => isPost(response, FORGOT_PATH));
    await page.getByTestId('forgot-submit').click();
    expect((await refused).status()).toBe(ASKED_TO_WAIT.status);

    await expect(page.getByTestId('forgot-error')).toHaveAttribute(
      'data-error-code',
      'rate-limited',
    );
    await expect(page.getByTestId('forgot-sent')).toHaveCount(0);
    await expect(page.getByTestId('forgot-tenant')).toHaveValue('demo');
    await expect(page.getByTestId('forgot-email')).toHaveValue(ACCOUNT.email);
  });

  test('a password reset answered 429 asks to wait and keeps both passwords', async ({ page }) => {
    test.setTimeout(TEST_BUDGET);
    await stubPost(page, RESET_PATH, ASKED_TO_WAIT);

    await page.goto('/reset-password?token=e2e-throwaway-token');
    await page.getByTestId('reset-new-password').fill(ACCOUNT.password);
    await page.getByTestId('reset-confirm-password').fill(ACCOUNT.password);
    const refused = page.waitForResponse((response) => isPost(response, RESET_PATH));
    await page.getByTestId('reset-submit').click();
    expect((await refused).status()).toBe(ASKED_TO_WAIT.status);

    await expect(page.getByTestId('reset-error')).toHaveAttribute(
      'data-error-code',
      'reset-rate-limited',
    );
    await expect(page.getByTestId('reset-new-password')).toHaveValue(ACCOUNT.password);
    await expect(page.getByTestId('reset-confirm-password')).toHaveValue(ACCOUNT.password);
    await expect(page).toHaveURL(/\/reset-password/);
  });
});
