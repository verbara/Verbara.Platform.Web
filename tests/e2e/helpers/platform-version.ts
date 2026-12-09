import { test } from '@playwright/test';

/**
 * The Platform release of the stack under test: the Playwright workflow sets `PLATFORM_VERSION` to the
 * release it starts (tests/e2e/stack/up.sh). Unset (a stack someone else started), nothing skips.
 */
const STACK_PLATFORM = process.env.PLATFORM_VERSION;

function parts(version: string): number[] {
  return version
    .replace(/^v/, '')
    .split(/[.-]/)
    .slice(0, 3)
    .map((part) => Number.parseInt(part, 10) || 0);
}

/** Whether `version` is the same release as `floor` or an older one. */
export function isAtOrBefore(version: string, floor: string): boolean {
  const [a, b] = [parts(version), parts(floor)];
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return (a[i] ?? 0) < (b[i] ?? 0);
  }
  return true;
}

/**
 * Skips the calling test when the stack runs `lastWithout` or an older Platform: the behaviour it
 * tests shipped after that release. The test runs again once the workflow's `PLATFORM_VERSION` moves
 * past it.
 */
export function skipOnPlatformUpTo(lastWithout: string, what: string): void {
  test.skip(
    STACK_PLATFORM !== undefined && isAtOrBefore(STACK_PLATFORM, lastWithout),
    `needs a Platform release after ${lastWithout} (the stack runs ${STACK_PLATFORM}): ${what}`,
  );
}
