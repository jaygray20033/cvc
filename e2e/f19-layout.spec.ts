import { chromium, expect, test } from '@playwright/test';

import { APP_BASE, loginApi, mountBrowserSession } from './helpers';
import { endpoint, localK92 } from './phase-k/journey';

test.skip(!localK92, 'Requires the isolated K92 database and seed accounts');
test.use({ trace: 'off' });

for (const role of ['buyer', 'supplier'] as const) {
  test('F19 keeps ' + role + ' form actions clear of fixed bars', async () => {
    expect(new URL(APP_BASE).hostname).toBe('127.0.0.1');
    const browser = await chromium.connect(endpoint);
    try {
      for (const [width, height] of [
        [1366, 768],
        [360, 800],
        [812, 375],
      ] as const) {
        const page = await browser.newPage({
          baseURL: APP_BASE,
          viewport: { width, height },
          isMobile: width < 1000,
          hasTouch: width < 1000,
          serviceWorkers: 'block',
        });
        await mountBrowserSession(page, await loginApi(role + '@cvc.dev'));
        await page.goto(role === 'buyer' ? '/app/buyer/rfqs/new' : '/app/supplier/storefront');
        const action = page.locator('main form button[type=submit]').last();
        await expect(action).toBeEnabled();
        await page.evaluate(() => document.fonts.ready);
        await page.keyboard.press('Tab');
        await action.evaluate((el) => {
          const bar = document.querySelector('[data-mobile-nav]')!.getBoundingClientRect();
          const edge = bar.height
            ? bar.top
            : document.querySelector('header')!.getBoundingClientRect().bottom;
          const rect = el.getBoundingClientRect();
          window.scrollBy({ top: rect.top + rect.height / 2 - edge, behavior: 'instant' });
          el.focus();
        });
        await expect
          .poll(() =>
            action.evaluate((el) => {
              const r = el.getBoundingClientRect();
              return (
                document.activeElement === el &&
                [r.top + 4, r.bottom - 4].every((y) =>
                  el.contains(document.elementFromPoint(r.left + r.width / 2, y)),
                )
              );
            }),
          )
          .toBe(true);
        await page.close();
      }
    } finally {
      await browser.close();
    }
  });
}

test('F19 keeps the original search accessible without a floating copy on short screens', async () => {
  expect(new URL(APP_BASE).hostname).toBe('127.0.0.1');
  const browser = await chromium.connect(endpoint);
  try {
    const page = await browser.newPage({
      baseURL: APP_BASE,
      viewport: { width: 812, height: 375 },
      isMobile: true,
      hasTouch: true,
      serviceWorkers: 'block',
    });
    await page.goto('/', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('discovery-search')).toBeVisible();
    await expect(page.locator('a[href^="/san-pham/"]').first()).toBeAttached();
    const search = page.getByTestId('discovery-search');
    await search.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await expect(search).toBeInViewport();
    await page.evaluate(() =>
      window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }),
    );
    const floating = page.getByTestId('discovery-sticky-search');
    await expect(floating).toBeAttached();
    await expect(floating).toBeHidden();
    await page.setViewportSize({ width: 360, height: 800 });
    await expect(floating).toBeVisible();
  } finally {
    await browser.close();
  }
});
