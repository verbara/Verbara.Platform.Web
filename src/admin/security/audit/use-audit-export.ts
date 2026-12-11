// R5.2 PB.1 — audit export mutation hook.
//
// Triggers GET /api/v1/admin/audit/export with the active filter shape and
// streams the response into a Blob, then forces a browser download with a
// timestamped filename. The backend sets `Content-Disposition` already, but
// we re-derive the filename so the UX still works on browsers that strip the
// header (some embedded webviews).

import { useMutation } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { requestTenantId } from '@/core/api/client';
import { useAuthStore } from '@/core/auth/auth-store';
import type { AuditEventsFilter } from './use-audit-events';

export type AuditExportFormat = 'csv' | 'json';

export interface AuditExportArgs {
  readonly format: AuditExportFormat;
  readonly filter: AuditEventsFilter;
}

function buildExportSearchParams(args: AuditExportArgs): URLSearchParams {
  const { format, filter } = args;
  const params = new URLSearchParams();
  params.set('format', format);
  if (filter.actionPrefix) params.set('actionPrefix', filter.actionPrefix);
  if (filter.actor) params.set('actor', filter.actor);
  if (filter.target) params.set('target', filter.target);
  if (filter.from) params.set('from', filter.from);
  if (filter.to) params.set('to', filter.to);
  if (filter.tenantId) params.set('tenantId', filter.tenantId);
  return params;
}

/**
 * A failed export. `status` is the HTTP status of a refusal, `null` when the body failed while it
 * was read; `message` is the server's own text and may be empty, so the toast falls back to a
 * translated text that names the status (change tenants-read-their-own-audit, spec
 * console-audit-viewer "A body-less refusal still names the failure").
 */
export class AuditExportError extends Error {
  readonly status: number | null;

  constructor(status: number | null, message: string) {
    super(message);
    this.name = 'AuditExportError';
    this.status = status;
  }
}

/** The text a refusal carries: ProblemDetails `detail`, then `title`, then the status text. */
async function refusalTextOf(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => null);
  if (body !== null && typeof body === 'object') {
    const { detail, title } = body as { detail?: unknown; title?: unknown };
    if (typeof detail === 'string' && detail.trim() !== '') return detail;
    if (typeof title === 'string' && title.trim() !== '') return title;
  }
  return response.statusText;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

async function exportAuditEvents(args: AuditExportArgs): Promise<void> {
  const params = buildExportSearchParams(args);
  const url = `/api/v1/admin/audit/export?${params.toString()}`;

  const { accessToken } = useAuthStore.getState();
  // The impersonated tenant during an impersonation, as the events query names it (design D5).
  const tenantId = requestTenantId();

  const headers: Record<string, string> = {};
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (tenantId) headers['X-Tenant-Id'] = tenantId;

  const response = await fetch(url, { method: 'GET', headers, credentials: 'include' });
  if (!response.ok) {
    throw new AuditExportError(response.status, await refusalTextOf(response));
  }

  // A body cut while it is read is a failure, never a partial file (spec "The export stream is cut").
  let blob: Blob;
  try {
    blob = await response.blob();
  } catch {
    throw new AuditExportError(null, '');
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const ext = args.format === 'json' ? 'json' : 'csv';
  downloadBlob(blob, `audit-export-${stamp}.${ext}`);
}

/** The toast text of a failed export: never empty. */
function exportErrorText(err: Error, t: TFunction): string {
  if (err.message.trim() !== '') return err.message;
  if (err instanceof AuditExportError && err.status !== null) {
    return t('toasts.audit.exportRefused', { status: err.status });
  }
  return t('toasts.audit.exportInterrupted');
}

export function useAuditExport() {
  const { t } = useTranslation('common');
  return useMutation({
    mutationFn: exportAuditEvents,
    onSuccess: () => toast.success(t('toasts.audit.exportDownloaded')),
    onError: (err: Error) => toast.error(exportErrorText(err, t)),
  });
}
