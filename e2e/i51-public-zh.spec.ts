import { expect, test } from '@playwright/test';

// Read-only check for a supplied web origin. This does not simulate a mainland network.
test('Chinese public pages at 360px work without external dependencies', async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const external = new Set<string>();
  await page.setViewportSize({ width: 360, height: 800 });
  await page.addInitScript(() => localStorage.setItem('cvc.ui.locale', 'zh'));
  await page.route('**/*', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) {
      external.add(url.hostname);
      return route.abort();
    }
    return ['GET', 'HEAD', 'OPTIONS'].includes(request.method()) ? route.continue() : route.abort();
  });
  for (const path of ['/', '/login', '/market', '/gian-hang']) {
    await test.step(path, async () => {
      const response = await page.goto(path);
      expect(response?.status()).toBe(200);
      await expect(page.locator('html')).toHaveAttribute('lang', 'zh');
      await expect(page.locator('body')).toContainText(/\p{Script=Han}/u);
      if (path === '/login') await expect(page.locator('input[type=password]')).toBeVisible();
      else await expect(page.locator('main')).toBeVisible();
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        360,
      );
      const linked = await page
        .locator('link[rel="preconnect"],link[rel="stylesheet"]')
        .evaluateAll((nodes) =>
          nodes.map((node) => new URL((node as HTMLLinkElement).href).origin),
        );
      for (const link of linked) if (link !== origin) external.add(new URL(link).hostname);
    });
  }
  expect([...external]).toEqual([]);
});
