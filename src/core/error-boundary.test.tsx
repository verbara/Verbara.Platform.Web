/**
 * The fallback's "Go home" button sits on the brand fill with the brand foreground. Its hover fill is
 * `--color-brand-hover`, which keeps AA contrast with that foreground (pinned in
 * `branding/brand-theme.test.ts`); `--color-brand-dark` under the dark default foreground drops to 3.26:1
 * (Web #637).
 */
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from './error-boundary';

function Thrower(): never {
  throw new Error('boom');
}

let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  // React logs the caught render error; keep the test output quiet.
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  consoleError.mockRestore();
});

describe('ErrorBoundary', () => {
  it('ErrorBoundary_ShouldHoverWithTheBrandHoverFill_WhenTheFallbackShows', () => {
    render(
      <ErrorBoundary>
        <Thrower />
      </ErrorBoundary>,
    );

    const classes = screen.getByRole('button').className.split(/\s+/);
    expect(classes).toContain('bg-brand');
    expect(classes).toContain('text-brand-foreground');
    expect(classes).toContain('hover:bg-brand-hover');
    expect(classes).not.toContain('hover:bg-brand-dark');
  });

  it('ErrorBoundary_ShouldRenderItsChildren_WhenNothingThrows', () => {
    render(
      <ErrorBoundary>
        <p>fine</p>
      </ErrorBoundary>,
    );

    expect(screen.getByText('fine')).toBeInTheDocument();
  });
});
