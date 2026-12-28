import { createHash } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

import { expect, type Page, test } from '@playwright/test';

import type { client } from './journey';

async function digest(path: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}
async function pixels(file: string) {
  const sharp = createRequire(resolve('apps/api/package.json'))('sharp') as (path: string) => {
    ensureAlpha(): { raw(): { toBuffer(): Promise<Buffer> } };
  };
  return createHash('sha256')
    .update(await sharp(file).ensureAlpha().raw().toBuffer())
    .digest('hex');
}
// Isolated K9.2 fixture only. Keep the source files outside Git.
export async function companyHandoff(
  page: Page,
  sales: Page,
  api: ReturnType<typeof client>,
  path: string,
  buyer?: Page,
  concurrent = false,
) {
  expect(statSync('/tmp/profile.pdf').size).toBe(150 * 1024 * 1024);
  const cardUI = page.getByTestId('cn-supplier-option-card-1');
  await expect(cardUI).toBeVisible();
  for (const group of ['factory', 'profile']) {
    const response = page.waitForResponse(
      (r) => r.url().endsWith('/confirm') && r.request().method() === 'POST',
      { timeout: 150000 },
    );
    const control = cardUI.getByTestId('company-file-' + group);
    await control.setInputFiles(
      group === 'factory' ? '/tmp/factory-efc6.png' : '/tmp/profile.pdf',
      { timeout: 90000 },
    );
    const res = await response;
    expect(res.status()).toBe(200);
    const key = new URL(res.url()).pathname.split('/').at(-2);
    await expect
      .poll(async () => (await api<{ scanStatus: string }>('/files/' + key)).scanStatus, {
        timeout: 60000,
      })
      .toBe('CLEAN');
  }
  const save = page.waitForResponse(
    (r) => r.url().endsWith('/progress') && r.request().method() === 'PATCH',
  );
  await page
    .getByRole('button', { name: /保存草稿/ })
    .last()
    .click();
  expect((await save).status()).toBe(200);
  await page.reload();
  await expect(cardUI).toContainText('profile.pdf');
  await expect(cardUI).toContainText('factory-efc6.png');
  await cardUI.getByRole('checkbox', { name: /我已核对国家/ }).check();
  for (const box of await cardUI.locator('[data-testid^=cn-check-]').all()) await box.check();
  await cardUI.locator('[data-entry=reviewD]').check();
  await expect(cardUI.getByTestId('cn-batch-select')).toBeEnabled();
  await cardUI.getByTestId('cn-batch-select').check();
  await page.getByRole('button', { name: /提交寻源结果回越南/ }).click();
  const sending = page.waitForResponse((r) => r.url().endsWith('/submit-results'));
  await page.getByTestId('cn-confirm-batch').click();
  const sentResponse = await sending;
  expect(sentResponse.status()).toBe(200);
  await sales.goto('http://127.0.0.1:5192/app' + path, { waitUntil: 'domcontentloaded' });
  await sales.locator('#tab-optionsTab').click();
  await sales.locator('[aria-controls^="offer-"]').first().click();
  const panel = sales.getByTestId('vn-company-files');
  await expect(panel).toBeVisible();
  await expect
    .poll(() => panel.locator('img').evaluate((el) => (el as HTMLImageElement).naturalWidth))
    .toBe(2200);
  if (buyer) {
    const button = (name: string) => sales.getByRole('button', { name, exact: true });
    const pending = sales.locator('[id^="review-material-"]');
    await pending.first().getByRole('button', { name: 'Giữ nội bộ' }).click();
    await expect(pending.first().getByRole('button', { name: 'Giữ nội bộ' })).toHaveCount(0);
    for (const group of ['factory', 'profile']) {
      const result = sales.waitForResponse((r) => r.url().endsWith('/prepare-company'));
      await panel.getByTestId('stage-' + group).click();
      const staged = await result;
      expect(staged.status()).toBe(200);
      const card = sales.locator('#review-material-' + (await staged.json()).id);
      const checks = card.getByRole('checkbox');
      const share = card.getByRole('button', { name: 'Chia sẻ với khách' });
      await expect(checks.first()).toBeDisabled();
      await card.getByText('Mở tệp gốc').click();
      if (group === 'factory') await sales.getByRole('dialog').getByRole('button').last().click();
      await expect(checks.first()).toBeEnabled({ timeout: 90000 });
      await expect(checks).toHaveCount(5);
      for (let i = 0; i < 5; i++) {
        await expect(share).toBeDisabled();
        await checks.nth(i).check();
      }
      await share.click();
      await expect(card.getByText(/Đã duyệt gửi khách/)).toBeVisible();
    }
    const price = sales.getByTestId('sales-price').filter({ visible: true });
    for (const [key, value] of Object.entries({
      priceCny: '5',
      exchangeRate: '3980',
      deliveryConditions: 'Giao tại cảng',
      paymentTerms: 'Thanh toán khi nhận hàng',
    })) {
      await price.locator('[data-testid$="-' + key + '"]').fill(value);
    }
    const checks = sales
      .locator('legend')
      .filter({ hasText: 'Duyệt phương án' })
      .locator('..')
      .getByRole('checkbox');
    await expect(checks).toHaveCount(4);
    for (const box of await checks.all()) await box.check();
    await button('Duyệt phương án').click();
    await button('Duyệt hồ sơ và bảng phương án').click();
    await button('Gửi bảng phương án cho khách hàng').click();
    const rfq = path.split('/').at(-1);
    await expect(button('Gửi bảng phương án cho khách hàng')).toHaveCount(0);
    await buyer.goto('http://127.0.0.1:5192/app/buyer/rfqs/' + rfq, {
      waitUntil: 'domcontentloaded',
    });
    const figures = buyer.locator('table figure').filter({ visible: true });
    await expect(figures).toHaveCount(2);
    if (concurrent) return;
    const issued: { ticket: string; endpoint: string; auth: string; index: number }[] = [];
    for (const name of ['factory-efc6.png', 'profile.pdf']) {
      const picture = name.endsWith('png');
      const figure = picture
        ? figures.filter({ has: buyer.locator('img') })
        : figures.filter({ hasNot: buyer.locator('img') });
      if (picture)
        await expect
          .poll(() => figure.locator('img').evaluate((el) => (el as HTMLImageElement).naturalWidth))
          .toBe(2200);
      const download = buyer.waitForEvent('download', { timeout: 90000 });
      await figure.getByRole('button', { name: 'Tải xuống' }).click();
      const target = test.info().outputPath('buyer-' + name);
      await (await download).saveAs(target);
      const fingerprint = picture ? pixels : digest;
      expect(await fingerprint(target)).toBe(await fingerprint('/tmp/' + name));
      const response = buyer.waitForResponse(
        (r) =>
          r.url().includes('/staff/rfq-content/') &&
          r.headers()['content-type']?.startsWith(picture ? 'image/' : 'application/pdf'),
        { timeout: 60000 },
      );
      const grant = buyer.waitForResponse(
        (r) => r.url().includes('/proposals/') && r.url().includes('/files/'),
      );
      await figure.getByText('Mở tệp gốc').click();
      const res = await response;
      expect(res.status()).toBe(200);
      expect(await res.finished()).toBeNull();
      const index = await figure.evaluate(
        (el) => Array.from(el.closest('td')!.querySelectorAll<Element>('figure')).indexOf(el) + 1,
      );
      issued.push({
        ticket: res.url(),
        endpoint: (await grant).url(),
        auth: res.request().headers().authorization,
        index,
      });
    }
    const revoke = sales.getByRole('button', { name: 'Thu hồi quyền xem của khách', exact: true });
    await expect(revoke).toHaveCount(2);
    const denied = async (item: (typeof issued)[number]) => {
      for (const url of [item.ticket, item.endpoint]) {
        const result = await buyer.request.get(url, {
          headers: { Authorization: item.auth },
          maxRedirects: 0,
        });
        expect([403, 404]).toContain(result.status());
        expect(result.headers()['content-type']).toContain('application/json');
        await result.dispose();
      }
    };
    let downloads = 0;
    buyer.on('download', () => {
      downloads++;
    });
    for (const [i, item] of issued.entries()) {
      const before = await buyer.request.get(item.endpoint, {
        headers: { Authorization: item.auth },
      });
      expect(before.status()).toBe(200);
      const unused = new URL((await before.json()).url, buyer.url()).href;
      const row = revoke
        .filter({ visible: true })
        .locator('..')
        .filter({ hasText: 'Tệp ' + item.index });
      sales.once('dialog', (dialog) => dialog.accept());
      const revoked = sales.waitForResponse(
        (r) => r.url().endsWith('/files/' + item.endpoint.split('/').at(-1) + '/revoke'),
        { timeout: 10000 },
      );
      await row.getByRole('button').click();
      expect((await revoked).status()).toBe(200);
      await expect(revoke).toHaveCount(1 - i);
      await denied(item);
      const result = await buyer.request.get(unused, { headers: { Authorization: item.auth } });
      expect([403, 404]).toContain(result.status());
      const stale = figures.first();
      if (i === 1 && (await stale.getByText('Mở tệp gốc').isVisible())) {
        const blocked = buyer.waitForResponse((r) => r.url() === item.endpoint);
        await stale.getByRole('button', { name: 'Tải xuống' }).click();
        expect([403, 404]).toContain((await blocked).status());
      }
      await expect(figures).toHaveCount(1 - i, { timeout: 25000 });
      if (i === 0) {
        await expect(figures.locator('img')).toHaveCount(0);
        await expect(figures.getByRole('button', { name: 'Tải xuống' })).toBeEnabled();
        const remaining = await buyer.request.get(issued[1].endpoint, {
          headers: { Authorization: issued[1].auth },
        });
        expect(remaining.status()).toBe(200);
      }
    }
    expect(downloads).toBe(0);
    const refreshed = buyer.waitForResponse((r) => r.url().endsWith('/proposals'));
    await buyer.reload();
    expect((await refreshed).status()).toBe(200);
    await expect(buyer.locator('table').filter({ visible: true }).first()).toBeVisible();
    await expect(figures).toHaveCount(0);
    for (const item of issued) await denied(item);
    return;
  }
  for (const name of ['factory-efc6.png', 'profile.pdf']) {
    const pending = sales.waitForEvent('download', { timeout: 90000 });
    await panel.getByRole('button', { name: new RegExp(name) }).click();
    const download = await pending;
    expect(download.suggestedFilename()).toBe(name);
    const saved = test.info().outputPath(name);
    await download.saveAs(saved);
    const original = '/tmp/' + name;
    const fingerprint = name.endsWith('.png') ? pixels : digest;
    expect(await fingerprint(saved)).toBe(await fingerprint(original));
  }

  const pdfLink = panel.locator('figure').filter({ hasText: 'profile.pdf' }).locator('a');
  await expect(pdfLink).toBeVisible();
  const preview = sales.context().waitForEvent('response', {
    predicate: (r) =>
      r.url().startsWith('http://k92-s3:') && r.headers()['content-type'] === 'application/pdf',
    timeout: 25000,
  });
  await pdfLink.click();
  expect([200, 206]).toContain((await preview).status());
}

