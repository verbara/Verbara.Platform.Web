import { test, expect } from '../../fixtures/auth.fixture';
import { skipWithoutProLicence } from '../../helpers/licence';
import { authenticatedPage, establishSession } from '../../helpers/auth-session';
import { API_BASE, DEMO_AGENT, DEMO_SUPERVISOR } from '../../helpers/credentials';
import { skipOnPlatformUpTo } from '../../helpers/platform-version';

test.describe('Agent States', () => {
  test.beforeEach(async ({ demoAdminPage: page }) => {
    await page.goto('/operations/agents');
  });

  test('should display agent states page', async ({ demoAdminPage: page }) => {
    await expect(page.getByTestId('agent-states-page')).toBeVisible();
  });

  test('should show agent states table', async ({ demoAdminPage: page }) => {
    await expect(page.getByTestId('agent-states-table')).toBeVisible();
  });

  test('should display page header with title', async ({ demoAdminPage: page }) => {
    // Matching the heading by its Spanish name only passes when the app happens to render in
    // es-419; the title is translated, the testid is not.
    await expect(
      page.getByTestId('agent-states-page').getByTestId('page-header-title'),
    ).toBeVisible();
  });

  test('should navigate via sidebar', async ({ demoAdminPage: page }) => {
    skipWithoutProLicence();
    await page.goto('/operations/wallboard');
    await page.getByTestId('sidebar-link-agents').click();
    await expect(page).toHaveURL(/\/operations\/agents/);
    await expect(page.getByTestId('agent-states-page')).toBeVisible();
  });

  // Web #638: a supervisor cannot read the admin agent list, so the page listed nobody.
  test('supervisor sees the demo agent on the roster', async ({ browser }) => {
    skipOnPlatformUpTo('v2.44.0', 'the agent roster route');

    const agentContext = await browser.newContext();
    const supervisorPage = await authenticatedPage(browser, DEMO_SUPERVISOR);
    try {
      const login = await establishSession(agentContext, DEMO_AGENT);
      const me = await agentContext.request.get(`${API_BASE}/api/v1/agents/me`, {
        headers: { Authorization: `Bearer ${login.accessToken}` },
      });
      expect(me.status()).toBe(200);
      const { agentId } = (await me.json()) as { agentId: string };

      await supervisorPage.goto('/operations/agents');
      await expect(supervisorPage.getByTestId('agent-states-error')).toHaveCount(0);
      await expect(supervisorPage.getByTestId(`agent-name-${agentId}`)).toBeVisible();
      await expect(supervisorPage.getByTestId(`agent-team-${agentId}`)).toBeVisible();
      await expect(supervisorPage.getByTestId(`agent-state-${agentId}`)).toHaveAttribute(
        'data-state',
        /^(Offline|Available|Busy|Break|Lunch|Training|ACW|DND)$/,
      );
      await expect(supervisorPage.getByTestId(`agent-since-${agentId}`)).toBeVisible();
    } finally {
      await supervisorPage.context().close();
      await agentContext.close();
    }
  });
});
