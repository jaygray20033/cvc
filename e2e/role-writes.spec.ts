import { randomUUID } from 'node:crypto';

import { expect, type Page, test } from '@playwright/test';

import { API_BASE, APP_BASE, loginApi, mountBrowserSession } from './helpers';

test.describe('F7 account writes on isolated Docker fixtures', () => {
  test.skip(process.env.RUN_ROLE_WRITES !== '1', 'Opt in on the isolated fixture stack');
  test.beforeAll(() => {
    expect(APP_BASE).toBe('http://127.0.0.1:5192');
    expect(API_BASE).toBe('http://api:3000');
    expect(new URL(process.env.DATABASE_URL ?? '').host.split(':')[0]).toBe('k92-db');
    expect(process.env.MAIL_HOST).toBe('k92-mail');
  });
  const accounts: Record<string, string[]> = {
    multi: ['participant', 'retailer', 'supplier', 'buyer'],
    buyer: ['buyer'],
    participant: ['participant'],
    retailer: ['retailer'],
    supplier: ['supplier'],
    sales: ['staff'],
    'vn-lead': ['staff'],
    'cn-sourcing': ['staff'],
    'cn-lead': ['staff'],
    inspector: ['staff'],
    'pending-kyc': ['buyer'],
    'demo-participant-1': ['participant'],
    'demo-participant-2': ['participant'],
  };
  async function write(page: Page, path: string, action: () => Promise<unknown>, method = 'POST') {
    const [res] = await Promise.all([
      page.waitForResponse(
        (r) => r.request().method() === method && new URL(r.url()).pathname.endsWith(path),
        { timeout: 10000 },
      ),
      action(),
    ]);
    expect(res.ok(), path + ' ' + res.status()).toBe(true);
    return res;
  }
  for (const [id, roles] of Object.entries(accounts)) {
    test(id + ' saves profile and writes by role', async ({ page }) => {
      page.setDefaultTimeout(12000);
      await mountBrowserSession(page, await loginApi(id + '@cvc.dev'));
      await page.goto('/app/account/profile');
      const tag = 'QA-' + randomUUID().slice(0, 8);
      const name = page.locator('input[name=displayName]');
      await expect(name).toBeVisible();
      await expect(name).not.toHaveValue('');
      const address = page.locator('input[name=address]');
      const registration = page.locator('input[name=businessRegNo]');
      if (id === 'multi' && (await registration.isVisible())) {
        const before = await registration.inputValue();
        await registration.fill('');
        await page.locator('form:has(input[name=address]) button[type=submit]').click();
        await expect(registration).toHaveAttribute('aria-invalid', 'true');
        await registration.fill(before);
      }
      await address.fill(tag);
      for (const field of ['taxId', 'businessRegNo']) {
        const input = page.locator('input[name=' + field + ']');
        if ((await input.isVisible()) && !(await input.inputValue()))
          await input.fill(
            '99' + parseInt(tag.slice(3), 16).toString().padStart(10, '0').slice(-8),
          );
      }
      await write(
        page,
        '/me/profile',
        () => page.locator('form:has(input[name=address]) button[type=submit]').click(),
        'PUT',
      );
      await page.reload();
      await expect(address).toHaveValue(tag);
      const bank = page.locator('form:has(input[name=accountNo])');
      await bank.locator('input[name=bankName]').fill(tag);
      await bank.locator('input[name=holderName]').fill(await name.inputValue());
      await bank
        .locator('input[name=accountNo]')
        .fill('901' + parseInt(tag.slice(3), 16).toString().padStart(10, '0'));
      await bank.locator('input[type=checkbox]').uncheck();
      await write(page, '/me/bank-accounts', () => bank.locator('button[type=submit]').click());
      await expect(page.locator('li').filter({ hasText: tag }).first()).toBeVisible();
      for (const [key, value] of Object.entries({
        receiverName: tag,
        phone: '0901234567',
        city: 'Hà Nội',
        district: 'Ba Đình',
        ward: 'Điện Biên',
        line: '12 ' + tag,
      }))
        await page.locator('input[name=' + key + ']').fill(value);
      await write(page, '/me/addresses', () =>
        page.locator('form:has(input[name=receiverName]) button[type=submit]').click(),
      );
      await page.reload();
      await expect(page.getByText('12 ' + tag, { exact: false }).first()).toBeVisible();
      for (const role of roles) {
        await test.step(role, async () => {
          if (id === 'multi') {
            const select = page.locator('#active-role-select');
            await expect(select).toBeVisible();
            if ((await select.inputValue()) !== role)
              await write(page, '/me/active-role', () => select.selectOption(role));
            await expect(select).toHaveValue(role);
            await page.reload();
            await expect(select).toHaveValue(role);
          }
          await page.goto('/app/' + role + '/messages');
          await page
            .getByRole('button', { name: /Tạo yêu cầu hỗ trợ|新建客服工单/ })
            .first()
            .click();
          const dialog = page.getByRole('dialog');
          await dialog
            .getByRole('textbox')
            .first()
            .fill(tag + ' ' + role);
          await dialog.locator('textarea').fill('Kiểm thử nội bộ ' + tag);
          const ticket = await write(page, '/support/tickets', () =>
            dialog.getByRole('button', { name: /Gửi yêu cầu hỗ trợ|提交工单/ }).click(),
          );
          const ticketId = ((await ticket.json()) as { id: string }).id;
          const reply = 'Phản hồi ' + tag + ' ' + role;
          await page.locator('main form textarea').fill(reply);
          await write(page, '/tickets/' + ticketId + '/messages', () =>
            page.getByRole('button', { name: /Gửi phản hồi|发送回复/ }).click(),
          );
          await expect(page.getByText(reply, { exact: true }).first()).toBeVisible();
          await expect
            .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
            .toBeLessThanOrEqual(1);
          if (role === 'retailer') {
            await page.goto('/app/retailer/store');
            await page
              .getByRole('button', { name: /Thêm điểm bán mới/ })
              .first()
              .click();
            await dialog.locator('input').first().fill(tag);
            await dialog.locator('input').nth(1).fill(tag.toUpperCase());
            await write(page, '/retail/stores', () =>
              dialog.locator('button[type=submit]').click(),
            );
            await expect(dialog).toBeHidden();
          }
          if (role === 'supplier') {
            await page.goto('/app/supplier/products', { waitUntil: 'networkidle' });
            await page
              .getByRole('button', { name: /Đăng sản phẩm mới/ })
              .first()
              .click();
            await dialog
              .locator('input')
              .first()
              .fill('Sản phẩm ' + tag);
            await dialog.locator('input').nth(2).fill('125');
            await write(page, '/supplier/products', () =>
              dialog.locator('button[type=submit]').click(),
            );
            await expect(dialog).toBeHidden();
          }
          if (role !== 'staff' || id === 'sales' || id === 'vn-lead') {
            const type =
              role === 'buyer'
                ? 'customer'
                : role === 'participant'
                  ? 'buyer'
                  : role === 'staff'
                    ? 'sales'
                    : role;
            await page.goto('/app/' + role + '/reports');
            await write(page, '/reports/' + type + '/export', () =>
              page
                .getByRole('button', { name: /Excel|xlsx/i })
                .first()
                .click(),
            );
            if (role === 'staff') {
              await page.reload();
              const download = page.getByRole('button', { name: /Tải xuống/ }).first();
              await expect(download).toBeVisible();
              const [file] = await Promise.all([page.waitForEvent('download'), download.click()]);
              expect(await file.failure()).toBeNull();
            }
          }
        });
      }
    });
  }
});
