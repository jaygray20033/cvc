import { expect, test } from '@playwright/test';

for (const width of [360, 1440]) {
  test('a failed translation recovers after a revision at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const sku = 'CVC-I51-001';
    let state: 'pending' | 'failed' | 'reviewed' = 'pending';
    await page.route('**/api/v1/public/products/' + sku, (route) =>
      route.fulfill({
        json: {
          id: 'i51',
          sku,
          name: state === 'pending' ? '茶杯' : '保温杯',
          category: null,
          spec: null,
          moq: 1,
          images: [],
          specs: [],
          leadTimeDays: null,
          publishedAt: null,
          translation: {
            vi: state === 'reviewed' ? { name: 'Bình giữ nhiệt' } : {},
            pending: state === 'pending',
            failed: state === 'failed',
            machine: false,
          },
        },
      }),
    );
    await page.goto('/san-pham/' + sku);
    await expect(page.getByRole('heading', { level: 1, name: '茶杯' })).toBeVisible();
    await expect(page.getByText('Bản gốc · Chờ bản dịch', { exact: true })).toBeVisible();
    state = 'failed';
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: '保温杯' })).toBeVisible();
    await expect(page.getByText('Bản gốc · Chưa dịch được', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Xem bản gốc', exact: true })).toHaveCount(0);
    state = 'reviewed';
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Bình giữ nhiệt' })).toBeVisible();
    await expect(page.getByText('Bản dịch đã duyệt', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Xem bản gốc', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: '保温杯' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  });

  test('Vietnamese and Chinese product views at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const sku = 'CVC-I43-001';
    await page.route('**/api/v1/public/products/' + sku, (route) =>
      route.fulfill({
        json: {
          id: 'i43',
          sku,
          name: '保温杯',
          category: null,
          spec: null,
          moq: 1,
          images: [],
          specs: [],
          leadTimeDays: null,
          publishedAt: null,
          options: [{ label: '颜色', values: ['蓝色', '白色'] }],
          translation: {
            vi: {
              name: 'Bình giữ nhiệt',
              'options.0.label': 'Màu',
              'options.0.values.0': 'Xanh',
              'options.0.values.1': 'Trắng',
            },
            machine: true,
            pending: false,
            failed: false,
          },
        },
      }),
    );
    await page.goto('/san-pham/' + sku);
    const heading = page.locator('h1').filter({ hasText: 'Bình giữ nhiệt' });
    await expect(heading).toBeVisible();
    await page.getByRole('radio', { name: 'Xanh' }).click();
    await page.getByRole('button', { name: 'Xem bản gốc', exact: true }).click();
    await expect(page.locator('h1').filter({ hasText: '保温杯' })).toBeVisible();
    await expect(page.getByRole('radio', { name: '蓝色' })).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('button', { name: 'Xem bản dịch', exact: true }).click();
    await expect(heading).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    await page.evaluate(() => localStorage.setItem('cvc.ui.locale', 'zh'));
    await page.reload();
    await expect(page.locator('h1').filter({ hasText: '保温杯' })).toBeVisible();
    await expect(heading).toHaveCount(0);
  });
}
