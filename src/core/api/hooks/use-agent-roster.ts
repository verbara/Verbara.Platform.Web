import { useQuery } from '@tanstack/react-query';
import { customFetch } from '@/core/api/client';
import type { components } from '@/core/api/generated/openapi';
import { useReadRetry } from '@/core/api/read-retry';

/** One agent of the monitoring roster (`GET /api/v1/roster/agents`): the monitoring fields only. */
export type AgentRosterItem = components['schemas']['AgentRosterItemDto'];

/** The page size the hook asks for; Platform clamps it to its own maximum. */
export const ROSTER_PAGE_SIZE = 200;

/** At most this many pages (10 000 agents at 200 a page) before the hook gives up. */
export const ROSTER_MAX_PAGES = 50;

/** The roster has more pages than {@link ROSTER_MAX_PAGES}: the hook fails rather than show part of it. */
export class RosterTooLargeError extends Error {
  constructor() {
    super(`The agent roster has more than ${ROSTER_MAX_PAGES} pages`);
    this.name = 'RosterTooLargeError';
  }
}

/** Reads every page of the roster in order and returns its agents. */
async function readWholeRoster(): Promise<AgentRosterItem[]> {
  const agents: AgentRosterItem[] = [];
  for (let page = 1; page <= ROSTER_MAX_PAGES; page++) {
    const result = await customFetch<components['schemas']['PagedResultOfAgentRosterItemDto']>({
      url: '/api/v1/roster/agents',
      method: 'GET',
      params: { page: String(page), pageSize: String(ROSTER_PAGE_SIZE) },
    });
    agents.push(...result.items);
    if (!result.hasNextPage) return agents;
  }
  throw new RosterTooLargeError();
}

/**
 * The whole agent roster of the caller's tenant (change supervisors-read-the-agent-roster, design D6).
 *
 * The key sits under the `['agents']` prefix, so `useAgentStateStream`'s invalidation on
 * `OnAgentStateChanged` refetches it. A 404 means the connected Platform predates the route and is
 * not retried; a 403 is not retried either.
 */
export function useAgentRoster() {
  const retry = useReadRetry();
  return useQuery({
    queryKey: ['agents', 'roster'],
    queryFn: readWholeRoster,
    retry: (failureCount, error) =>
      !(error instanceof RosterTooLargeError) && retry(failureCount, error),
  });
}
