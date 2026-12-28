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
// Isolated K9.2 fixture only. Keep the source files outside Git.
export async function companyHandoff(
  page: Page,
  sales: Page,
  api: ReturnType<typeof client>,
  path: string,
) {
  const sharp = createRequire(resolve('apps/api/package.json'))('sharp') as (path: string) => {
    ensureAlpha(): { raw(): { toBuffer(): Promise<Buffer> } };
  };
  const pixels = async (file: string) =>
    createHash('sha256')
      .update(await sharp(file).ensureAlpha().raw().toBuffer())
      .digest('hex');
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
  const preview = sales
    .context()
    .waitForEvent(
      'response',
      (r) =>
        r.url().startsWith('http://k92-s3:') && r.headers()['content-type'] === 'application/pdf',
      { timeout: 25000 },
    );
  await pdfLink.click();
  expect([200, 206]).toContain((await preview).status());
}
