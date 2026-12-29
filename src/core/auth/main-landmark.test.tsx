import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ComponentType } from 'react';
import UnauthorizedPage from '@/pages/unauthorized';
import { createLocaleI18n } from '@/test/locale-i18n';
import { ForgotPasswordPage } from './forgot-password-page';
import { LoginPage } from './login-page';
import { ResetPasswordPage } from './reset-password-page';
import SetupPage from './setup-page';

/** Every page the router mounts outside `AppShell`, which brings its own `main`. */
const PAGES: [name: string, entry: string, page: ComponentType][] = [
  ['login', '/login', LoginPage],
  ['forgot-password', '/forgot-password', ForgotPasswordPage],
  ['reset-password', '/reset-password?token=abc123', ResetPasswordPage],
  ['reset-password without a token', '/reset-password', ResetPasswordPage],
  ['setup', '/setup', SetupPage],
  ['unauthorized', '/unauthorized', UnauthorizedPage],
];

describe('Pages outside the console shell', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 404 })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(PAGES)('Page_ShouldHoldItsContentInOneMainLandmark_WhenItIs %s', async (...row) => {
    const [, entry, Page] = row;
    const i18n = await createLocaleI18n('en-US');
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <MemoryRouter initialEntries={[entry]}>
            <Page />
          </MemoryRouter>
        </I18nextProvider>
      </QueryClientProvider>,
    );

    // getByRole throws unless there is exactly one.
    const main = screen.getByRole('main');
    expect(main).not.toBeEmptyDOMElement();
    // The reset page without a token shows only its error, so it has no heading to check.
    for (const heading of screen.queryAllByRole('heading')) expect(main).toContainElement(heading);
  });
});
