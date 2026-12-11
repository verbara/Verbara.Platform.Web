/**
 * The audit viewer's two request hooks, driven for real (change `tenants-read-their-own-audit`,
 * spec `console-audit-viewer`, design D5): only `fetch` is stubbed, so the error toast and the
 * download are the ones a user gets. Covers the export failure paths ("The Api refuses the export",
 * "A body-less refusal still names the failure", "The export stream is cut") and the tenant the two
 * requests name during an impersonation ("Audit requests during an impersonation name the
 * impersonated tenant").
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nextProvider } from 'react-i18next';
import type { i18n as I18n } from 'i18next';
import type { ReactNode } from 'react';
import { toast } from 'sonner';
import { useAuthStore } from '@/core/auth/auth-store';
import { useTenantStore } from '@/core/tenant/tenant-store';
import { createLocaleI18n } from '@/test/locale-i18n';
import { useAuditEvents } from './use-audit-events';
import { useAuditExport } from './use-audit-export';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const OPERATOR_TENANT = 'verbara';
const TARGET_TENANT = 'acme';

let i18n: I18n;
let fetchMock: ReturnType<typeof vi.fn>;
let createObjectURL: ReturnType<typeof vi.fn>;

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return (
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    </I18nextProvider>
  );
}

function emptyPage(): Response {
  return new Response(
    JSON.stringify({
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: 50,
      totalPages: 0,
      hasNextPage: false,
      hasPreviousPage: false,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

/** The `X-Tenant-Id` of the n-th request `fetch` received. */
function tenantHeaderOf(call: number): string | undefined {
  const init = fetchMock.mock.calls[call]?.[1] as RequestInit | undefined;
  return (init?.headers as Record<string, string> | undefined)?.['X-Tenant-Id'];
}

function signInOperator() {
  useAuthStore.setState({
    accessToken: 'operator-token',
    tokenExpiry: Date.now() + 3_600_000,
    user: { id: 'op', email: 'op@verbara.test', displayName: 'Op', role: 'admin' },
    tenantId: OPERATOR_TENANT,
    permissions: ['system:audit:view', 'system:audit:export'],
  });
  useTenantStore.setState({ activeTenantId: OPERATOR_TENANT });
}

function impersonate(readOnly = false) {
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

async function runExport(format: 'csv' | 'json' = 'csv') {
  const { result } = renderHook(() => useAuditExport(), { wrapper });
  act(() => result.current.mutate({ format, filter: {} }));
  await waitFor(() => expect(result.current.isSuccess || result.current.isError).toBe(true));
  return result;
}

beforeEach(async () => {
  i18n = await createLocaleI18n('en-US');
  useAuthStore.getState().logout();
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.success).mockClear();
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  createObjectURL = vi.fn(() => 'blob:audit');
  Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true });
  Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true });
  signInOperator();
});

afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.getState().logout();
});

describe('useAuditExport failures', () => {
  // Preservation: green before this change.
  it('UseAuditExport_ShouldToastAndDownloadNothing_WhenTheApiRefusesTheExport', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ detail: 'Forbidden for this tenant' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await runExport('csv');

    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(vi.mocked(toast.error).mock.calls[0]![0]).toBe('Forbidden for this tenant');
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it('UseAuditExport_ShouldToastATextNamingTheStatus_WhenABodylessRefusalHasNoStatusText', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 403, statusText: '' }));

    await runExport('csv');

    expect(toast.error).toHaveBeenCalledTimes(1);
    const text = String(vi.mocked(toast.error).mock.calls[0]![0]);
    expect(text.trim()).not.toBe('');
    expect(text).toContain('403');
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it('UseAuditExport_ShouldToastAndDownloadNothing_WhenTheStreamIsCut', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('[{"entryId":"e1"'));
        controller.error(new TypeError(''));
      },
    });
    fetchMock.mockResolvedValue(new Response(body, { status: 200 }));

    await runExport('json');

    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(String(vi.mocked(toast.error).mock.calls[0]![0]).trim()).not.toBe('');
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe('the tenant the audit requests name', () => {
  it('UseAuditEvents_ShouldNameTheImpersonatedTenant_WhenAnImpersonationIsActive', async () => {
    impersonate();
    fetchMock.mockImplementation(async () => emptyPage());

    const { result } = renderHook(() => useAuditEvents({}), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(tenantHeaderOf(0)).toBe(TARGET_TENANT);
  });

  it('UseAuditExport_ShouldNameTheImpersonatedTenant_WhenAnImpersonationIsActive', async () => {
    impersonate();
    fetchMock.mockResolvedValue(new Response('a,b\n', { status: 200 }));

    await runExport('csv');

    expect(tenantHeaderOf(0)).toBe(TARGET_TENANT);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
  });

  // Preservation: outside an impersonation the header is the console's active tenant, falling back
  // to the signed-in tenant.
  it('UseAuditEvents_ShouldNameTheActiveTenant_WhenNoImpersonationIsActive', async () => {
    useTenantStore.setState({ activeTenantId: 'globex' });
    fetchMock.mockImplementation(async () => emptyPage());

    const { result } = renderHook(() => useAuditEvents({}), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(tenantHeaderOf(0)).toBe('globex');
  });

  it('UseAuditExport_ShouldFallBackToTheSignedInTenant_WhenNoTenantIsActive', async () => {
    useTenantStore.setState({ activeTenantId: null });
    fetchMock.mockResolvedValue(new Response('a,b\n', { status: 200 }));

    await runExport('csv');

    expect(tenantHeaderOf(0)).toBe(OPERATOR_TENANT);
  });
});
