/**
 * The legacy Audit Log page and the two entity history panels tell a refused read from an empty one
 * (change `tenants-read-their-own-audit`, spec `console-audit-viewer`, "The legacy Audit Log and
 * entity history SHALL show a refused read as an error"). The page and the panels run with their
 * real query hooks and a real i18next instance; only `customFetch` is stubbed.
 */
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nextProvider } from 'react-i18next';
import type { i18n as I18n } from 'i18next';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import * as client from '@/core/api/client';
import { ApiError } from '@/core/api/api-error';
import { createLocaleI18n } from '@/test/locale-i18n';
import { AuditTimeline } from '@/core/ui/audit-timeline';
import { AuditTrailMini } from '@/admin/shared/audit-trail-mini';
import AuditPage from './audit-page';

vi.mock('@/core/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/core/api/client')>()),
  customFetch: vi.fn(),
}));

let i18n: I18n;

function renderWith(node: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={qc}>
        <MemoryRouter>{node}</MemoryRouter>
      </QueryClientProvider>
    </I18nextProvider>,
  );
}

function refuse() {
  vi.mocked(client.customFetch).mockRejectedValue(
    new ApiError(403, { title: 'Forbidden', status: 403 }),
  );
}

function failNetwork() {
  vi.mocked(client.customFetch).mockRejectedValue(new TypeError('Failed to fetch'));
}

beforeEach(async () => {
  i18n = await createLocaleI18n('en-US');
  vi.mocked(client.customFetch).mockReset();
});

describe('AuditPage (legacy Audit Log)', () => {
  it('AuditPage_ShouldShowTheErrorState_WhenTheApiRefusesTheQuery', async () => {
    refuse();
    renderWith(<AuditPage />);
    expect(await screen.findByTestId('audit-log-error')).toBeInTheDocument();
    expect(screen.queryByText(i18n.t('admin:audit.empty'))).toBeNull();
  });

  it('AuditPage_ShouldShowTheErrorState_WhenTheNetworkFails', async () => {
    failNetwork();
    renderWith(<AuditPage />);
    expect(await screen.findByTestId('audit-log-error')).toBeInTheDocument();
    expect(screen.queryByText(i18n.t('admin:audit.empty'))).toBeNull();
  });

  it('AuditPage_ShouldShowTheEmptyStateOnly_WhenTheApiReturnsNoEntries', async () => {
    vi.mocked(client.customFetch).mockResolvedValue({
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: 25,
      hasNextPage: false,
    });
    renderWith(<AuditPage />);
    expect(await screen.findByText(i18n.t('admin:audit.empty'))).toBeInTheDocument();
    expect(screen.queryByTestId('audit-log-error')).toBeNull();
  });
});

describe('AuditTimeline (entity history)', () => {
  it('AuditTimeline_ShouldShowTheErrorLine_WhenTheApiRefusesTheHistory', async () => {
    refuse();
    renderWith(<AuditTimeline entityType="user" entityId="u1" />);
    expect(await screen.findByTestId('audit-timeline-error')).toBeInTheDocument();
    expect(screen.queryByText('No history available.')).toBeNull();
  });

  it('AuditTimeline_ShouldSayNoHistory_WhenTheApiReturnsNoEntries', async () => {
    vi.mocked(client.customFetch).mockResolvedValue([]);
    renderWith(<AuditTimeline entityType="user" entityId="u1" />);
    expect(await screen.findByText('No history available.')).toBeInTheDocument();
    expect(screen.queryByTestId('audit-timeline-error')).toBeNull();
  });
});

describe('AuditTrailMini (compact entity history)', () => {
  it('AuditTrailMini_ShouldShowTheErrorLine_WhenTheApiRefusesTheHistory', async () => {
    refuse();
    renderWith(<AuditTrailMini resourceType="cluster_node" resourceId="n1" />);
    expect(await screen.findByTestId('audit-trail-mini-error')).toBeInTheDocument();
    expect(screen.queryByTestId('audit-trail-mini-empty')).toBeNull();
  });

  it('AuditTrailMini_ShouldSayNoEvents_WhenTheApiReturnsNoEntries', async () => {
    vi.mocked(client.customFetch).mockResolvedValue([]);
    renderWith(<AuditTrailMini resourceType="cluster_node" resourceId="n1" />);
    expect(await screen.findByTestId('audit-trail-mini-empty')).toBeInTheDocument();
    expect(screen.queryByTestId('audit-trail-mini-error')).toBeNull();
  });
});
