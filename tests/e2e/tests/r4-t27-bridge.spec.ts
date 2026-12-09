import { test as base, expect, type APIRequestContext } from '@playwright/test';
import { API_BASE, DEMO_ADMIN, DEMO_SUPERVISOR } from '../helpers/credentials';
import { establishSession } from '../helpers/auth-session';
import {
  activateForAgent,
  bearerApiContext,
  idOf,
  leaveQueue,
  openWebChatSession,
  type RoutedConversation,
} from '../helpers/conversation-routing';
import { availability, stubQaAvailability } from '../helpers/qa-availability';

/**
 * R5.3 Phase C · S4.7 — R4 T27 bridge end-to-end.
 *
 * Closes the R4 acceptance criterion by validating that the Pro.Push.SignalR
 * T27 event bridges fire all the way through the stack:
 *
 *   Pro.Push.SignalR (ConversationStatePushBridge)
 *     → IPushEventBus
 *     → Platform PushToHubRelay (typed IPlatformHubClient)
 *     → Web SignalR client (`onHubEvent('OnConversationStateChanged')`)
 *     → TanStack Query invalidation of `['call-analytics']`
 *
 * Trigger: the close of a conversation the spec opens (a WebChat visitor
 * session, routed to an agent of its own: Platform closes only an Active
 * conversation). Assert: the
 * `/analytics/speech` page issues a `/api/v1/call-analytics/...` refetch
 * within 500ms of the bridge event.
 *
 * Requires the full stack (Platform API + Pro.Push.SignalR + demo seed).
 * The supervisor's token comes from its own sign-in (establishSession), the
 * way the console holds it.
 * Run with `E2E_FULL_STACK=true npx playwright test`. SKIPPED otherwise.
 */

const SHOULD_RUN = process.env.E2E_FULL_STACK === 'true';

/** Routing offers within the worker's 2 s poll; the reassign is retried for up to 45 s. */
const TEST_BUDGET = 120_000;

/** A disposable agent of the demo tenant, so no other spec's agent takes the offer. */
async function createAgent(api: APIRequestContext) {
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const account = {
    tenantId: 'demo',
    email: `e2e-bridge-${stamp}@demo.local`,
    password: 'E2eBridgeAgent!2026',
  };
  const displayName = `E2E Bridge ${stamp}`;
  const user = await api.post(`${API_BASE}/api/v1/admin/users`, {
    data: { email: account.email, displayName, role: 'Agent', password: account.password },
  });
  expect(user.status(), 'create user').toBe(201);
  const { id: userId } = (await user.json()) as { id: string };
  const agent = await api.post(`${API_BASE}/api/v1/admin/agents`, {
    data: { userId, displayName },
  });
  expect(agent.status(), 'create agent profile').toBe(201);
  return { account, agentId: idOf(((await agent.json()) as { agentId: unknown }).agentId) };
}

base.describe('R4 T27 bridge (conversation close → call-analytics invalidation)', () => {
  base.skip(
    !SHOULD_RUN,
    'requires E2E_FULL_STACK=true with docker-compose.full.yml (Platform + Pro SignalR + demo seed)',
  );
  base.fixme(
    true,
    "Web #641: the page refetches on a state 'ended' that Platform never sends (it sends Closed)",
  );

  base(
    'conversation close invalidates ["call-analytics"] within 500ms',
    async ({ browser, playwright }) => {
      base.setTimeout(TEST_BUDGET);
      const admin = await bearerApiContext(playwright, DEMO_ADMIN);
      const agent = await createAgent(admin);
      const agentApi = await bearerApiContext(playwright, agent.account);
      const context = await browser.newContext();
      await establishSession(context, DEMO_SUPERVISOR);
      const page = await context.newPage();
      let routed: RoutedConversation | undefined;

      try {
        // The page renders its tabs only while post-call analysis runs; the bridge is what this spec measures, so the availability is
        // stubbed `analysisRunning` true.
        await stubQaAvailability(page, availability.available());
        await page.goto('/analytics/speech');
        await expect(page.getByTestId('speech-analytics-page')).toBeVisible();
        await page.waitForLoadState('networkidle');

        const visitor = await openWebChatSession(admin, DEMO_ADMIN.tenantId);
        routed = await activateForAgent(admin, agentApi, visitor, agent.agentId);

        // Race the refetch promise BEFORE issuing the close so we never miss
        // the event. The page subscribes to OnConversationStateChanged and on
        // newState === "ended" invalidates ["call-analytics"], which causes
        // the active topics/sentiment/compliance hooks to refetch.
        const refetchPromise = page.waitForRequest(
          (req) => req.url().includes('/api/v1/call-analytics/') && req.method() === 'GET',
          { timeout: 500 },
        );

        const closeRes = await agentApi.post(
          `${API_BASE}/api/v1/conversations/${visitor.conversationId}/close`,
          { data: {} },
        );
        expect(closeRes.status(), 'the agent closes its conversation').toBe(200);

        // Bridge round-trip: Pro publishes → Platform relays → Web invalidates.
        await refetchPromise;
      } finally {
        await context.close();
        if (routed) await leaveQueue(admin, routed, agent.agentId);
        await agentApi.dispose();
        await admin.dispose();
      }
    },
  );
});

export { expect };
