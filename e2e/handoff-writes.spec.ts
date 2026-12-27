import { randomUUID } from 'node:crypto';

import { expect, type Locator, type Page, test } from '@playwright/test';

import { API_BASE, APP_BASE, loginApi, mountBrowserSession } from './helpers';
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
test('UI handoff from buyer to VN and Chinese sourcing', async ({ page: p }, info) => {
  const main = p.locator('main'),
    name = tag();
  const mobile = info.project.name.includes('mobile');
  await open(p, 'buyer', 'buyer');

  await go(p, 'buyer/rfqs/new');
  await p.getByPlaceholder(/Ví dụ: Áo mưa/).fill('LED ' + name);
  await btn(p, /Xem danh sách/).click();
  await btn(p, /Đèn thành phẩm/).click();
  await p.getByPlaceholder('Giá trị', { exact: true }).first().fill('10');
  await main.locator('input[type=number]').first().fill('150');
  await p.getByPlaceholder('Nguyễn Văn A').fill('QA nội bộ');
  const company = p.getByPlaceholder(/Công ty TNHH/);
  if (await company.isVisible()) await company.fill('QA Company');
  await main
    .locator('input[type=email]')
    .first()
    .fill(name + '@example.test');
  await save(p, '/sourcing-requests', btn(p, /Gửi yêu cầu chính thức/));
  await p.waitForURL(/rfqs\/(?!new)[^/]+$/);
  await expect(main).toContainText(name);
  const requestId = p.url().split('/').pop();
  await open(p, mobile ? 'vn-lead' : 'sales', 'staff');
  await go(p, 'staff/vn-intake');
  await p.getByPlaceholder(/Nhập CVC-RFQ/).fill(name);
  await expect(main).toContainText(name);
  await save(p, '/' + requestId + '/claim', btn(p, /Nhận xử lý phiếu/));
  await go(p, 'staff/vn-intake/' + requestId);

  for (let i = 1; i <= 5; i++)
    await p.getByRole('checkbox', { name: new RegExp('^' + i + '[.]') }).check();
  await btn(p, /Gửi sang TQ|Xuất phiếu song ngữ/).click();
  const sent = await (await save(p, '/dispatch-cn', btn(p, /^Xác nhận gửi$/))).json();
  expect(sent.dispatchedTask.teamCode).toBe('CN01');
  await open(p, mobile ? 'cn-lead' : 'cn-sourcing', 'staff');
  await go(p, 'staff/cn-sourcing/' + sent.dispatchedTask.id);
  await save(p, '/accept', btn(p, /接单处理|Nhận xử lý|Nhận phiếu/));
  await p.getByTestId('cn-supplier-option-card-1').getByTestId('cn-productName').fill('LED 10W');
  await save(p, '/progress', btn(p, /保存草稿|Lưu nháp|Lưu tiến độ/));
  await p.reload({ waitUntil: 'networkidle' });
  await expect(
    p.getByTestId('cn-supplier-option-card-1').getByTestId('cn-productName'),
  ).toHaveValue('LED 10W');
});
