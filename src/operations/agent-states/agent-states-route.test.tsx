/**
 * `/operations/agents` requires `contacts:conversation:monitor`, and the operations sidebar shows its
 * link only to a user who holds it (change supervisors-read-the-agent-roster, design D10). Renders
 * the app's real router, because the route table is what is under test; the shell's chrome is stubbed.
 */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { I18nextProvider } from 'react-i18next';
import { RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '@/core/auth/auth-store';
import { createLocaleI18n } from '@/test/locale-i18n';
import { server } from '@/test/msw-server';

vi.mock('@/core/hooks/use-sse', () => ({ useSSE: vi.fn() }));
vi.mock('@/core/session/session-manager', () => ({ SessionManager: () => null }));
vi.mock('@/core/auth/impersonation-banner', () => ({ ImpersonationBanner: () => null }));
vi.mock('@/core/auth/recovery-codes-banner', () => ({ RecoveryCodesBanner: () => null }));
vi.mock('@/shell/rail', () => ({ Rail: () => null }));
vi.mock('@/shell/command-palette', () => ({ CommandPalette: () => null }));
vi.mock('@/core/voice/use-listen-agent', () => ({ useListenAgent: vi.fn() }));
vi.mock('@/operations/wallboard/wallboard-page', () => ({
  default: () => <div data-testid="wallboard-stub" />,
}));

// The theme store reads `matchMedia` when it is imported, and jsdom does not implement it.
vi.hoisted(() => {
  window.matchMedia ??= (query: string) =>
    ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
});

/** The `agent` role template (`RoleTemplateSeeder.cs`): `reporting:realtime:view`, no monitor. */
const AGENT_PERMISSIONS = [
  'contacts:conversation:handle',
  'contacts:conversation:transfer',
  'contacts:contact:view',
  'reporting:realtime:view',
];

/** The `manager` template's operations permissions; its role claim is `Agent`. */
const MANAGER_PERMISSIONS = [
  'contacts:conversation:handle',
  'contacts:conversation:monitor',
  'contacts:conversation:transfer',
  'reporting:realtime:view',
];

const LAZY_ROUTE = { timeout: 15_000 };

function signIn(role: string, permissions: string[]) {
  useAuthStore
    .getState()
    .setAuth(
      'token',
      Date.now() + 3_600_000,
      { id: 'u-1', email: 'user@example.test', displayName: 'Test User', role },
      'tenant-1',
      permissions,
      {},
    );
}

async function renderAppAt(entry: string) {
  const { router } = await import('@/router');
  await act(() => router.navigate(entry));
  const i18n = await createLocaleI18n('en-US');
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <RouterProvider router={router} />
      </I18nextProvider>
    </QueryClientProvider>,
  );
  return router;
}

beforeAll(() => server.listen({ onUnhandledRequest: 'warn' }));
afterAll(() => server.close());

beforeEach(() => {
  useAuthStore.getState().logout();
  sessionStorage.clear();
  server.use(
    http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })),
    http.get('/api/v1/roster/agents', () =>
      HttpResponse.json({
        items: [
          {
            id: 'a-1',
            displayName: 'Demo Agent',
            state: 'Available',
            stateChangedAt: null,
            teamId: null,
            teamName: null,
            canAcceptWork: true,
          },
        ],
        totalCount: 1,
        page: 1,
        pageSize: 200,
        hasNextPage: false,
      }),
    ),
  );
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  useAuthStore.getState().logout();
});

describe('the /operations/agents route', () => {
  it('route_ShouldRedirect_WhenTheUserHoldsOnlyTheAgentPermissions', async () => {
    signIn('agent', AGENT_PERMISSIONS);

    const router = await renderAppAt('/operations/agents');

    await waitFor(() => expect(router.state.location.pathname).toBe('/unauthorized'), LAZY_ROUTE);
    expect(screen.queryByTestId('agent-states-page')).not.toBeInTheDocument();
  }, 20_000);

  it('sidebar_ShouldHideTheAgentStatesLink_WhenTheUserLacksTheMonitorPermission', async () => {
    signIn('agent', AGENT_PERMISSIONS);

    await renderAppAt('/operations/wallboard');

    expect(await screen.findByTestId('wallboard-stub', {}, LAZY_ROUTE)).toBeInTheDocument();
    expect(screen.getByTestId('sidebar-link-wallboard')).toBeInTheDocument();
    expect(screen.queryByTestId('sidebar-link-agents')).not.toBeInTheDocument();
  }, 20_000);

  it('route_ShouldRenderTheRoster_WhenTheUserIsAManager', async () => {
    signIn('agent', MANAGER_PERMISSIONS);

    const router = await renderAppAt('/operations/agents');

    expect(await screen.findByTestId('agent-states-page', {}, LAZY_ROUTE)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/operations/agents');
    expect(screen.getByTestId('sidebar-link-agents')).toBeInTheDocument();
  }, 20_000);
});
