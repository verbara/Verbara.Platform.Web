import { useQuery } from '@tanstack/react-query';
import { customFetch } from '@/core/api/client';
import type { components } from '@/core/api/generated/openapi';

/** What the transfer dialogs list. The admin `QueueDto` and agent rows stay on the admin routes. */
export type TransferTargetQueue = components['schemas']['TransferTargetQueueDto'];
export type TransferTargetAgent = components['schemas']['TransferTargetAgentDto'];

/** The page size the transfer dialogs read; a longer list is reached by `search`. */
const DEFAULT_PAGE_SIZE = 100;

/** The first page, large enough to pick from; a longer list is reached by `search`. */
function targetParams(term: string, pageSize: number): Record<string, string> {
  const search = term.trim();
  const page = { page: '1', pageSize: String(pageSize) };
  return search === '' ? page : { search, ...page };
}

/** The default page keeps the dialogs' key; another page size is a cache entry of its own. */
function targetKey(kind: 'queues' | 'agents', term: string, pageSize: number) {
  return pageSize === DEFAULT_PAGE_SIZE
    ? ['transfer-targets', kind, term]
    : ['transfer-targets', kind, term, pageSize];
}

/** The queues the actor may transfer to, active ones matching `term`, ordered by the server. */
export function useTransferTargetQueues(
  term: string,
  enabled: boolean,
  pageSize = DEFAULT_PAGE_SIZE,
) {
  return useQuery({
    queryKey: targetKey('queues', term, pageSize),
    queryFn: async () => {
      const result = await customFetch<
        components['schemas']['PagedResultOfTransferTargetQueueDto']
      >({
        url: '/api/v1/transfer-targets/queues',
        method: 'GET',
        params: targetParams(term, pageSize),
      });
      return result.items;
    },
    enabled,
  });
}

/** The agents the actor may transfer to, without the actor, matching `term`. */
export function useTransferTargetAgents(
  term: string,
  enabled: boolean,
  pageSize = DEFAULT_PAGE_SIZE,
) {
  return useQuery({
    queryKey: targetKey('agents', term, pageSize),
    queryFn: async () => {
      const result = await customFetch<
        components['schemas']['PagedResultOfTransferTargetAgentDto']
      >({
        url: '/api/v1/transfer-targets/agents',
        method: 'GET',
        params: targetParams(term, pageSize),
      });
      return result.items;
    },
    enabled,
  });
}
