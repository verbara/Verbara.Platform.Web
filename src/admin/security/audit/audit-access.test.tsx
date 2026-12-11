/**
 * Who is offered the audit surfaces, and what a failed read looks like (change
 * `tenants-read-their-own-audit`, spec `console-audit-viewer`, design D5 and D12). The viewer runs
 * with its real hooks, the real auth store and a real i18next instance; only `fetch` is stubbed.
 * The sidebar and the three route guards are the ones `router.tsx` and `sidebar.tsx` ship, with
 * the guarded pages replaced by markers so a test sees whether the guard let the route through.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nextProvider } from 'react-i18next';
import type { i18n as I18n } from 'i18next';
import type { ReactElement, ReactNode } from 'react';
import { MemoryRouter, Route, Routes, type RouteObject } from 'react-router';
import { useAuthStore } from '@/core/auth/auth-store';
import { useTenantStore } from '@/core/tenant/tenant-store';
import { createLocaleI18n } from '@/test/locale-i18n';
import { AdminSidebar } from '@/admin/sidebar';
import AuditViewerPage from './audit-viewer-page';

// The theme store reads `matchMedia` when `router.tsx` is imported, and jsdom does not implement it.
vi.hoisted(() => {
  window.matchMedia ??= (query: string) =>
    ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
});

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('next-themes', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }));

// The route-guard tests render `router.tsx`'s own elements; the legacy pages behind them are markers
// (the viewer is real: its root carries `audit-viewer-page`).
vi.mock('@/admin/audit/audit-page', () => ({
  default: () => <div data-testid="route-legacy-audit" />,
}));
vi.mock('@/admin/system/auth-events-page', () => ({
  default: () => <div data-testid="route-auth-events" />,
}));

const OPERATOR_TENANT = 'verbara';
const TARGET_TENANT = 'acme';
const BOTH = ['system:audit:view', 'system:audit:export'];

let i18n: I18n;
let fetchMock: ReturnType<typeof vi.fn>;

function page(items: unknown[] = []): Response {
  return new Response(
    JSON.stringify({
      items,
      totalCount: items.length,
      page: 1,
      pageSize: 50,
      totalPages: items.length > 0 ? 1 : 0,
      hasNextPage: false,
      hasPreviousPage: false,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

function event(after: unknown) {
  return {
    entryId: 'entry-001',
    tenantId: TARGET_TENANT,
    action: 'tenant.updated',
    category: 'admin',
    severity: 'info',
    actorId: 'admin@acme.test',
    actorType: 'user',
    targetId: 't-1',
    targetType: 'tenant',
    correlationId: null,
    impersonatorId: null,
    occurredAt: '2026-12-01T08:30:00Z',
    status: 'success',
    before: null,
    after,
    metadata: null,
  };
}

/** Signs in an operator of the given tenant type (`null`: the type is unknown). */
function signIn(tenantType: 'platform' | 'partner' | 'customer' | null, permissions = BOTH) {
  useAuthStore.setState({
    accessToken: 'operator-token',
    tokenExpiry: Date.now() + 3_600_000,
    user: { id: 'op', email: 'op@verbara.test', displayName: 'Op', role: 'admin' },
    tenantId: OPERATOR_TENANT,
    tenantType,
    permissions,
  } as Partial<ReturnType<typeof useAuthStore.getState>>);
  useTenantStore.setState({ activeTenantId: OPERATOR_TENANT });
}

function impersonate(readOnly: boolean) {
  useAuthStore.getState().startImpersonation(
    {
      accessToken: 'impersonation-token',
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      targetTenantId: TARGET_TENANT,
      targetTenantName: 'Acme',
      readOnly,
    },
    'operator-token',
    OPERATOR_TENANT,
  );
}

function providers(children: ReactNode, path = '/admin/security/audit') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return (
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>
      </QueryClientProvider>
    </I18nextProvider>
  );
}

function renderViewer() {
  return render(providers(<AuditViewerPage />));
}

/** The URLs `fetch` was asked for, path and query. */
function requestedUrls(): string[] {
  return fetchMock.mock.calls.map((c) => String(c[0]));
}

beforeEach(async () => {
  i18n = await createLocaleI18n('en-US');
  useAuthStore.getState().logout();
  fetchMock = vi.fn(async () => page());
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useAuthStore.getState().logout();
});

// ─── Error state ─────────────────────────────────────────────────────────────

