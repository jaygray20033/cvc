import { randomUUID } from 'node:crypto';

import { expect, type Locator, type Page, test } from '@playwright/test';

import { API_BASE, APP_BASE, loginApi, makeUniquePngBuffer, mountBrowserSession } from './helpers';
test.skip(process.env.RUN_ROLE_WRITES !== '1', 'Only isolated Docker');
test.beforeAll(() => {
  expect(APP_BASE).toBe('http://127.0.0.1:5192');
  expect(API_BASE).toBe('http://api:3000');
  const db = new URL(process.env.DATABASE_URL ?? '');
  expect([db.hostname, db.pathname, process.env.MAIL_HOST]).toEqual(['k92-db', '/k92', 'k92-mail']);
});
const tag = () => 'F7-' + randomUUID().slice(0, 8);
const btn = (p: Page, name: RegExp) => p.getByRole('button', { name }).first();
async function save(p: Page, path: string, click: Locator | (() => Promise<unknown>)) {
  const [r] = await Promise.all([
    p.waitForResponse(
      (r) =>
        !['OPTIONS', 'GET'].includes(r.request().method()) &&
        new URL(r.url()).pathname.endsWith(path),
      { timeout: 25000 },
    ),
    typeof click === 'function' ? click() : click.click(),
  ]);
  expect(r.ok(), path + ' ' + r.status() + ' ' + (r.ok() ? '' : (await r.json()).code)).toBe(true);
  return r;
}
async function open(p: Page, id: string, role: string) {
  p.setDefaultTimeout(18000);
  await mountBrowserSession(p, await loginApi(id + '@cvc.dev'));
  if (id === 'multi') {
    await p.goto('/app/account/profile', { waitUntil: 'networkidle' });
    const select = p.locator('#active-role-select');
    if ((await select.inputValue()) !== role)
      await save(p, '/me/active-role', () => select.selectOption(role));
    await expect(select).toHaveValue(role);
  }
}
async function go(p: Page, path: string) {
  await p.goto('/app/' + path, { waitUntil: 'networkidle' });
}

test('POS reverse and return against two distinct original invoices', async ({ page: p }) => {
  await open(p, 'retailer', 'retailer');
  const main = p.locator('main');
  async function sell() {
    await go(p, 'retailer/pos');
    const form = main.locator('form').first();
    await form.locator('input').first().fill('CVC-004');
    return (await save(p, '/sales/scan', form.locator('button[type=submit]'))).json();
  }
  const original = await sell();
  await main
    .locator('tr')
    .filter({ hasText: original.saleNo })
    .getByRole('button', { name: /Đảo giao dịch/ })
    .click();
  const modal = p.getByRole('dialog');
  await modal.locator('textarea').fill(tag());
  await save(
    p,
    '/' + original.id + '/reverse',
    modal.getByRole('button', { name: /Đảo giao dịch/ }),
  );
  const sale = await sell();
  await go(p, 'retailer/settlements');
  await main
    .getByText(/Báo hàng lỗi/)
    .first()
    .click();
  const panel = main.locator('form').filter({ hasText: /Hóa đơn bán gốc/ });
  await panel.locator('select').first().selectOption(sale.id);
  await panel.locator('select').nth(1).selectOption({ index: 1 });
  await panel.locator('textarea').fill(tag());
  await panel
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: tag() + '.png',
      mimeType: 'image/png',
      buffer: makeUniquePngBuffer().buffer,
    });
  const r = await save(p, '/retail/returns', btn(p, /Gửi yêu cầu trả hàng lỗi/));
  expect(r.request().postDataJSON().saleId).toBe(sale.id);
});
