import { test as base, expect, type APIRequestContext, type Page } from '@playwright/test';
import {
  establishSession,
  authenticatedPage as authenticate,
  waitForAppReady,
} from '../../helpers/auth-session';
import { skipAgentTour } from '../../helpers/agent-tour';
import { API_BASE, DEMO_SUPERVISOR, DEMO_AGENT } from '../../helpers/credentials';
import { skipOnPlatformUpTo } from '../../helpers/platform-version';

/**
 * Realtime agent states (change supervisors-read-the-agent-roster, Web #638).
 *
 * Two browser contexts: a supervisor on the Agent States page and the demo agent changing its state
 * from its workspace's state menu. Platform publishes `OnAgentStateChanged` to the tenant group;
 * the page refetches the roster on it, so the row's state and "since" are the roster's, within 3 s.
 *
 * Precondition before each change (audit round 2, F1): the agent has no pending pause and owns no
 * work (`activeWorkCount` 0 on `GET /agents/me`). Otherwise Platform defers the pause, the state
 * does not change and no event is sent.
 *
 * No logout test: the liveness reaper writes `Offline` 55-69 s after the agent's browser closes
 * (cell 0.2 (l)), so the test would wait over a minute and leave the shared demo agent `Offline`
 * for the specs after it. The reaper's event is measured by that cell instead.
 *
 * Needs the full stack (Platform API + demo seed + Realtime): `E2E_FULL_STACK=true`.
 */

const SHOULD_RUN = process.env.E2E_FULL_STACK === 'true';
const WITHIN = { timeout: 3_000 };

interface AgentMe {
  agentId: string;
  state: string;
  /** Platform omits the member when there is no pending pause. */
  pendingState?: string | null;
  activeWorkCount: number;
}

async function readMe(request: APIRequestContext, token: string): Promise<AgentMe> {
  const response = await request.get(`${API_BASE}/api/v1/agents/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(response.status()).toBe(200);
  return (await response.json()) as AgentMe;
}

/** Fails the test before a change whose pause Platform would defer. */
async function expectNoPendingPauseNorWork(request: APIRequestContext, token: string) {
  const me = await readMe(request, token);
  expect(me.pendingState ?? null, 'the agent has a pending pause').toBeNull();
  expect(me.activeWorkCount, 'the agent owns active work').toBe(0);
  return me;
}

async function pickState(agentPage: Page, option: string, expected: string) {
  await agentPage.getByTestId('agent-status-selector').click();
  await agentPage.getByTestId(`agent-status-option-${option}`).click();
  await expect(agentPage.getByTestId('agent-status-selector-root')).toHaveAttribute(
    'data-agent-state',
    expected,
  );
}

base.describe('Realtime agent states', () => {
  base.skip(
    !SHOULD_RUN,
    'requires E2E_FULL_STACK=true with docker-compose.full.yml (Platform + Realtime + demo seed)',
  );

  base('supervisor sees the agent state transition within 3s', async ({ browser }) => {
    skipOnPlatformUpTo('v2.44.0', 'the agent roster route');

    const supervisorPage = await authenticate(browser, DEMO_SUPERVISOR);
    const agentContext = await browser.newContext();
    const login = await establishSession(agentContext, DEMO_AGENT);
    const agentPage = await agentContext.newPage();

    try {
      const me = await expectNoPendingPauseNorWork(agentContext.request, login.accessToken);
      const state = supervisorPage.getByTestId(`agent-state-${me.agentId}`);
      const since = supervisorPage.getByTestId(`agent-since-${me.agentId}`);

      await agentPage.goto('/agent');
      await waitForAppReady(agentPage);
      await skipAgentTour(agentPage);
      if (me.state !== 'Available') await pickState(agentPage, 'available', 'available');

      await supervisorPage.goto('/operations/agents');
      await expect(state).toHaveAttribute('data-state', 'Available');
      const sinceAtStart = await since.getAttribute('data-state-changed-at');

      // Available → Break
      await expectNoPendingPauseNorWork(agentContext.request, login.accessToken);
      await pickState(agentPage, 'on_break', 'on_break');
      await expect(state).toHaveAttribute('data-state', 'Break', WITHIN);
      await expect(since).not.toHaveAttribute('data-state-changed-at', sinceAtStart ?? '', WITHIN);
      const sinceOnBreak = await since.getAttribute('data-state-changed-at');

      // Break → Available
      await expectNoPendingPauseNorWork(agentContext.request, login.accessToken);
      await pickState(agentPage, 'available', 'available');
      await expect(state).toHaveAttribute('data-state', 'Available', WITHIN);
      await expect(since).not.toHaveAttribute('data-state-changed-at', sinceOnBreak ?? '', WITHIN);
    } finally {
      // Best effort: a failure after the move to Break must not leave the shared demo agent paused
      // for the specs after this one.
      await agentContext.request
        .put(`${API_BASE}/api/v1/agents/me/state`, {
          headers: { Authorization: `Bearer ${login.accessToken}` },
          data: { state: 'Available' },
        })
        .catch(() => undefined);
      await supervisorPage.context().close();
      await agentContext.close();
    }
  });
});

export { expect };
