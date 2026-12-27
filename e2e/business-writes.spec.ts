import { randomUUID } from 'node:crypto';

import { expect, type Locator, type Page, test } from '@playwright/test';

import {
  API_BASE,
  apiFetch,
  APP_BASE,
  createOpenCampaign,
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
const image = () => ({
  name: tag() + '.png',
  mimeType: 'image/png',
  buffer: makeUniquePngBuffer().buffer,
});
const accounts: Record<string, string[]> = {
  buyer: ['buyer'],
  'pending-kyc': ['buyer'],
  supplier: ['supplier'],
  retailer: ['retailer'],
  participant: ['participant'],
  'demo-participant-1': ['participant'],
  'demo-participant-2': ['participant'],
  sales: ['staff'],
  'vn-lead': ['staff'],
  'cn-lead': ['staff'],
  'cn-sourcing': ['staff'],
  inspector: ['staff'],
  multi: ['buyer', 'participant', 'retailer', 'supplier'],
};
for (const [id, roles] of Object.entries(accounts))
  test.describe(id, () => {
    test.describe.configure({ mode: 'default' });
    for (const role of roles)
      test(id + ' ' + role + ' writes', async ({ page: p }) => {
        await open(p, id, role);
        const main = p.locator('main'),
          name = tag();
        await go(p, role + '/notifications');
        const prefs = () =>
          p
            .getByText(/Cấu hình kênh nhận|接收渠道设置/)
            .first()
            .click();
        await prefs();
        const toggle = main.getByRole('switch', { name: /email|邮件|邮箱/i }).last();
        const prior = await toggle.getAttribute('aria-checked');
        expect(prior).toMatch(/true|false/);
        await save(p, '/me/notification-preferences', toggle);
        await p.reload({ waitUntil: 'networkidle' });
        if (!(await toggle.isVisible())) await prefs();
        await expect(toggle).toHaveAttribute('aria-checked', String(prior !== 'true'));
        await save(p, '/me/notification-preferences', toggle);
        await expect(toggle).toHaveAttribute('aria-checked', prior!);
        if (role === 'participant') {
          const lot = await createOpenCampaign((await loginApi('admin@cvc.dev')).accessToken, name);
          await go(p, 'participant/campaigns/' + lot.id);
          await main.locator('input').first().fill(String(lot.unitPrice));
          await btn(p, /Tính số lượng/).click();
          await save(p, '/participations', btn(p, /Xác nhận giữ chỗ/));
          await p.waitForURL('**/participant/participations/*');
          const contract = await (
            await save(p, '/' + p.url().split('/').pop(), btn(p, /Khởi tạo hồ sơ ký PDF/))
          ).json();
          const pdf = Buffer.from(
            '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n% ' + name + '\n%%EOF\n',
          );
          await save(p, '/signed-file', () =>
            main
              .locator('input[type=file]')
              .first()
              .setInputFiles({ name: name + '.pdf', mimeType: 'application/pdf', buffer: pdf }),
          );
          // Admin is outside the 13 user accounts. Confirm only the contract created for this fixture.
          expect(contract.parties.length).toBeGreaterThan(0);
          for (const party of contract.parties) {
            const approval = await apiFetch(
              '/api/v1/admin/contracts/' + contract.id + '/parties/' + party.id + '/confirm',
              {
                method: 'POST',
                token: (await loginApi('admin@cvc.dev')).accessToken,
                body: { note: name },
              },
            );
            expect(approval.ok).toBeTruthy();
          }
          await p.reload({ waitUntil: 'networkidle' });
          await save(p, '/pay', btn(p, /Lấy thông tin tài khoản/));
          await main.locator('input[type=file]').first().setInputFiles(image());
          const inputs = main.locator('input[type=text]');
          await inputs.nth(-2).fill('QA BANK');
          await inputs.last().fill(name);
          await save(p, '/proof', btn(p, /Gửi minh chứng thanh toán/));
          await p.reload({ waitUntil: 'networkidle' });
          await expect(main.locator('input[type=file]')).toHaveCount(0);
        }
        if (role === 'supplier') {
          await go(p, 'supplier/profile');
          const input = main.locator('input').first();
          const old = await input.inputValue();
          await input.fill(old + ' ' + name);
          await save(p, '/supplier/profile', btn(p, /Lưu thông tin doanh nghiệp/));
          await p.reload({ waitUntil: 'networkidle' });
          await expect(input).toHaveValue(old + ' ' + name);
          await input.fill(old);
          await save(p, '/supplier/profile', btn(p, /Lưu thông tin doanh nghiệp/));
        }
        if (['sales', 'vn-lead'].includes(id)) {
          await go(p, 'staff/network');
          await main.locator('input').first().fill(name);
          await main.locator('input[type=email]').fill(name + '@example.test');
          await save(p, '/crm/contacts', btn(p, /Thêm vào CRM/));
          await p.reload({ waitUntil: 'networkidle' });
          await expect(main.getByText(name, { exact: true }).first()).toBeVisible();
          await btn(p, /Ghi nhận cuộc gọi/).click();
          const modal = p.getByRole('dialog');
          await modal.locator('input').first().fill(name);
          await save(p, '/activities', modal.getByRole('button', { name: /Lưu/ }));
        }
        if (id === 'inspector') {
          await go(p, 'staff/inspection');
          await main.locator('input').first().fill(name);
          const store = main.locator('select').first();
          await store.selectOption({
            label: await store
              .locator('option')
              .filter({ hasText: 'An Nhiên' })
              .first()
              .innerText(),
          });
          await save(p, '/inspector/visits', btn(p, /Mở phiên kiểm tra mới/));
          await main.locator('input[type=number]').first().fill('1');
          await save(p, '/photos', () =>
            main.locator('input[type=file]').first().setInputFiles(image()),
          );
          await save(p, '/counts', btn(p, /Gửi kết quả kiểm đếm/));
        }
        if (role === 'buyer') {
          await go(p, 'buyer/funding');
          await main.locator('[name=businessName]').fill(name);
          await main.locator('[name=contactName]').fill('QA Test');
          await main.locator('[name=contactPhone]').fill('0900000000');
          await main.locator('[name=contactEmail]').fill(name + '@example.test');
          await main.locator('input[placeholder="0.00"]').fill('100000');
          await main
            .locator('textarea')
            .first()
            .fill('Kiểm thử hồ sơ ' + name);
          await main.locator('[name=acceptDisclaimer]').check();
          await save(p, '/funding/applications', btn(p, /Gửi hồ sơ thẩm định/));
        }
        if (role === 'retailer') {
          await go(p, 'retailer/catalog');
          await main.locator('a[href*="/retailer/catalog/"]').first().click();
          await main.locator('textarea').first().fill(name);
          const registration = await (
            await save(p, '/retail/registrations', main.locator('button[type=submit]').first())
          ).json();
          await p.waitForURL('**/retailer/store?**');
          const allowed = await apiFetch(
            '/api/v1/admin/retail/registrations/' + registration.id + '/approve',
            {
              method: 'POST',
              token: (await loginApi('admin@cvc.dev')).accessToken,
              body: {},
              idempotencyKey: randomUUID(),
            },
          );
          expect(allowed.ok).toBe(true);
          await p.reload({ waitUntil: 'networkidle' });
          await save(
            p,
            '/retail-registration/' + registration.id,
            btn(p, /Mở hồ sơ thỏa thuận ký/),
          );
          const pdf = Buffer.from(
            '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n% ' + name + '\n%%EOF\n',
          );
          await save(p, '/signed-file', () =>
            main
              .locator('input[type=file]')
              .first()
              .setInputFiles({ name: name + '.pdf', mimeType: 'application/pdf', buffer: pdf }),
          );
        }
        if (role === 'buyer') {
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
        }
        if (role === 'buyer' && id !== 'pending-kyc') {
          const requestId = p.url().split('/').pop();
          await open(p, id === 'multi' ? 'vn-lead' : 'sales', 'staff');
          await go(p, 'staff/vn-intake');
          await p.getByPlaceholder(/Nhập CVC-RFQ/).fill(name);
          await expect(main).toContainText(name);
          await save(p, '/' + requestId + '/claim', btn(p, /Nhận xử lý phiếu/));
          await go(p, 'staff/vn-intake/' + requestId);
          await p.getByPlaceholder(/Đã gọi Zalo/).fill('Xác nhận thông số ' + name);
          await save(p, '/contact-logs', btn(p, /Chỉ ghi nhật ký/));
        }
        if (id === 'pending-kyc') {
          await go(p, 'account/kyc');
          for (let i = 0; i < 3; i++)
            await save(p, '/confirm', () =>
              main.locator('input[type=file]').nth(i).setInputFiles(image()),
            );
        }
        if (id.startsWith('cn-')) {
          await go(p, 'staff/sourcing-warehouse');
          await btn(p, /供应商与工厂名录|Danh bạ/).click();
          await btn(p, /查看档案|Xem hồ sơ/).click();
          const note = p.locator('textarea[name=summary]');
          await note.fill(name);
          await save(
            p,
            '/contacts',
            p.locator('form:has(textarea[name=summary]) button[type=submit]'),
          );
          await expect(p.getByText(name, { exact: true }).first()).toBeVisible();
        }

        if (id === 'retailer') {
          await go(p, 'retailer/pos');
          const form = main.locator('form').first();
          await form.locator('input').first().fill('CVC-004');
          await save(p, '/sales/scan', form.locator('button[type=submit]'));
          await main.getByText('Nhập tay', { exact: true }).first().click();
          await form.locator('input').first().fill('CVC-004');
          await save(p, '/retail/sales', form.locator('button[type=submit]'));
          await main.getByText('Import CSV', { exact: true }).first().click();
          await main
            .locator('textarea')
            .first()
            .fill(
              'sku,quantity,unitPrice,soldAt,clientRef\nCVC-004,1,150000,' +
                new Date().toISOString() +
                ',' +
                name,
            );
          const preview = await save(p, '/sales/import', btn(p, /Xem trước & Kiểm tra lỗi/));
          expect((await preview.json()).failedRows).toBe(0);
          const committed = await save(p, '/sales/import', btn(p, /Xác nhận ghi sổ/));
          expect((await committed.json()).successRows).toBe(1);
        }

        if (id === 'buyer' || id === 'supplier') {
          if (id === 'buyer') await open(p, id, id);
          const orders = await apiFetch<{
            items: { id: string; status: string; orderNo: string }[];
          }>('/api/v1/orders?status=SHIPPING', {
            token: (await loginApi(id + '@cvc.dev')).accessToken,
          });
          const order = orders.body.items.find((o) => o.orderNo === 'CVC-ORD-2026-001');
          expect(order).toBeTruthy();
          await go(p, id + '/orders/' + order!.id);
          const box = p.locator('textarea[name=body]:visible');
          await box.fill(name);
          await save(
            p,
            '/messages',
            box.locator('xpath=ancestor::form').locator('button[type=submit]'),
          );
          await p.reload({ waitUntil: 'networkidle' });
          await expect(main.getByText(name, { exact: true }).first()).toBeVisible();
        }
      });
  });
