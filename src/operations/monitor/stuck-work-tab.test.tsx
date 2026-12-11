/**
 * Monitor > Stuck work. The reassign menu reads its targets through the real transfer-target hooks
 * and `customFetch`, with msw answering (change supervisors-read-the-agent-roster, design D11): the
 * admin routes answer 403, as they do for a supervisor, and every request is recorded.
 */
import type { ReactElement } from 'react';
import { render as rtlRender, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { http, HttpResponse } from 'msw';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { server } from '@/test/msw-server';
import type { components } from '@/core/api/generated/openapi';
import type { StuckConversation } from '@/core/api/hooks/use-supervisor';

type TargetQueue = components['schemas']['TransferTargetQueueDto'];
type TargetAgent = components['schemas']['TransferTargetAgentDto'];

const mutate = vi.fn();
const retryMutate = vi.fn();
const closeMutate = vi.fn();
let invalidateQueries: ReturnType<typeof vi.spyOn>;

let stuckData: StuckConversation[] = [];
let targetQueues: TargetQueue[];
let targetAgents: TargetAgent[];
let pageSizes: Record<string, string | null>;
let requests: string[];

vi.mock('@/core/api/hooks/use-supervisor', () => ({
  useStuckConversations: () => ({ data: stuckData }),
  useReassignConversation: () => ({ mutate, isPending: false }),
  useRetryCallback: () => ({ mutate: retryMutate, isPending: false }),
  useCloseDigitalConversation: () => ({ mutate: closeMutate, isPending: false }),
}));

function page<T>(items: T[]) {
  return { items, totalCount: items.length, page: 1, pageSize: 100, hasNextPage: false };
}

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
afterEach(() => server.resetHandlers());

beforeEach(() => {
  requests = [];
  pageSizes = {};
  targetQueues = [{ id: 'q-1', name: 'Support' }];
  targetAgents = [
    { id: 'a-1', displayName: 'Alice', state: 'Available', canAcceptWork: true },
    { id: 'a-off', displayName: 'Bob', state: 'Offline', canAcceptWork: false },
  ];
  const record = (request: Request) => {
    const url = new URL(request.url);
    requests.push(url.pathname);
    pageSizes[url.pathname] = url.searchParams.get('pageSize');
  };
  server.use(
    http.get('/api/v1/transfer-targets/queues', ({ request }) => {
      record(request);
      return HttpResponse.json(page(targetQueues));
    }),
    http.get('/api/v1/transfer-targets/agents', ({ request }) => {
      record(request);
      return HttpResponse.json(page(targetAgents));
    }),
    // A supervisor is refused here in production.
    http.get('/api/v1/admin/*', ({ request }) => {
      record(request);
      return HttpResponse.json({ error: 'forbidden' }, { status: 403 });
    }),
  );
});

function render(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  invalidateQueries = vi.spyOn(queryClient, 'invalidateQueries');
  return rtlRender(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

vi.mock('@/core/i18n/use-format', () => ({
  useFormatDate: () => ({ formatRelative: () => '5 minutes ago' }),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      const table: Record<string, string> = {
        'stuck_work.empty': 'No stuck conversations',
        'stuck_work.escalated': 'Escalated',
        'stuck_work.reassign': 'Reassign',
        'stuck_work.reassign_to_queue': 'Reassign to queue',
        'stuck_work.reassign_to_agent': 'Reassign to agent',
        'stuck_work.retry_callback': 'Retry callback',
        'stuck_work.close': 'Close',
      };
      if (key === 'stuck_work.owned_by_offline') return `Owned by ${String(opts?.name)} (offline)`;
      if (key === 'stuck_work.stuck_for') return `Stuck for ${String(opts?.duration)}`;
      if (key === 'stuck_work.attempts') return `${String(opts?.count)} re-queue attempt(s)`;
      if (key === 'stuck_work.callback_failed')
        return `Callback failed ${String(opts?.count)} time(s)`;
      return table[key] ?? (opts?.defaultValue as string) ?? key;
    },
  }),
}));

