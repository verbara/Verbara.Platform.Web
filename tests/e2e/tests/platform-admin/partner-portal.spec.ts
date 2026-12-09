import { test, expect } from '../../fixtures/auth.fixture';
import { authenticatedPage } from '../../helpers/auth-session';
import { DEMO_SUPERVISOR } from '../../helpers/credentials';

/**
 * Partner Portal smoke tests.
 *
 * A supervisor holds no partner:* permission, so every partner route must redirect it to
 * /unauthorized. This proves the permission gates are wired without needing a partner-tenant
 * fixture. (The platform admin is no subject for this: its role carries every partner:*
 * permission — Platform's RoleTemplateSeeder — so the guards let it through.)
 *
 * TODO(v1.7.1): Add `partnerAdminPage` fixture once demo-reset.sh seeds a
 * partner tenant + partner admin user. Then expand these specs to cover full
 * CRUD flows (create customer, generate invoice, edit rate cards, etc.).
 */
test.describe('Partner Portal — Permission Gates', () => {
  const partnerRoutes = [
    '/admin/partner/customers',
    '/admin/partner/rate-cards',
    '/admin/partner/revenue',
    '/admin/partner/settings',
  ];

  for (const route of partnerRoutes) {
    test(`should redirect a user without partner permissions to /unauthorized at ${route}`, async ({
      browser,
    }) => {
      const page = await authenticatedPage(browser, DEMO_SUPERVISOR);
      try {
        await page.goto(route);
        await expect(page).toHaveURL(/\/unauthorized/);
      } finally {
        await page.context().close();
      }
    });
  }

  test('should not render Partner Portal sidebar group for platform admin', async ({
    platformAdminPage: page,
  }) => {
    await page.goto('/admin/users');
    // Partner Portal group is permission-gated — it should be absent for
    // a platform admin without partner:customer:view.
    await expect(page.getByTestId('sidebar-group-partner-portal')).toHaveCount(0);
  });

  test('customer detail route should also be permission-gated', async ({ browser }) => {
    const page = await authenticatedPage(browser, DEMO_SUPERVISOR);
    try {
      await page.goto('/admin/partner/customers/some-customer');
      await expect(page).toHaveURL(/\/unauthorized/);
    } finally {
      await page.context().close();
    }
  });
});
