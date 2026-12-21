import { expect, test } from '@playwright/test';

// Run only against the seeded Docker QA stack with an isolated Redis DB.
// The real 60-second cooldown is intentional. Never capture credentials.
const site = 'http://127.0.0.1:5173';
test.skip(
  process.env.RUN_J79 !== '1' || process.env.E2E_APP_URL !== site,
  'Local shared-IP QA only',
);
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

test('J7.9 shared IP isolates sessions and restores each limited route without a login', async ({
  browser,
}) => {
  test.setTimeout(160000);
  let waiting = 0;
  const cases = [
    { user: 'buyer', path: '/app/buyer/rfqs', limit: 'me' },
    { user: 'sales', path: '/app/staff/vn-intake', limit: 'auth/refresh' },
    { user: 'cn-sourcing', path: '/app/staff/cn-sourcing', limit: '' },
  ];
  await Promise.all(
    cases.map(async ({ user, path, limit }) => {
      const context = await browser.newContext({
        baseURL: site,
        viewport: { width: user === 'sales' ? 1440 : 360, height: 820 },
      });
      try {
        const login = await context.request.post('/api/v1/auth/login', {
          data: { email: user + '@cvc.dev', password: process.env.E2E_DEMO_PASSWORD },
        });
        expect(login.status()).toBe(200);
        let session = (await login.json()) as { accessToken: string; refreshToken: string };
        if (limit) {
          for (let i = 0; i < 100; i++) {
            const response =
              limit === 'me'
                ? await context.request.get('/api/v1/me', {
                    headers: { Authorization: 'Bearer ' + session.accessToken },
                  })
                : await context.request.post('/api/v1/auth/refresh', {
                    data: { refreshToken: session.refreshToken },
                  });
            expect(response.status()).toBe(200);
            if (limit !== 'me') session = await response.json();
            await response.dispose();
          }
        }
        if (!limit) await expect.poll(() => waiting, { timeout: 45000 }).toBe(2);
        const page = await context.newPage();
        await page.goto('/offline');
        await page.evaluate(
          (token) => sessionStorage.setItem('cvc.session.refresh', token),
          session.refreshToken,
        );
        const statuses: number[] = [];
        let redirected = false;
        page.on('framenavigated', (frame) => {
          if (frame === page.mainFrame() && new URL(frame.url()).pathname === '/login')
            redirected = true;
        });
        page.on('response', (r) => {
          if (new URL(r.url()).pathname === '/api/v1/' + (limit || 'me')) statuses.push(r.status());
        });
        await page.goto(path);
        if (limit) {
          await expect.poll(() => statuses[0]).toBe(429);
          waiting++;
          await expect(page.getByRole('status').filter({ hasText: /\d+/ }).first()).toBeVisible();
          expect(
            await page.evaluate(() => Boolean(sessionStorage.getItem('cvc.session.refresh'))),
          ).toBe(true);
        }
        await expect
          .poll(() => statuses.includes(200), { timeout: limit ? 90000 : 10000 })
          .toBe(true);
        await expect(page.locator('main').first()).toBeVisible();
        await expect(page).toHaveURL(site + path);
        expect(redirected).toBe(false);
        expect(statuses.filter((code) => code === 429)).toHaveLength(limit ? 1 : 0);
      } finally {
        await context.close();
      }
    }),
  );
});
