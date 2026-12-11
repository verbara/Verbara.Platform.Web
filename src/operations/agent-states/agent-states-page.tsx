import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { createColumnHelper } from '@tanstack/react-table';
import { PageHeader } from '@/core/ui/page-header';
import { DataTable } from '@/core/ui/data-table';
import { Button } from '@/core/ui/button';
import { useFormatDate } from '@/core/i18n/use-format';
import { isApiError } from '@/core/api/api-error';
import { useAgentRoster, type AgentRosterItem } from '@/core/api/hooks/use-agent-roster';
import { useAgentStateStream } from '@/core/api/hooks/use-agent-state-stream';

/** The first Platform release that serves `GET /api/v1/roster/agents` (design D8). */
export const MINIMUM_PLATFORM_VERSION = '2.45.0';

type RosterState = AgentRosterItem['state'];

/** The badge vocabulary the page draws; the roster's states map onto it below. */
type AgentPresence =
  'available' | 'busy' | 'away' | 'offline' | 'wrap_up' | 'on_break' | 'in_meeting' | 'training';

/** The badge each roster state wears: the roster's PascalCase state, mapped in one place (design D6). */
const presenceOf: Record<RosterState, AgentPresence> = {
  Offline: 'offline',
  Available: 'available',
  Busy: 'busy',
  Break: 'on_break',
  Lunch: 'on_break',
  Training: 'training',
  ACW: 'wrap_up',
  DND: 'away',
};

const stateColors: Record<AgentPresence, string> = {
  available: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400',
  busy: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400',
  away: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',
  offline: 'bg-slate-100 text-slate-600 dark:bg-slate-700/50 dark:text-slate-300',
  wrap_up: 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400',
  on_break: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400',
  in_meeting: 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400',
  training: 'bg-teal-100 text-teal-700 dark:bg-teal-900/30 dark:text-teal-400',
};

/** A state the console does not know yet still renders, as itself and in the offline colors. */
function badgeClass(state: RosterState): string {
  return stateColors[presenceOf[state] ?? 'offline'];
}

const columnHelper = createColumnHelper<AgentRosterItem>();

/**
 * Agent States (change supervisors-read-the-agent-roster): the tenant's agents from the monitoring
 * roster, and only from it. An `OnAgentStateChanged` event invalidates the roster (through
 * `useAgentStateStream`), so the state and "since" of a row are always those of a fresh read.
 */
export default function AgentStatesPage() {
  const { t } = useTranslation('operations');
  const { formatRelative } = useFormatDate();
  const roster = useAgentRoster();
  useAgentStateStream();

  const columns = useMemo(
    () => [
      columnHelper.accessor('displayName', {
        header: () => t('agent_states.name'),
        cell: (info) => (
          <span
            className="font-medium text-foreground"
            data-testid={`agent-name-${info.row.original.id}`}
          >
            {info.getValue()}
          </span>
        ),
      }),
      columnHelper.accessor('teamName', {
        header: () => t('agent_states.team'),
        cell: (info) => (
          <span data-testid={`agent-team-${info.row.original.id}`}>{info.getValue() ?? '—'}</span>
        ),
      }),
      columnHelper.accessor('state', {
        header: () => t('agent_states.state'),
        cell: (info) => {
          const state = info.getValue();
          return (
            <span
              data-testid={`agent-state-${info.row.original.id}`}
              data-state={state}
              className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${badgeClass(state)}`}
            >
              {t(`agent_states.states.${state}`, { defaultValue: state })}
            </span>
          );
        },
      }),
      columnHelper.accessor('stateChangedAt', {
        header: () => t('agent_states.duration'),
        cell: (info) => {
          const changedAt = info.getValue();
          return (
            <span
              className="text-muted-foreground"
              data-testid={`agent-since-${info.row.original.id}`}
              data-state-changed-at={changedAt ?? ''}
            >
              {changedAt ? formatRelative(changedAt) : '—'}
            </span>
          );
        },
      }),
    ],
    [t, formatRelative],
  );

  return (
    <div className="space-y-6" data-testid="agent-states-page">
      <PageHeader title={t('agent_states.title')} />
      {roster.isError ? (
        <RosterError error={roster.error} onRetry={() => void roster.refetch()} />
      ) : (
        <div data-testid="agent-states-table" data-loaded={roster.isSuccess ? 'true' : 'false'}>
          <DataTable
            data={roster.data ?? []}
            columns={columns}
            searchPlaceholder={t('agent_states.name')}
            noResultsMessage={roster.isSuccess ? t('agent_states.empty') : ''}
            virtualized
          />
        </div>
      )}
    </div>
  );
}

function RosterError({ error, onRetry }: { readonly error: Error; readonly onRetry: () => void }) {
  const { t } = useTranslation('operations');
  const tooOld = isApiError(error) && error.status === 404;

  return (
    <div
      role="alert"
      data-testid="agent-states-error"
      data-error-kind={tooOld ? 'platform-too-old' : 'failed'}
      className="rounded-md border border-destructive/40 bg-destructive/5 p-4 text-sm"
    >
      {tooOld ? (
        <p>{t('agent_states.error_platform_too_old', { version: MINIMUM_PLATFORM_VERSION })}</p>
      ) : (
        <div className="flex items-center justify-between gap-4">
          <p>{t('agent_states.error_failed')}</p>
          <Button variant="outline" size="sm" data-testid="agent-states-retry" onClick={onRetry}>
            {t('agent_states.retry')}
          </Button>
        </div>
      )}
    </div>
  );
}
