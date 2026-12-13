import { expect, test } from '@playwright/test';

import { loginApi, mountBrowserSession } from './helpers';

for (const width of [1440, 360]) {
  test('H6 compares four published suppliers at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await mountBrowserSession(page, await loginApi('buyer@cvc.dev'));
    const base = '**/api/v1/sourcing-requests/h6-fixture';
    await page.route(base, (route) =>
      route.fulfill({
        json: {
          id: 'h6-fixture',
          requestNo: 'H6',
          title: 'Fixture',
          status: 'QUOTED',
          quantity: 10,
          progressStep: 4,
        },
      }),
    );
    await page.route(base + '/quotes', (route) => route.fulfill({ json: { quotes: [] } }));
    await page.route(base + '/proposals/p3/select', (route) => {
      expect(route.request().method()).toBe('POST');
      return route.fulfill({ json: { orderId: 'h6-order', dealRoomId: 'h6-room' } });
    });
    await page.route(base + '/proposals', (route) =>
      route.fulfill({
        json: Array.from({ length: 4 }, (_, i) => ({
          id: 'p' + i,
          optionLabel: 'NCC 0' + (i + 1),
          displayUnitPriceVnd: '35000',
          displayUnitPriceCny: '10',
          moq: 10,
          specComparisonRows: [
            {
              key: 'length',
              label: 'Length',
              unit: 'mm',
              requested: '10',
              offered: i ? '12' : '10',
              matches: !i,
            },
          ],
        })),
      }),
    );
    await page.goto('/app/buyer/rfqs/h6-fixture');
    const table = page
      .getByRole('table')
      .filter({ has: page.getByRole('columnheader', { name: 'NCC 04' }) });
    await expect(table.getByRole('columnheader')).toHaveCount(5);
    const criterion = table.getByRole('rowheader', { name: 'Length' });
    const before = await criterion.boundingBox();
    await table.evaluate((el) => {
      el.parentElement!.scrollLeft = el.scrollWidth;
    });
    const after = await criterion.boundingBox();
    expect(
      after!.x,
      await criterion.evaluate((el) =>
        JSON.stringify(
          [el, el.parentElement!, el.closest('table')!, el.closest('table')!.parentElement!].map(
            (n) => [
              n.tagName,
              n.clientWidth,
              getComputedStyle(n).display,
              getComputedStyle(n).position,
              getComputedStyle(n).left,
              getComputedStyle(n).overflow,
            ],
          ),
        ),
      ),
    ).toBeCloseTo(before!.x, 0);
    if (width === 360)
      expect(await table.evaluate((el) => el.parentElement!.scrollLeft)).toBeGreaterThan(0);
    await table.getByRole('button').last().click();
    const confirmation = page.getByRole('dialog');
    await expect(confirmation).toContainText('NCC 04');
    await confirmation
      .getByRole('button', { name: await table.getByRole('button').last().innerText() })
      .click();
    await expect(page).toHaveURL(/\/app\/buyer\/orders\/h6-order$/);
  });
}