describe('AuditViewerPage read failures', () => {
  it('AuditViewerPage_ShouldShowTheErrorState_WhenTheApiRefusesTheQuery', async () => {
    signIn('customer');
    fetchMock.mockImplementation(async () => new Response(null, { status: 403 }));

    renderViewer();

    expect(await screen.findByTestId('audit-viewer-error')).toBeInTheDocument();
    expect(screen.queryByTestId('audit-viewer-empty')).toBeNull();
  });

  it('AuditViewerPage_ShouldShowTheErrorState_WhenTheNetworkFails', async () => {
    signIn('customer');
    fetchMock.mockImplementation(async () => {
      throw new TypeError('Failed to fetch');
    });

    renderViewer();

    expect(await screen.findByTestId('audit-viewer-error')).toBeInTheDocument();
    expect(screen.queryByTestId('audit-viewer-empty')).toBeNull();
  });

  it('AuditViewerPage_ShouldShowTheEmptyStateOnly_WhenTheApiReturnsNoEvents', async () => {
    signIn('customer');

    renderViewer();

    expect(await screen.findByTestId('audit-viewer-empty')).toBeInTheDocument();
    expect(screen.queryByTestId('audit-viewer-error')).toBeNull();
  });
});

// ─── Tenant filter ───────────────────────────────────────────────────────────

describe('AuditViewerPage tenant filter', () => {
  it('AuditViewerPage_ShouldHideTheFilter_WhenACustomerHoldsTenantManagement', async () => {
    signIn('customer', [...BOTH, 'platform:tenant:manage']);
    renderViewer();
    await screen.findByTestId('audit-viewer-empty');
    expect(screen.queryByTestId('audit-filter-tenant')).toBeNull();
  });

  it('AuditViewerPage_ShouldShowTheFilter_WhenTheHostIsNotImpersonating', async () => {
    signIn('platform');
    renderViewer();
    await screen.findByTestId('audit-viewer-empty');
    expect(screen.getByTestId('audit-filter-tenant')).toBeInTheDocument();
  });

  it('AuditViewerPage_ShouldHideTheFilter_WhenTheHostIsImpersonating', async () => {
    signIn('platform', [...BOTH, 'platform:tenant:manage']);
    impersonate(false);
    renderViewer();
    await screen.findByTestId('audit-viewer-empty');
    expect(screen.queryByTestId('audit-filter-tenant')).toBeNull();
  });

  it('AuditViewerPage_ShouldHideTheFilter_WhenTheTenantTypeIsUnknown', async () => {
    signIn(null, [...BOTH, 'platform:tenant:manage']);
    renderViewer();
    await screen.findByTestId('audit-viewer-empty');
    expect(screen.queryByTestId('audit-filter-tenant')).toBeNull();
  });
});

// ─── Impersonation ───────────────────────────────────────────────────────────

describe('AuditViewerPage during an impersonation', () => {
  it('AuditViewerPage_ShouldHideExport_WhenTheHostImpersonatesReadOnly', async () => {
    signIn('platform');
    impersonate(true);
    renderViewer();
    await screen.findByTestId('audit-viewer-empty');
    expect(screen.getByTestId('audit-viewer-page')).toBeInTheDocument();
    expect(screen.queryByTestId('audit-export-button')).toBeNull();
  });

  it('AuditViewerPage_ShouldShowExportAndHideTheFilter_WhenTheHostImpersonatesFully', async () => {
    signIn('platform');
    impersonate(false);
    renderViewer();
    await screen.findByTestId('audit-viewer-empty');
    expect(screen.getByTestId('audit-export-button')).toBeInTheDocument();
    expect(screen.queryByTestId('audit-filter-tenant')).toBeNull();
  });
});

// ─── Snapshot drawer (preservation, design D12) ──────────────────────────────

describe('AuditViewerPage snapshot drawer', () => {
  async function openDiff(after: unknown) {
    signIn('customer');
    fetchMock.mockImplementation(async () => page([event(after)]));
    renderViewer();
    fireEvent.click(await screen.findByTestId('audit-row-action-entry-001'));
    fireEvent.click(screen.getByText('Changes'));
    return screen.findByTestId('audit-drawer-diff');
  }

  it('AuditViewerPage_ShouldRenderIndentedJson_WhenTheSnapshotIsAnObject', async () => {
    const diff = await openDiff({ name: 'Acme', plan: 'pro' });
    expect(diff.textContent).toContain('"name": "Acme"');
    expect(diff.textContent).toContain('"plan": "pro"');
  });

  it('AuditViewerPage_ShouldRenderTheText_WhenTheSnapshotIsALegacyString', async () => {
    const diff = await openDiff('TenantDto { Name = Acme, Plan = pro }');
    expect(diff.textContent).toContain('TenantDto { Name = Acme, Plan = pro }');
  });
});

// ─── Sidebar ─────────────────────────────────────────────────────────────────

const AUDIT_ENTRIES = ['security-audit', 'audit', 'auth-events'] as const;

