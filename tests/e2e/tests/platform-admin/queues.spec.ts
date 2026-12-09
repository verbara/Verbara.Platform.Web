import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect } from '../../fixtures/auth.fixture';
import { ApiHelper } from '../../fixtures/api.fixture';
import { API_BASE, DEMO_ADMIN } from '../../helpers/credentials';
import { skipOnPlatformUpTo } from '../../helpers/platform-version';

/**
 * The queue's CSAT settings as the host freezes them (`queue-csat-config.v2.json`, change
 * `csat-reaches-the-customer`), read from the verbatim copy the unit tests use.
 */
const QUEUE_CSAT_FIXTURE = JSON.parse(
  readFileSync(
    resolve(process.cwd(), 'src/admin/queues/__fixtures__/queue-csat-config.json'),
    'utf-8',
  ),
) as { csat: string };
const FIXTURE_CSAT = (JSON.parse(QUEUE_CSAT_FIXTURE.csat) as { csat: Record<string, unknown> })
  .csat;

test.describe('Queues', () => {
  test.beforeEach(async ({ demoAdminPage: page }) => {
    await page.goto('/admin/queues');
  });

  test('should display queues page', async ({ demoAdminPage: page }) => {
    await expect(page.getByTestId('queues-page')).toBeVisible();
    await expect(page.getByTestId('queues-create-btn')).toBeVisible();
  });

  test('should show queues in data table', async ({ demoAdminPage: page, demoApiContext }) => {
    // The table only renders once there is at least one row, and the Customer tenant starts
    // empty ("No queues yet"). Seeding here keeps the test independent of demo-seed state
    // instead of asserting against data some other spec happened to leave behind.
    const api = new ApiHelper(demoApiContext, DEMO_ADMIN.tenantId);
    const res = await api.createQueue({ name: `E2E Table Queue ${Date.now()}` });
    const created = await res.json();

    await page.reload();
    await expect(page.getByTestId('data-table')).toBeVisible();

    await api.deleteQueue(created.id);
  });

  test('should create a queue', async ({ demoAdminPage: page, demoApiContext }) => {
    const api = new ApiHelper(demoApiContext, DEMO_ADMIN.tenantId);
    const name = `E2E Queue ${Date.now()}`;

    await page.getByTestId('queues-create-btn').click();
    await page.getByTestId('queue-form-name').fill(name);
    await page.getByTestId('queue-form-submit').click();

    // The list is paginated (10 per page) and ordered by createdAt ascending,
    // so the newly-created row may land on a later page. Filter by name via
    // the search input to make the assertion deterministic regardless of how
    // much leftover data exists from prior runs.
    await page.getByTestId('data-table-search').fill(name);
    await expect(page.getByText(name)).toBeVisible();

    const queues = await api.listQueues();
    const created = queues.find((q: any) => q.name === name);
    if (created) await api.deleteQueue(created.id);
  });

  test('should search queues', async ({ demoAdminPage: page, demoApiContext }) => {
    const api = new ApiHelper(demoApiContext, DEMO_ADMIN.tenantId);
    const name = `E2E Search Queue ${Date.now()}`;

    await api.createQueue({ name });
    await page.reload();

    await page.getByTestId('data-table-search').fill(name);
    await expect(page.getByText(name)).toBeVisible();

    const queues = await api.listQueues();
    const created = queues.find((q: any) => q.name === name);
    if (created) await api.deleteQueue(created.id);
  });

  test('should navigate to queue detail', async ({ demoAdminPage: page, demoApiContext }) => {
    const api = new ApiHelper(demoApiContext, DEMO_ADMIN.tenantId);
    const name = `E2E Detail Queue ${Date.now()}`;

    const res = await api.createQueue({ name });
    const created = await res.json();

    await page.reload();

    // Filter to the specific queue — with leftover data from prior runs,
    // the row may not be on page 1.
    await page.getByTestId('data-table-search').fill(name);
    await page.getByText(name).click();
    await expect(page).toHaveURL(/\/admin\/queues\//);

    await api.deleteQueue(created.id);
  });

  test('should navigate via sidebar', async ({ demoAdminPage: page }) => {
    await page.goto('/admin/system');
    await page.getByTestId('sidebar-group-communication').click();
    await page.getByTestId('sidebar-link-queues').click();
    await expect(page).toHaveURL(/\/admin\/queues/);
  });
});

test.describe('Queue CSAT settings (requires Platform with csat-reaches-the-customer)', () => {
  test('the CSAT tab saves the settings, Platform stores them, and the form shows them again', async ({
    demoAdminPage: page,
    demoApiContext,
  }) => {
    skipOnPlatformUpTo('v2.44.0', 'the queue CSAT config without promptTemplateId (Platform #781)');
    const api = new ApiHelper(demoApiContext, DEMO_ADMIN.tenantId);
    const created = (await (
      await api.createQueue({ name: `E2E CSAT Queue ${Date.now()}` })
    ).json()) as {
      id: string;
      csat?: unknown;
    };
    try {
      expect(created.csat, 'a new queue has no stored CSAT config').toBeNull();
      const queuePath = `/api/v1/admin/queues/${created.id}`;

      await page.goto(`/admin/queues/${created.id}`);
      await page.getByTestId('queue-detail-edit').click();
      await page.getByTestId('queue-form-csat-tab').click();
      await page.getByTestId('queue-form-csat-enabled').click();
      await page.getByTestId('queue-form-csat-preferred-channel').click();
      await page.getByTestId('queue-form-csat-preferred-channel-email').click();
      await page.getByTestId('queue-form-csat-sampling-rate').fill('30');

      const [saved] = await Promise.all([
        page.waitForResponse(
          (r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === queuePath,
        ),
        page.getByTestId('queue-form-submit').click(),
      ]);
      expect(saved.status(), 'the update is accepted').toBe(200);
      const body = saved.request().postDataJSON() as { csat?: unknown };
      expect(body.csat, 'the body carries the fixture config').toEqual(FIXTURE_CSAT);
      expect(((await saved.json()) as { csat?: unknown }).csat).toEqual(FIXTURE_CSAT);

      const stored = await demoApiContext.get(`${API_BASE}${queuePath}`);
      expect(stored.status()).toBe(200);
      expect(((await stored.json()) as { csat?: unknown }).csat, 'Platform stored it').toEqual(
        FIXTURE_CSAT,
      );

      // A fresh load reads the stored config back into the form.
      await page.reload();
      await page.getByTestId('queue-detail-edit').click();
      await page.getByTestId('queue-form-csat-tab').click();
      await expect(page.getByTestId('queue-form-csat-enabled')).toHaveAttribute(
        'aria-checked',
        'true',
      );
      await expect(page.getByTestId('queue-form-csat-sampling-rate')).toHaveValue('30');
      await page.getByTestId('queue-form-csat-preferred-channel').click();
      await expect(page.getByTestId('queue-form-csat-preferred-channel-email')).toHaveAttribute(
        'data-selected',
      );
    } finally {
      await api.deleteQueue(created.id);
    }
  });
});
