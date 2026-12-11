import { Clock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useEntityHistory } from '@/core/api/hooks/use-audit';
import { useFormatDate } from '@/core/i18n/use-format';
import { Skeleton } from '@/core/ui/skeleton';

interface AuditTimelineProps {
  entityType: string;
  entityId: string;
}

export function AuditTimeline({ entityType, entityId }: AuditTimelineProps) {
  const { t, i18n } = useTranslation();
  const { formatTimeShort } = useFormatDate();
  const monthDayFmt = new Intl.DateTimeFormat(i18n.language, {
    month: 'short',
    day: 'numeric',
  });
  const formatTimestamp = (iso: string): string => {
    const d = new Date(iso);
    return monthDayFmt.format(d) + ', ' + formatTimeShort(d);
  };
  const { data: entries = [], isLoading, isError } = useEntityHistory(entityType, entityId);

  if (isLoading) {
    return (
      <div className="space-y-3 py-4">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    );
  }

  // A refused or failed read is an error, never "no history" (change tenants-read-their-own-audit).
  if (isError) {
    return (
      <p role="alert" className="py-4 text-sm text-destructive" data-testid="audit-timeline-error">
        {t('common:audit-timeline.error')}
      </p>
    );
  }

  if (entries.length === 0) {
    return <p className="py-4 text-sm text-muted-foreground">No history available.</p>;
  }

  return (
    <div className="space-y-0">
      {entries.map((entry, i) => {
        const meta = entry.metadata ?? entry.details;
        const metaText = meta
          ? Object.entries(meta)
              .map(([k, v]) => k + '=' + (typeof v === 'string' ? v : JSON.stringify(v)))
              .join(' · ')
          : null;
        return (
          <div key={entry.entryId} className="flex gap-3 pb-4">
            {/* Timeline line */}
            <div className="flex flex-col items-center">
              <div className="flex h-6 w-6 items-center justify-center rounded-full bg-muted">
                <Clock className="h-3 w-3 text-muted-foreground" />
              </div>
              {i < entries.length - 1 && <div className="w-px flex-1 bg-border" />}
            </div>

            {/* Content */}
            <div className="flex-1 pb-1">
              <p className="text-sm">
                <span className="text-xs text-muted-foreground">
                  {formatTimestamp(entry.occurredAt)}
                </span>{' '}
                <span className="font-medium">{entry.performedBy ?? 'system'}</span>
                {': '}
                <span className="capitalize">{entry.action.replace(/_/g, ' ')}</span>
              </p>
              {metaText && <p className="mt-0.5 text-xs text-muted-foreground">{metaText}</p>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
