import { randomUUID } from 'node:crypto';

import { expect, type Locator, type Page, test } from '@playwright/test';

import {
  API_BASE,
  apiFetch,
  APP_BASE,
  loginApi,
  makeUniquePngBuffer,
  mountBrowserSession,
} from './helpers';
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
test('buyer and supplier negotiate in a new room', async ({ page: p }) => {
  const main = p.locator('main'),
    name = tag();
  await open(p, 'buyer', 'buyer');

  await go(p, 'buyer/rfqs/new');
  await p.getByPlaceholder(/Ví dụ: Áo mưa/).fill('LED ' + name);
  await p
    .getByText(/Tôi không biết – Nhờ CVC/)
    .first()
    .click();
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
  const request = p.url().split('/').pop();
  const profile = await apiFetch<{ supplier?: { id: string }; id: string }>(
    '/api/v1/supplier/profile',
    { token: (await loginApi('supplier@cvc.dev')).accessToken },
  );
  const invitation = await apiFetch('/api/v1/admin/sourcing-requests/' + request + '/invite', {
    method: 'POST',
    token: (await loginApi('admin@cvc.dev')).accessToken,
    body: { supplierIds: [profile.body.supplier?.id ?? profile.body.id] },
  });
  expect(invitation.ok).toBeTruthy();
  await open(p, 'supplier', 'supplier');
  await go(p, 'supplier/requests');
  const row = main.locator('tr').filter({ hasText: name });
  await row.getByRole('button', { name: /Gửi báo giá/ }).click();
  const modal = p.getByRole('dialog');
  await modal.locator('input').first().fill('50000');
  await save(p, '/' + request + '/quotes', btn(p, /Xác nhận gửi báo giá/));
  await open(p, 'buyer', 'buyer');
  await go(p, 'buyer/rfqs/' + request);
  await btn(p, /Chọn báo giá này/).click();
  const accepted = await save(
    p,
    '/select-quote',
    p.getByRole('button', { name: /Chọn báo giá này/ }).last(),
  );
  const order = (await accepted.json()).order.id;
  await go(p, 'buyer/orders/' + order);
  const summary = p.locator('summary').filter({ hasText: /Lịch sử đề nghị giá/ });
  await summary.click();
  await p.getByLabel('Đơn giá đề nghị').first().fill('49000');
  await save(p, '/offers', btn(p, /Gửi đề nghị giá mới/));
  await open(p, 'supplier', 'supplier');
  await go(p, 'supplier/orders/' + order);
  await summary.click();
  await save(p, '/accept', btn(p, /Chấp nhận giá/));
  const details = p
    .locator('details')
    .filter({ hasText: /Điều khoản giao dịch/ })
    .first();
  await details.locator('summary').first().click();
  const inputs = details.locator('form input');
  await inputs.nth(0).fill(name);
  await inputs.nth(1).fill('LED 10W');
  await save(p, '/terms', btn(p, /Lưu điều khoản/));
  await save(p, '/terms/lock', btn(p, /Xác nhận & Khóa điều khoản/));
  await open(p, 'buyer', 'buyer');
  await go(p, 'buyer/orders/' + order);
  await details.locator('summary').first().click();
  await expect(inputs.first()).toHaveValue(name);
  const lock = await save(p, '/terms/lock', btn(p, /Xác nhận & Khóa điều khoản/));
  expect((await lock.json()).locked).toBe(true);
  const samples = () =>
    p
      .getByText(/^Mẫu thử( \(Samples\))?$/)
      .first()
      .click();
  await samples();
  await save(p, '/samples', btn(p, /Gửi yêu cầu mẫu thử/));
  await open(p, 'supplier', 'supplier');
  await go(p, 'supplier/orders/' + order);
  await samples();
  const upload = p.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().endsWith('/files/presign'),
  );
  await main
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: tag() + '.png',
      mimeType: 'image/png',
      buffer: makeUniquePngBuffer().buffer,
    });
  const photo = await save(p, '/upload', btn(p, /Cập nhật ảnh mẫu/));
  const file = await (await upload).json();
  expect(file.isPublic).toBe(false);
  expect(photo.request().postDataJSON().fileObjectId).toBe(file.fileId);
  const path = '/api/v1/files/' + file.fileId + '/download';
  for (const who of ['supplier', 'pending-kyc', 'sales']) {
    const res = await apiFetch(path, { token: (await loginApi(who + '@cvc.dev')).accessToken });
    expect(res.status, who).toBe(who === 'supplier' ? 200 : 404);
  }
  await p.getByPlaceholder('SF Express / DHL').fill('F7');
  await p.getByLabel(/Mã vận đơn \(Tracking No\)/).fill(tag());
  await save(p, '/ship', btn(p, /Tạo vận đơn giao hàng/));
  await open(p, 'buyer', 'buyer');
  await go(p, 'buyer/orders/' + order);
  await samples();
  const [download] = await Promise.all([
    p.waitForResponse((r) => r.url().endsWith(path) && r.request().method() === 'GET'),
    btn(p, /Xem ảnh .*tài liệu mẫu NCC gửi/).click(),
  ]);
  expect(download.status()).toBe(200);
  const link = await download.json();
  expect(link.expiresIn).toBe(300);
  expect(new URL(link.url).hostname).toBe('k92-s3');
  const image = await fetch(link.url);
  expect(image.status).toBe(200);
  expect(image.headers.get('content-type')).toBe('image/png');
  await save(p, '/receive', btn(p, /Xác nhận đã nhận mẫu/));
  await save(p, '/approve', btn(p, /Duyệt mẫu đạt yêu cầu/));
  await expect(btn(p, /Duyệt mẫu đạt yêu cầu/)).toHaveCount(0);
});
for (const id of ['participant', 'demo-participant-1', 'demo-participant-2', 'retailer', 'multi'])
  test(id + ' submits and cancels own withdrawal', async ({ page: p }) => {
    const role = id === 'retailer' ? 'retailer' : 'participant';
    await open(p, id, role);
    await go(p, role + '/wallet');
    const main = p.locator('main');
    await main.locator('input[placeholder="0"]').first().fill('100000');
    const note = tag();
    await main.locator('input').last().fill(note);
    const result = await (await save(p, '/me/withdrawals', btn(p, /Gửi yêu cầu rút tiền/))).json();
    expect(result.status).toBe('PENDING');
    await p.reload({ waitUntil: 'networkidle' });
    const cancel = btn(p, /Hủy yêu cầu rút/);
    await expect(p.getByRole('button', { name: /Hủy yêu cầu rút/ })).toHaveCount(1);
    const removed = await (await save(p, '/' + result.id + '/cancel', cancel)).json();
    expect(removed.status).toBe('CANCELLED');
    await p.reload({ waitUntil: 'networkidle' });
    await expect(cancel).toHaveCount(0);
  });