function renderSidebar() {
  render(providers(<AdminSidebar />, '/admin'));
  for (const group of screen.getAllByTestId(/^sidebar-group-/)) fireEvent.click(group);
}

function visibleAuditEntries(): string[] {
  return AUDIT_ENTRIES.filter((k) => screen.queryByTestId(`sidebar-link-${k}`) !== null);
}

describe('AdminSidebar audit entries', () => {
  it('AdminSidebar_ShouldOfferTheThreeEntries_WhenNoImpersonationIsActive', () => {
    signIn('partner');
    renderSidebar();
    expect(visibleAuditEntries()).toEqual([...AUDIT_ENTRIES]);
  });

  it('AdminSidebar_ShouldOfferNoAuditEntry_WhenAPartnerImpersonates', () => {
    signIn('partner');
    impersonate(false);
    renderSidebar();
    expect(visibleAuditEntries()).toEqual([]);
  });

  it('AdminSidebar_ShouldOfferNoAuditEntry_WhenAnUnknownTypeImpersonates', () => {
    signIn(null);
    impersonate(false);
    renderSidebar();
    expect(visibleAuditEntries()).toEqual([]);
  });

  it('AdminSidebar_ShouldOfferTheThreeEntries_WhenTheHostImpersonatesFully', () => {
    signIn('platform');
    impersonate(false);
    renderSidebar();
    expect(visibleAuditEntries()).toEqual([...AUDIT_ENTRIES]);
  });

  it('AdminSidebar_ShouldOfferTheThreeEntries_WhenTheHostImpersonatesReadOnly', () => {
    signIn('platform');
    impersonate(true);
    renderSidebar();
    expect(visibleAuditEntries()).toEqual([...AUDIT_ENTRIES]);
  });

  it('AdminSidebar_ShouldOfferTheEntriesAgain_WhenThePartnerImpersonationEnds', () => {
    signIn('partner');
    impersonate(false);
    useAuthStore.getState().endImpersonation();
    renderSidebar();
    expect(visibleAuditEntries()).toEqual([...AUDIT_ENTRIES]);
  });
});

// ─── Route guards ────────────────────────────────────────────────────────────

/** The element `router.tsx` mounts at `admin/<path>`. */
async function adminRouteElement(path: string): Promise<ReactElement> {
  const { router } = await import('@/router');
  const find = (routes: RouteObject[] | undefined): RouteObject | undefined => {
    for (const r of routes ?? []) {
      if (r.path === 'admin') return r.children?.find((c) => c.path === path);
      const nested = find(r.children);
      if (nested) return nested;
    }
    return undefined;
  };
  const route = find(router.routes as RouteObject[]);
  if (!route?.element) throw new Error(`no admin/${path} route`);
  return route.element as ReactElement;
}

const GUARDED: ReadonlyArray<{ path: string; marker: string }> = [
  { path: 'security/audit', marker: 'audit-viewer-page' },
  { path: 'audit', marker: 'route-legacy-audit' },
  { path: 'auth-events', marker: 'route-auth-events' },
];

async function renderRoute(path: string) {
  const element = await adminRouteElement(path);
  render(
    providers(
      <Routes>
        <Route path={`/admin/${path}`} element={element} />
        <Route path="/unauthorized" element={<div data-testid="route-unauthorized" />} />
      </Routes>,
      `/admin/${path}`,
    ),
  );
}

describe('audit route guards', () => {
  for (const { path, marker } of GUARDED) {
    it(`AuditRoute_ShouldRedirect_WhenAPartnerImpersonates (${path})`, async () => {
      signIn('partner');
      impersonate(false);
      await renderRoute(path);
      expect(await screen.findByTestId('route-unauthorized')).toBeInTheDocument();
      expect(screen.queryByTestId(marker)).toBeNull();
      expect(
        requestedUrls().filter((u) => u.includes('/audit') || u.includes('/auth/events')),
      ).toEqual([]);
    });

    it(`AuditRoute_ShouldRender_WhenTheHostImpersonatesReadOnly (${path})`, async () => {
      signIn('platform');
      impersonate(true);
      await renderRoute(path);
      expect(await screen.findByTestId(marker)).toBeInTheDocument();
      expect(screen.queryByTestId('route-unauthorized')).toBeNull();
    });
  }

  it('AuditRoute_ShouldSendNoExportRequest_WhenAPartnerImpersonates', async () => {
    signIn('partner');
    impersonate(false);
    await renderRoute('security/audit');
    await screen.findByTestId('route-unauthorized');
    await waitFor(() => expect(requestedUrls()).toEqual([]));
    expect(within(document.body).queryByTestId('audit-export-button')).toBeNull();
  });
});