import { StuckWorkTab } from './stuck-work-tab';
import { nthCall } from '@/test/defined';

function makeStuck(overrides: Partial<StuckConversation> = {}): StuckConversation {
  return {
    conversationId: 'conv-1',
    channel: 'WhatsApp',
    state: 'Active',
    ownerAgentId: 'a-off',
    ownerAgentName: 'Bob',
    ownerOfflineSince: '2026-06-06T10:00:00Z',
    failoverAttempts: 0,
    escalated: false,
    ...overrides,
  };
}

describe('StuckWorkTab', () => {
  beforeEach(() => {
    mutate.mockReset();
    retryMutate.mockReset();
    closeMutate.mockReset();
    stuckData = [];
  });

  it('StuckWorkTab_ShouldListStuckConversations_WhenPresent', () => {
    stuckData = [
      makeStuck({ conversationId: 'conv-1', ownerAgentName: 'Bob' }),
      makeStuck({ conversationId: 'conv-2', ownerAgentName: 'Carol' }),
    ];
    render(<StuckWorkTab />);
    expect(screen.getAllByTestId('stuck-row')).toHaveLength(2);
    expect(screen.getByText('Owned by Bob (offline)')).toBeInTheDocument();
    expect(screen.getByText('Owned by Carol (offline)')).toBeInTheDocument();
  });

  it('StuckWorkTab_ShouldShowEscalatedBadge_WhenEscalated', () => {
    stuckData = [makeStuck({ escalated: true })];
    render(<StuckWorkTab />);
    expect(screen.getByTestId('stuck-escalated-badge')).toHaveTextContent('Escalated');
  });

  it('StuckWorkTab_ShouldShowEmptyState_WhenNone', () => {
    stuckData = [];
    render(<StuckWorkTab />);
    expect(screen.getByTestId('stuck-empty')).toHaveTextContent('No stuck conversations');
    expect(screen.queryByTestId('stuck-row')).not.toBeInTheDocument();
  });

  it('StuckWorkTab_ShouldCallReassign_WhenReassignToQueueChosen', async () => {
    stuckData = [makeStuck({ conversationId: 'conv-1' })];
    render(<StuckWorkTab />);
    fireEvent.click(screen.getByTestId('reassign-trigger-conv-1'));
    const queueItem = await screen.findByTestId('reassign-queue-q-1');
    fireEvent.click(queueItem);
    await waitFor(() =>
      expect(mutate).toHaveBeenCalledWith({ id: 'conv-1', targetQueueId: 'q-1' }),
    );
  });

  it('StuckWorkTab_ShouldCallReassign_WhenReassignToAgentChosen', async () => {
    stuckData = [makeStuck({ conversationId: 'conv-1' })];
    render(<StuckWorkTab />);
    fireEvent.click(screen.getByTestId('reassign-trigger-conv-1'));
    const agentItem = await screen.findByTestId('reassign-agent-a-1');
    fireEvent.click(agentItem);
    await waitFor(() =>
      expect(mutate).toHaveBeenCalledWith({ id: 'conv-1', targetAgentId: 'a-1' }),
    );
  });

  it('StuckWorkTab_ShouldFilterOfflineAgents_FromReassignTargets', async () => {
    stuckData = [makeStuck({ conversationId: 'conv-1' })];
    render(<StuckWorkTab />);
    fireEvent.click(screen.getByTestId('reassign-trigger-conv-1'));
    await screen.findByTestId('reassign-agent-a-1');
    expect(screen.queryByTestId('reassign-agent-a-off')).not.toBeInTheDocument();
  });

  it('StuckWorkTab_ShouldListTransferTargets_WhenTheAdminRoutesAreRefused', async () => {
    targetQueues = [{ id: 'q-billing', name: 'Billing' }];
    targetAgents = [
      { id: 'a-ana', displayName: 'Ana', state: 'Available', canAcceptWork: true },
      { id: 'a-luis', displayName: 'Luis', state: 'Offline', canAcceptWork: false },
    ];
    stuckData = [makeStuck({ conversationId: 'conv-1' })];
    render(<StuckWorkTab />);
    fireEvent.click(screen.getByTestId('reassign-trigger-conv-1'));

    expect(await screen.findByTestId('reassign-queue-q-billing')).toHaveTextContent('Billing');
    expect(await screen.findByTestId('reassign-agent-a-ana')).toHaveTextContent('Ana');
    expect(screen.queryByTestId('reassign-agent-a-luis')).not.toBeInTheDocument();
    expect(requests).toContain('/api/v1/transfer-targets/queues');
    expect(requests).toContain('/api/v1/transfer-targets/agents');
    expect(requests.filter((p) => p.startsWith('/api/v1/admin/'))).toEqual([]);
  });

  it('StuckWorkTab_ShouldReadTheFirstTwoHundredTargets_WhenTheMenuOpens', async () => {
    stuckData = [makeStuck({ conversationId: 'conv-1' })];
    render(<StuckWorkTab />);
    fireEvent.click(screen.getByTestId('reassign-trigger-conv-1'));

    await screen.findByTestId('reassign-agent-a-1');
    expect(pageSizes['/api/v1/transfer-targets/queues']).toBe('200');
    expect(pageSizes['/api/v1/transfer-targets/agents']).toBe('200');
  });

  it('StuckWorkTab_ShouldRenderVoiceActions_WhenVoiceChannel', () => {
    stuckData = [
      makeStuck({
        conversationId: 'voice-1',
        channel: 'Voice',
        state: 'WrapUp',
        escalated: true,
        failoverAttempts: 3,
      }),
    ];
    render(<StuckWorkTab />);
    expect(screen.getByText(/Callback failed 3 time\(s\)/)).toBeInTheDocument();
    expect(screen.getByTestId('retry-callback-voice-1')).toBeInTheDocument();
    expect(screen.getByTestId('close-stuck-voice-1')).toBeInTheDocument();
    // Voice rows must NOT offer the digital reassign menu.
    expect(screen.queryByTestId('reassign-trigger-voice-1')).not.toBeInTheDocument();
  });

  it('StuckWorkTab_ShouldCallRetryCallback_WhenRetryClicked', () => {
    stuckData = [
      makeStuck({ conversationId: 'voice-1', channel: 'Voice', state: 'WrapUp', escalated: true }),
    ];
    render(<StuckWorkTab />);
    fireEvent.click(screen.getByTestId('retry-callback-voice-1'));
    expect(retryMutate).toHaveBeenCalledWith('voice-1');
  });

  it('StuckWorkTab_ShouldCallClose_WhenCloseClicked', () => {
    stuckData = [
      makeStuck({ conversationId: 'voice-1', channel: 'Voice', state: 'WrapUp', escalated: true }),
    ];
    render(<StuckWorkTab />);
    fireEvent.click(screen.getByTestId('close-stuck-voice-1'));
    expect(closeMutate).toHaveBeenCalledWith(
      { conversationId: 'voice-1' },
      expect.objectContaining({ onSuccess: expect.any(Function) }),
    );
    // The onSuccess drops the stuck list so the closed row vanishes immediately.
    nthCall(closeMutate)[1].onSuccess();
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['supervisor', 'stuck'] });
  });

  it('StuckWorkTab_ShouldStillRenderReassignMenu_WhenDigitalChannel', () => {
    stuckData = [makeStuck({ conversationId: 'conv-1', channel: 'WhatsApp' })];
    render(<StuckWorkTab />);
    expect(screen.getByTestId('reassign-trigger-conv-1')).toBeInTheDocument();
    expect(screen.queryByTestId('retry-callback-conv-1')).not.toBeInTheDocument();
  });
});
