import { test } from '@playwright/test';

/**
 * Whether the stack under test runs without a Pro licence. tests/e2e/stack/up.sh sets
 * `E2E_PRO_LICENSE` to `false` when it starts the stack without one (the Playwright workflow does,
 * unless the repository gives it a licence), and to `true` with one. Unset — a stack someone else
 * started — the licence-gated specs run, as they did before the workflow started its own stack.
 */
export const UNLICENSED_STACK = process.env.E2E_PRO_LICENSE === 'false';

/**
 * Skips the calling test, or every test of the calling `describe`, on an unlicensed stack. For the
 * surfaces Platform answers with 402 without a Pro licence (analytics, campaigns and the dialer,
 * reports, skills, CSAT): there they test the licence, not the console.
 */
export function skipWithoutProLicence(): void {
  test.skip(
    UNLICENSED_STACK,
    'needs a Pro licence: the stack runs without one (E2E_PRO_LICENSE=false), and Platform answers this surface with 402',
  );
}