export async function concurrentDownloads(buyers: Page[]) {
  expect(buyers).toHaveLength(4);
  const errors: number[] = [];
  for (const page of buyers)
    page.on('response', (r) => {
      if (r.status() >= 400 && r.url().includes('/api/')) errors.push(r.status());
    });
  for (const round of ['image', 'mixed', 'pdf', 'pdf']) {
    const started = Date.now();
    const times: number[] = [];
    const files = await Promise.all(
      buyers.map(async (page, i) => {
        const name =
          round === 'image' || (round === 'mixed' && i % 3 === 0)
            ? 'factory-efc6.png'
            : 'profile.pdf';
        const figures = page.locator('table figure').filter({ visible: true });
        const figure = name.endsWith('png')
          ? figures.filter({ has: page.locator('img') })
          : figures.filter({ hasNot: page.locator('img') });
        const [download, response] = await Promise.all([
          page.waitForEvent('download', { timeout: 90000 }),
          page.waitForResponse(
            (r) =>
              r.url().includes('/staff/rfq-content/') &&
              r
                .headers()
                ['content-type']?.startsWith(name.endsWith('png') ? 'image/' : 'application/pdf'),
            { timeout: 90000 },
          ),
          figure.getByRole('button', { name: 'Tải xuống' }).click(),
        ]);
        expect(response.status()).toBe(200);
        expect(await download.failure()).toBeNull();
        times[i] = Date.now() - started;
        const path = test.info().outputPath('f14-' + started + '-' + i + '-' + name);
        await download.saveAs(path);
        return { path, name };
      }),
    );
    process.stdout.write(round + ' desktop/mobile/desktop/mobile ms ' + times.join(',') + '\n');
    for (const { path, name } of files) {
      const fingerprint = name.endsWith('png') ? pixels : digest;
      expect(await fingerprint(path)).toBe(await fingerprint('/tmp/' + name));
    }
    expect(errors).toEqual([]);
  }
}
