/**
 * The API the specs call directly. `BACKEND_URL` overrides it — the Playwright workflow sets it, and
 * its manual run takes it as an input. Cookies are scoped by host, so it must share its host with
 * `WEB_BASE` (see helpers/auth-session.ts).
 */
export const API_BASE = (process.env.BACKEND_URL || 'http://localhost:5000').replace(/\/$/, '');

/** The console under test, as a browser opens it (Playwright's `baseURL`). `E2E_BASE_URL` overrides it. */
export const WEB_BASE = (process.env.E2E_BASE_URL || 'http://localhost').replace(/\/$/, '');

export const PLATFORM_ADMIN = {
  tenantId: 'platform',
  email: 'platform@admin.local',
  password: 'PlatformAdmin2026!',
} as const;

export const DEMO_ADMIN = {
  tenantId: 'demo',
  email: 'admin@demo.local',
  password: 'DemoAdmin2026!',
} as const;

export const DEMO_SUPERVISOR = {
  tenantId: 'demo',
  email: 'supervisor@demo.local',
  password: 'DemoSupervisor2026!',
} as const;

export const DEMO_AGENT = {
  tenantId: 'demo',
  email: 'demo.agent@demo.local',
  password: 'DemoAgent2026!',
} as const;
