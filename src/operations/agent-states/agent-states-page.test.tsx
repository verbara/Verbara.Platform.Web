/**
 * The Agent States page reads the agent roster (change supervisors-read-the-agent-roster, Web #638).
 * Real hooks and `customFetch`, msw answering; the hub is mocked at `@/core/realtime` so a test can
 * deliver `OnAgentStateChanged` and see every hub call the page makes.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { server } from '@/test/msw-server';
import { createLocaleI18n } from '@/test/locale-i18n';
import { useAuthStore } from '@/core/auth/auth-store';
import { useRealtimeStore } from '@/core/stores/realtime-store';
import type { components } from '@/core/api/generated/openapi';

type RosterItem = components['schemas']['AgentRosterItemDto'];

const hub = vi.hoisted(() => ({
  handlers: new Map<string, (payload: unknown) => void>(),
  invocations: [] as { method: string; args: unknown[] }[],
}));

vi.mock('@/core/realtime', () => ({
  invokeHub: vi.fn((method: string, ...args: unknown[]) => {
    hub.invocations.push({ method, args });
    return Promise.resolve();
  }),
  onHubEvent: vi.fn((method: string, handler: (payload: unknown) => void) => {
    hub.handlers.set(method, handler);
    return () => hub.handlers.delete(method);
  }),
}));

// The "since" cell shows exactly the time it was given, so a test reads which time the page used.
vi.mock('@/core/i18n/use-format', () => ({
  useFormatDate: () => ({ formatRelative: (d: string | Date) => `since ${String(d)}` }),
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import AgentStatesPage from './agent-states-page';

const DEMO_AGENT = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const NEW_AGENT = '0f9e8d7c6b5a49382716f5e4d3c2b1a0';
const FIRST_CHANGE = '2026-12-10T10:00:00Z';
const SECOND_CHANGE = '2026-12-10T10:05:00Z';
const HEARTBEAT = '2026-12-10T09:59:58Z';

const demoAgent: RosterItem = {
  id: DEMO_AGENT,
  displayName: 'Demo Agent',
  state: 'Available',
  stateChangedAt: FIRST_CHANGE,
  teamId: 'team-1',
  teamName: 'Support Team',
  canAcceptWork: true,
};

const unchangedAgent: RosterItem = {
  id: NEW_AGENT,
  displayName: 'Nuevo Agente',
  state: 'Offline',
  stateChangedAt: null,
  teamId: null,
  teamName: null,
  canAcceptWork: false,
};

function rosterPage(items: RosterItem[]): components['schemas']['PagedResultOfAgentRosterItemDto'] {
  return {
    items,
    totalCount: items.length,
    page: 1,
    pageSize: 200,
    totalPages: 1,
    hasNextPage: false,
    hasPreviousPage: false,
  };
}

let requests: string[];
let answerRoster: () => Response;

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400);
  hub.handlers.clear();
  hub.invocations.length = 0;
  requests = [];
  answerRoster = () => HttpResponse.json(rosterPage([demoAgent, unchangedAgent]));
  useAuthStore.setState({ permissions: ['contacts:conversation:monitor'] });
  useRealtimeStore.setState({ connectionState: 'connected', agentPresences: {} });
  server.use(
    http.get('/api/v1/roster/agents', ({ request }) => {
      requests.push(new URL(request.url).pathname);
      return answerRoster();
    }),
    // A supervisor gets 403 here in production (Web #638).
    http.get('/api/v1/admin/agents', ({ request }) => {
      requests.push(new URL(request.url).pathname);
      return HttpResponse.json({ error: 'forbidden' }, { status: 403 });
    }),
  );
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  vi.restoreAllMocks();
  useRealtimeStore.setState({ connectionState: 'disconnected', agentPresences: {} });
});

async function renderPage() {
  const i18n = await createLocaleI18n('en-US');
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <AgentStatesPage />
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>,
  );
  return queryClient;
}

describe('AgentStatesPage', () => {
  it('AgentStatesPage_ShouldListTheRoster_WhenTheAdminRouteIsRefused', async () => {
    await renderPage();

    expect(await screen.findByTestId(`agent-name-${DEMO_AGENT}`)).toHaveTextContent('Demo Agent');
    expect(screen.getByTestId(`agent-team-${DEMO_AGENT}`)).toHaveTextContent('Support Team');
    expect(screen.getByTestId(`agent-state-${DEMO_AGENT}`)).toHaveAttribute(
      'data-state',
      'Available',
    );
    expect(screen.getByTestId(`agent-since-${DEMO_AGENT}`)).toHaveTextContent(
      `since ${FIRST_CHANGE}`,
    );
    // An unknown change time is a dash, never the creation time.
    expect(screen.getByTestId(`agent-since-${NEW_AGENT}`)).toHaveTextContent(/^—$/);
  });

  it('AgentStatesPage_ShouldShowTheRosterStateAndSince_WhenAnAgentChangesState', async () => {
    let read = 0;
    answerRoster = () => {
      read += 1;
      return HttpResponse.json(
        rosterPage([
          read === 1 ? demoAgent : { ...demoAgent, state: 'Break', stateChangedAt: SECOND_CHANGE },
        ]),
      );
    };
    // A presence snapshot whose state and heartbeat differ from both roster reads.
    useRealtimeStore.setState({
      agentPresences: {
        [DEMO_AGENT]: { agentId: DEMO_AGENT, state: 'busy', lastHeartbeat: HEARTBEAT },
      },
    });
    await renderPage();
    await screen.findByTestId(`agent-name-${DEMO_AGENT}`);

    const onStateChanged = hub.handlers.get('OnAgentStateChanged');
    expect(onStateChanged).toBeDefined();
    act(() =>
      onStateChanged?.({
        agentId: DEMO_AGENT,
        previousState: 'Available',
        newState: 'Break',
        changedAt: SECOND_CHANGE,
        tenantId: 'tenant-1',
      }),
    );

    await waitFor(() =>
      expect(screen.getByTestId(`agent-state-${DEMO_AGENT}`)).toHaveAttribute(
        'data-state',
        'Break',
      ),
    );
    expect(screen.getByTestId(`agent-since-${DEMO_AGENT}`)).toHaveTextContent(
      `since ${SECOND_CHANGE}`,
    );
    expect(read).toBe(2);
  });

  it('AgentStatesPage_ShouldNotReadTheAdminRouteNorSubscribePresence_WhenOpened', async () => {
    await renderPage();
    await screen.findByTestId(`agent-name-${DEMO_AGENT}`);

    expect(requests).not.toContain('/api/v1/admin/agents');
    expect(requests).toContain('/api/v1/roster/agents');
    expect(hub.invocations.map((i) => i.method)).not.toContain('SubscribeToAgentPresenceAsync');
  });

  it('AgentStatesPage_ShouldShowThePlatformTooOldError_WhenTheRosterAnswers404', async () => {
    answerRoster = () => new HttpResponse(null, { status: 404 });
    await renderPage();

    const error = await screen.findByTestId('agent-states-error');
    expect(error).toHaveAttribute('data-error-kind', 'platform-too-old');
    expect(error).toHaveTextContent('2.45.0');
    expect(screen.queryByTestId('agent-states-retry')).not.toBeInTheDocument();
    expect(document.querySelectorAll('[data-virtual-row]')).toHaveLength(0);
    expect(screen.queryByText('No agents found.')).not.toBeInTheDocument();
    expect(requests.filter((p) => p === '/api/v1/roster/agents')).toHaveLength(1);
  });

  it('AgentStatesPage_ShouldShowAFailureWithARetry_WhenTheRosterAnswers500', async () => {
    answerRoster = () => new HttpResponse(null, { status: 500 });
    await renderPage();

    const error = await screen.findByTestId('agent-states-error');
    expect(error).toHaveAttribute('data-error-kind', 'failed');
    expect(document.querySelectorAll('[data-virtual-row]')).toHaveLength(0);
    expect(screen.queryByText('No agents found.')).not.toBeInTheDocument();

    answerRoster = () => HttpResponse.json(rosterPage([demoAgent]));
    fireEvent.click(within(error).getByTestId('agent-states-retry'));
    expect(await screen.findByTestId(`agent-name-${DEMO_AGENT}`)).toBeInTheDocument();
    expect(requests.filter((p) => p === '/api/v1/roster/agents')).toHaveLength(2);
    expect(screen.queryByTestId('agent-states-error')).not.toBeInTheDocument();
  });

  it('AgentStatesPage_ShouldOfferNoControl_WhenAnAdminOpensIt', async () => {
    // An admin can read both routes: the old page rendered a selector and a menu on every row.
    useAuthStore.setState({ permissions: ['contacts:conversation:monitor', 'users:user:manage'] });
    server.use(
      http.get('/api/v1/admin/agents', () =>
        HttpResponse.json({
          items: [
            {
              agentId: DEMO_AGENT,
              displayName: 'Demo Agent',
              state: 'Available',
              createdAt: FIRST_CHANGE,
            },
          ],
          totalCount: 1,
          page: 1,
          pageSize: 100,
        }),
      ),
    );
    await renderPage();

    await waitFor(() =>
      expect(document.querySelectorAll('[data-virtual-row]').length).toBeGreaterThan(0),
    );
    for (const row of document.querySelectorAll<HTMLElement>('[data-virtual-row]')) {
      expect(within(row).queryByRole('combobox')).not.toBeInTheDocument();
      expect(within(row).queryByRole('button')).not.toBeInTheDocument();
      expect(within(row).getAllByRole('cell')).toHaveLength(4);
    }
    expect(screen.queryByRole('columnheader', { name: 'Conversations' })).not.toBeInTheDocument();
  });
});
