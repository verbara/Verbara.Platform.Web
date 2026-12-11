/**
 * `useAgentRoster` (change supervisors-read-the-agent-roster, design D6): the whole roster of
 * `GET /api/v1/roster/agents`, read page by page through the real `customFetch`, with msw answering.
 */
import type { ReactNode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { server } from '@/test/msw-server';
import { isApiError } from '@/core/api/api-error';
import type { components } from '@/core/api/generated/openapi';
import { ROSTER_MAX_PAGES, RosterTooLargeError, useAgentRoster } from './use-agent-roster';

type RosterItem = components['schemas']['AgentRosterItemDto'];
type RosterPage = components['schemas']['PagedResultOfAgentRosterItemDto'];

function item(n: number): RosterItem {
  return {
    id: `agent-${n}`,
    displayName: `Agent ${String(n).padStart(3, '0')}`,
    state: 'Available',
    stateChangedAt: null,
    teamId: null,
    teamName: null,
    canAcceptWork: true,
  };
}

/** A roster of `total` agents served in pages of the requested size. */
function pageOf(total: number, url: URL): RosterPage {
  const page = Number(url.searchParams.get('page') ?? '1');
  const pageSize = Number(url.searchParams.get('pageSize') ?? '50');
  const start = (page - 1) * pageSize;
  const items = Array.from({ length: Math.max(0, Math.min(pageSize, total - start)) }, (_, i) =>
    item(start + i + 1),
  );
  return {
    items,
    totalCount: total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
    hasNextPage: start + pageSize < total,
    hasPreviousPage: page > 1,
  };
}

let reads: URL[];

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  reads = [];
});
afterEach(() => server.resetHandlers());

function serve(answer: (url: URL) => Response) {
  server.use(
    http.get('/api/v1/roster/agents', ({ request }) => {
      const url = new URL(request.url);
      reads.push(url);
      return answer(url);
    }),
  );
}

/** A client whose default retries are on, so a test proves the hook turns them off for 404. */
function wrapperWith(qc: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

function client(retry: number | false = false) {
  return new QueryClient({ defaultOptions: { queries: { retry, retryDelay: 0 } } });
}

describe('useAgentRoster', () => {
  it('UseAgentRoster_ShouldCacheUnderTheAgentsPrefix_WhenRead', async () => {
    serve((url) => HttpResponse.json(pageOf(3, url)));
    const qc = client();
    const { result } = renderHook(() => useAgentRoster(), { wrapper: wrapperWith(qc) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(qc.getQueryData(['agents', 'roster'])).toHaveLength(3);
  });

  it('UseAgentRoster_ShouldReadEveryPage_WhenTheTenantHasMoreThanOnePage', async () => {
    serve((url) => HttpResponse.json(pageOf(250, url)));
    const { result } = renderHook(() => useAgentRoster(), { wrapper: wrapperWith(client()) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toHaveLength(250);
    expect(reads.map((u) => [u.searchParams.get('page'), u.searchParams.get('pageSize')])).toEqual([
      ['1', '200'],
      ['2', '200'],
    ]);
  });

  it('UseAgentRoster_ShouldFail_WhenTheRosterIsLongerThanTheCap', async () => {
    // Every page says there is another: the hook stops at the cap and fails, never a partial list.
    serve((url) => HttpResponse.json({ ...pageOf(1, url), items: [item(1)], hasNextPage: true }));
    const { result } = renderHook(() => useAgentRoster(), { wrapper: wrapperWith(client()) });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(RosterTooLargeError);
    expect(reads).toHaveLength(ROSTER_MAX_PAGES);
    expect(ROSTER_MAX_PAGES).toBe(50);
  });

  it('UseAgentRoster_ShouldNotRetry_WhenThePlatformAnswers404', async () => {
    serve(() => new HttpResponse(null, { status: 404 }));
    const { result } = renderHook(() => useAgentRoster(), { wrapper: wrapperWith(client(3)) });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(isApiError(result.current.error) && result.current.error.status).toBe(404);
    expect(reads).toHaveLength(1);
  });

  it('UseAgentRoster_ShouldRetry_WhenThePlatformAnswers500', async () => {
    serve(() => new HttpResponse(null, { status: 500 }));
    const { result } = renderHook(() => useAgentRoster(), { wrapper: wrapperWith(client(1)) });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(reads).toHaveLength(2);
  });
});
