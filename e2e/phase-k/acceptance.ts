import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, type Page, test } from '@playwright/test';

export const acceptance = process.env.RUN_K93 === '1';

export async function capturePair(
  page: Page,
  screen: string,
  anchor = page.locator('main').first(),
) {
  if (!acceptance) return;
  const original = page.viewportSize()!;
  const scroll = await page.evaluate(() => window.scrollY);
  try {
    for (const width of [1440, 360]) {
      await page.setViewportSize({ width, height: width === 360 ? 800 : 960 });
      await expect(anchor).toBeVisible();
      await anchor.evaluate(
        async (el, center) => {
          await document.fonts.ready;
          el.scrollIntoView({ block: center ? 'center' : 'start', behavior: 'instant' });
          if (!center) window.scrollBy({ top: -85, behavior: 'instant' });
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          );
        },
        /^(08|11)-/.test(screen),
      );
      if (process.env.RUN_K92 === '1') {
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
          screen + ' at ' + width,
        ).toBeLessThanOrEqual(width);
        if (screen === '12-cn-compare' && width === 360) {
          const canReachLastColumn = await anchor
            .locator('table')
            .first()
            .evaluate((table) => {
              const box = table.parentElement!;
              const initial = box.scrollLeft;
              box.scrollLeft = box.scrollWidth;
              const reachable =
                box.scrollLeft > 0 && box.scrollLeft + box.clientWidth >= box.scrollWidth - 1;
              box.scrollLeft = initial;
              return reachable;
            });
          expect(canReachLastColumn).toBe(true);
        }
        await expect(
          page.getByRole('button', {
            name: /đổi vai|tua giờ|thiết lập demo|模拟操作|切换角色|重置演示|simulate day/i,
          }),
        ).toHaveCount(0);
        await expect(page.locator('main').first()).not.toContainText(
          /CVC[- ]Demo|Thiết lập demo|Đặt lại demo|Mô phỏng tình huống|演示模式|模拟场景|Đổi vai trò DEMO/i,
        );
      }
      await page.screenshot({
        path: test.info().outputPath('ui-' + screen + '-' + width + '.png'),
        animations: 'disabled',
        maskColor: '#64748b',
        mask: [
          page.locator('input[type=email],input[type=tel]'),
          page
            .getByText(
              /@cvc\.dev|j71-[a-z0-9]+-|wx-test|QA[A-Z0-9]{16}|古镇 12|CVC-RFQ-|J71 (buyer|vn_|cn_)/i,
            )
            .filter({ visible: true }),
          page.locator(
            'input[value*="@"],input[value*="wx-test"],input[value*="古镇"],input[value^="QA"]',
          ),
        ],
      });
    }
  } finally {
    await page.setViewportSize(original);
    await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'instant' }), scroll);
  }
}

export async function guardChina(page: Page, site: string) {
  const foreign = new Set<string>();
  if (acceptance) {
    const allowed = new Set([site, process.env.S3_ENDPOINT]);
    await page.context().route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (allowed.has(url.origin)) return route.continue();
      foreign.add(url.origin);
      return route.abort();
    });
    page.on('websocket', (socket) => {
      const url = new URL(socket.url());
      if (url.host !== new URL(site).host) foreign.add(url.origin);
    });
  }
  return () => expect([...foreign]).toEqual([]);
}

export async function checkWebBuild() {
  if (!acceptance) return;
  const dist = process.env.K93_WEB_DIST;
  if (!dist) throw new Error('K93_WEB_DIST must point to the Vite production build');
  const assets = join(dist, 'assets');
  const bundles = (await readdir(assets)).filter((name) => /\.(js|css)$/.test(name));
  expect(bundles.some((name) => /^CnSourcingWorkspacePage-.*\.js$/.test(name))).toBe(true);
  const demo =
    /70FA075672|CDAE76D93D|MH-B05|BD-5E|HD-03|simulateDay|CVC-Demo|Thiết lập demo|Đèn bulb LED kín nước|Đèn bulb LED 10W|Nạp mẫu 3 sẵn sàng|Đổi vai trò DEMO/i;
  for (const name of ['index.html', ...bundles.map((n) => 'assets/' + n)]) {
    const content = await readFile(join(dist, name), 'utf8');
    expect(demo.exec(content)?.[0], name).toBeUndefined();
  }
}
