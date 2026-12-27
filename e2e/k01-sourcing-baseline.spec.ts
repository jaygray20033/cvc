import { readFile, writeFile } from 'node:fs/promises';

import { chromium, expect, type Page, test } from '@playwright/test';

import { createJourney } from '../apps/api/test/j71-fixture';

// Characterization of 0a67283 only. Do not make the old limitations release criteria.
test.skip(process.env.RUN_K01 !== '1', 'Opt-in baseline on the private j22 stack');
test.use({ trace: 'off', screenshot: 'off', video: 'off' });
// Use the QA web origin allowed by the private bucket for browser uploads.
const site = 'http://127.0.0.1:5212';
const media = 'http://127.0.0.1:9212';
const root = 'http://api:3000/api/v1';

type Attachment = { id: string; fileObjectId: string; approvedForCn: boolean };
type Intake = {
  customerOriginal: { attachments: Attachment[]; createdAt: string };
  intakeSheet: { version: string; status: string; sla: { isPaused: boolean; slaDueAt: string } };
};
type Ticket = {
  task: {
    requirement: { attachments: Attachment[]; awaitingReview: number };
    clarifications: { id: string; resolvedAt: string | null }[];
  };
};

async function capture(page: Page, name: string, area = page.locator('main').first()) {
  // Only the isolated fixture's workspace. Never include the header/session or signed URLs.
  await expect(area).toBeVisible();
  const consent = page.getByRole('button', { name: /Chỉ dùng thiết yếu|仅使用必要项/ });
  if (await consent.isVisible()) {
    await consent.click();
    await expect(consent).toBeHidden();
  }
  await area.screenshot({
    path: test.info().outputPath(name + '.png'),
    animations: 'disabled',
    style: 'header.sticky { visibility: hidden !important }',
    mask: [page.getByText(/@cvc\.dev/).filter({ visible: true })],
    maskColor: '#475569',
  });
}

test('K0.1 current RFQ, files, notifications and one-shot publication', () => runJourney(false));
test('K3.2 multiple internal requests and common block', () => runJourney(true));
async function runJourney(withRequests: boolean) {
  test.setTimeout(300000);
  expect(process.env.APP_URL).toBe(site);
  expect(process.env.S3_PRESIGN_ENDPOINT).toBe(media);
  expect(process.env.CATALOG_TRANSLATE_PROVIDER).toBe('off');
  const browser = await chromium.connect('ws://web:39271');
  const qa = await createJourney().catch(async (error) => {
    await browser.close();
    throw error;
  });
  const responses: string[] = [];
  const states: string[] = [];
  const notices: string[] = [];
  try {
    async function session(user: typeof qa.buyer, role: string) {
      const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
      await page.route('**/*', (route) =>
        [site, media].includes(new URL(route.request().url()).origin)
          ? route.continue()
          : route.abort(),
      );
      let token = '';
      async function api<T = unknown>(
        path: string,
        data?: unknown,
        expected = 200,
        method = data === undefined ? 'GET' : 'POST',
      ): Promise<T> {
        const response = await page.request.fetch(root + path, {
          // Retry a dropped keep-alive socket only for reads between UI interactions.
          maxRetries: method === 'GET' ? 1 : 0,
          method,
          data,
          headers: token ? { Authorization: 'Bearer ' + token } : {},
          maxRedirects: 0,
        });
        const endpoint = path.split('?')[0].replace(/\/c[a-z0-9]{22,}/g, '/:id');
        if (endpoint !== '/notifications' && endpoint !== '/auth/login')
          responses.push(role + ' ' + method + ' ' + endpoint + ' ' + response.status());
        expect(response.status(), role + ' ' + method + ' ' + endpoint).toBe(expected);
        return response.json() as Promise<T>;
      }
      const login = await api<{ accessToken: string; refreshToken: string }>('/auth/login', {
        email: user.email,
        password: user.password,
      });
      token = login.accessToken;
      expect((await api<{ id: string }>('/me')).id).toBe(user.id);
      await page.addInitScript((refresh) => {
        if (!sessionStorage.getItem('cvc.session.refresh'))
          sessionStorage.setItem('cvc.session.refresh', refresh);
      }, login.refreshToken);
      async function notice(event: string, key: string, id: string) {
        await expect
          .poll(async () => {
            const { items } = await api<{
              items: { event: string; data?: Record<string, unknown> }[];
            }>('/notifications?limit=30');
            return items.filter((n) => n.event === event && n.data?.[key] === id).length;
          })
          .toBe(1);
        notices.push(role + ' ' + event);
      }
      return { page, api, notice };
    }
    const buyer = await session(qa.buyer, 'buyer');
    const vn = await session(qa.sales, 'vn');
    const cn = await session(qa.cn, 'cn');
    const mediaFileIds: string[] = [];
    for (const color of ['teal', 'orange']) {
      await buyer.page.setContent(
        '<body style="background:' + color + ';color:white;font:30px sans-serif">QA</body>',
      );
      const body = await buyer.page.screenshot({ clip: { x: 0, y: 0, width: 96, height: 80 } });
      const file = await buyer.api<{ fileId: string; uploadUrl: string }>(
        '/files/presign',
        { purpose: 'general', mime: 'image/png', sizeBytes: body.length },
        200,
      );
      expect(new URL(file.uploadUrl).origin).toBe(media);
      const put = await buyer.page.request.put(file.uploadUrl, {
        data: body,
        headers: { 'Content-Type': 'image/png' },
        maxRedirects: 0,
      });
      expect(put.status()).toBe(200);
      await buyer.api('/files/' + file.fileId + '/confirm', {});
      await expect
        .poll(
          async () => (await buyer.api<{ scanStatus: string }>('/files/' + file.fileId)).scanStatus,
          { timeout: 15000 },
        )
        .toBe('CLEAN');
      mediaFileIds.push(file.fileId);
      await writeFile(test.info().outputPath('fixture-' + color + '.png'), body);
    }
    const productName = 'Đèn bulb LED 10W';
    const specs = [
      { label: 'Công suất', value: '10', unit: 'W', key: 'power' },
      { label: 'Nhiệt độ màu', value: '3500', unit: 'K', key: 'temperature' },
    ];
    const { id, requestNo } = await buyer.api<{ id: string; requestNo: string }>(
      '/sourcing-requests',
      {
        productName,
        categoryId: qa.categoryId,
        quantity: 10000,
        targetUnitPrice: 4.5,
        targetCurrency: 'CNY',
        referenceLinks: [
          'https://example.org/led',
          'https://example.org/?contact=' + encodeURIComponent(qa.buyer.email),
        ],
        contactEmail: qa.buyer.email,
        structuredSpecs: specs,
        mediaFileIds,
        preferredReplyChannels: ['EMAIL'],
      },
      201,
    );
    const path = '/staff/vn-intake/' + id;
    const rfq = '/app/buyer/rfqs/' + id;
    async function inspect(status: string) {
      const detail = await vn.api<Intake>(path);
      expect(detail.intakeSheet.status).toBe(status);
      states.push(status);
      return detail;
    }
    async function open(page: Page, url: string, total: number) {
      await page.goto(site + url, { waitUntil: 'domcontentloaded', timeout: 90000 });
      await expect(page.getByText(requestNo, { exact: true }).first()).toBeVisible({
        timeout: 45000,
      });
      if (page === cn.page) await page.getByTestId('cn-sheet').click();
      await expect
        .poll(() =>
          page
            .locator('figure img')
            .evaluateAll(
              (images) =>
                images.filter((i) => i instanceof HTMLImageElement && i.naturalWidth === 96).length,
            ),
        )
        .toBe(total);
    }
    await open(buyer.page, rfq, 2);
    await capture(buyer.page, '01-buyer');
    const claimed = await vn.api<{ intakeSheet: { version: string } }>(path + '/claim', {});
    const initial = await inspect('IN_REVIEW');
    expect(
      Date.parse(initial.intakeSheet.sla.slaDueAt) - Date.parse(initial.customerOriginal.createdAt),
    ).toBe(48 * 3600000);
    const files = initial.customerOriginal.attachments;
    expect(files.map((f) => f.fileObjectId).sort()).toEqual([...mediaFileIds].sort());
    await vn.api(
      path + '/contact-logs',
      {
        expectedVersion: claimed.intakeSheet.version,
        channel: 'EMAIL',
        summary: 'Xác nhận nhiệt độ màu?',
        markWaitingCustomerInfo: true,
      },
      201,
    );
    const waiting = await inspect('WAITING_CUSTOMER_INFO');
    expect(waiting.intakeSheet.sla.isPaused).toBe(true);
    await open(vn.page, '/app' + path, 2);
    await expect(vn.page.getByText('Chờ khách bổ sung · SLA tạm dừng')).toBeVisible();
    await expect(vn.page.getByText(/Xác nhận nhiệt độ màu/).first()).toBeVisible();
    const channels = vn.page.getByLabel('Kênh liên hệ', { exact: true });
    await expect(channels.locator('option')).toHaveCount(1);
    await expect(channels).toHaveValue('EMAIL');
    await capture(vn.page, '02-vn-waiting');
    const extraImage = await buyer.page.screenshot({ clip: { x: 0, y: 0, width: 84, height: 80 } });
    const upload = await vn.api<{ fileId: string; uploadUrl: string }>(
      '/files/presign',
      { purpose: 'general', mime: 'image/png', sizeBytes: extraImage.length },
      200,
    );
    expect(new URL(upload.uploadUrl).origin).toBe(media);
    expect(
      (
        await vn.page.request.put(upload.uploadUrl, {
          data: extraImage,
          headers: { 'Content-Type': 'image/png' },
          maxRedirects: 0,
        })
      ).status(),
    ).toBe(200);
    await vn.api('/files/' + upload.fileId + '/confirm', {});
    await expect
      .poll(
        async () => (await vn.api<{ scanStatus: string }>('/files/' + upload.fileId)).scanStatus,
        { timeout: 15000 },
      )
      .toBe('CLEAN');
    await vn.api(
      path + '/contact-logs',
      {
        expectedVersion: waiting.intakeSheet.version,
        channel: 'EMAIL',
        summary: 'Đã xác nhận 3500 K',
        fileIds: [upload.fileId],
        resumeInReview: true,
      },
      201,
    );
    expect((await inspect('IN_REVIEW')).intakeSheet.sla.isPaused).toBe(false);
    await open(vn.page, '/app' + path, 2);
    await vn.page.getByRole('button', { name: /Nhật ký/ }).click();
    const journal = vn.page.getByRole('dialog');
    await expect(journal.getByText('Đã xác nhận 3500 K')).toBeVisible();
    await expect
      .poll(() =>
        journal
          .locator('img')
          .evaluateAll((nodes) =>
            nodes.some((n) => n instanceof HTMLImageElement && n.naturalWidth === 84),
          ),
      )
      .toBeTruthy();
    await journal.getByRole('button', { name: 'Đưa vào phiếu nội bộ' }).click();
    await expect(journal.getByText('Đã đưa vào phiếu')).toBeVisible();
    await vn.page.keyboard.press('Escape');
    await expect(vn.page.getByText('Chờ kiểm tra', { exact: true }).first()).toBeVisible();
    await vn.page.getByRole('button', { name: /Xem lời khách/ }).click();
    await expect(journal).toContainText('3500 K');
    await vn.page.keyboard.press('Escape');
    expect((await inspect('IN_REVIEW')).customerOriginal.attachments).toHaveLength(2);
    const originals = vn.page.locator('figure').filter({ hasText: 'MEDIA #' });
    vn.page.setDefaultTimeout(15000);
    await expect(originals).toHaveCount(2);
    const firstFile = originals.first();
    const center = async (index: number) =>
      originals
        .nth(index)
        .evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await center(1);
    const safe = firstFile.getByRole('checkbox');
    await expect(safe).toBeDisabled();
    await originals.nth(1).getByRole('button', { name: 'Giữ nội bộ' }).click();
    await expect(originals.nth(1).getByText('Chỉ dùng nội bộ VN')).toBeVisible();
    await originals
      .nth(1)
      .getByRole('button', { name: /Xét lại/ })
      .click();
    await expect(originals.nth(1).getByRole('checkbox')).toBeDisabled();
    await center(0);
    const fileCheck = vn.page.getByRole('checkbox', { name: /^4\. Đã/ });
    await expect(fileCheck).toBeDisabled();
    await center(1);
    await originals.nth(1).getByRole('button', { name: 'Giữ nội bộ' }).click();
    await expect(originals.nth(1).getByText('Chỉ dùng nội bộ VN')).toBeVisible();
    await center(0);
    await firstFile.getByRole('img').click();
    const viewer = vn.page.getByRole('dialog');
    await expect(viewer.getByRole('img')).toBeVisible();
    await viewer.getByRole('button', { name: 'Phóng to' }).click();
    await expect(viewer.getByRole('img')).toHaveJSProperty('complete', true);
    await viewer.getByRole('button', { name: 'Đóng bản xem' }).click();
    await expect(safe).toBeEnabled();
    await center(0);
    await safe.check();
    await firstFile.getByRole('button', { name: 'Xác nhận tệp an toàn cho đội TQ' }).click();
    await expect(firstFile.getByText('Đã cho phép đội TQ xem')).toBeVisible();
    const added = vn.page.locator('figure').filter({ hasText: 'image/png #' });
    await expect(fileCheck).toBeDisabled();
    await added.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await added.getByRole('img').click();
    await viewer.getByRole('button', { name: 'Đóng bản xem' }).click();
    await added.getByRole('checkbox').check();
    await added.getByRole('button', { name: 'Xác nhận tệp an toàn cho đội TQ' }).click();
    await expect(added.getByText('Đã cho phép đội TQ xem')).toBeVisible();
    await expect(fileCheck).toBeEnabled();
    await vn.api(
      path,
      {
        expectedVersion: (await inspect('IN_REVIEW')).intakeSheet.version,
        normalizedProductNameVi: productName,
        normalizedProductNameZh: 'LED 球泡灯 10W',
        confirmedCategoryId: qa.categoryId,
        targetCnTeamCode: 'CN01',
        normalizedQuantity: 10000,
        normalizedUnit: '个',
        normalizedSpecs: specs.map((s, i) => ({
          key: 'spec_' + (i + 1),
          labelVi: s.label,
          labelZh: i ? '色温' : '功率',
          valueVi: s.value,
          valueZh: s.value,
          unit: s.unit,
        })),
        checklistState: {
          hasClearProductAndCategory: true,
          hasSufficientSpecsOrSample: true,
          hasConfirmedPurchaseDemand: true,
          hasReviewedFiles: true,
          hasProtectedCustomerData: true,
        },
      },
      200,
      'PATCH',
    );
    await open(vn.page, '/app' + path, 2);
    await expect(vn.page.getByText('Đã cho phép đội TQ xem').first()).toBeVisible();
    await capture(vn.page, '03-vn-review');
    const workspace = vn.page;
    await expect(workspace.getByRole('tab')).toHaveCount(3);
    await expect(workspace.getByText(/Gợi ý từ Kho/)).toHaveCount(0);
    expect(await vn.api<Intake>(path)).not.toHaveProperty('warehouseSuggestions');
    await expect(workspace.getByRole('heading', { name: /Đèn/i }).first()).toBeVisible();
    const bar = workspace.getByTestId('intake-actions');
    for (const width of [1440, 768, 360]) {
      await workspace.setViewportSize({ width, height: width === 360 ? 800 : 960 });
      await workspace.evaluate(() => window.scrollTo(0, 0));
      for (const group of ['product', 'demand', 'specs', 'files']) {
        const columns = workspace.locator('[data-pair="' + group + '"] > section');
        await expect(columns).toHaveCount(2);
        const [a, b] = await columns.evaluateAll((nodes) =>
          nodes.map((n) => n.getBoundingClientRect().toJSON()),
        );
        if (width < 1024) expect(b.top).toBeGreaterThanOrEqual(a.bottom);
        else expect(b.left).toBeGreaterThanOrEqual(a.right);
      }
      expect(
        await workspace.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await expect(bar).toBeInViewport({ ratio: 0.99 });
      await workspace.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      });
      await workspace.screenshot({
        path: test.info().outputPath('k21-' + width + '.png'),
        style: 'header span.truncate { visibility:hidden !important; }',
      });
      const notes = workspace.locator('[data-pair="files"] textarea');
      const files = workspace.locator('[data-pair="files"]');
      await expect(notes).toBeDisabled();
      await files.getByRole('button', { name: 'Sửa nhóm' }).click();
      const originalNote = await notes.inputValue();
      await notes.fill('K22 IP66');
      await notes.focus();
      await notes.scrollIntoViewIfNeeded();
      expect(
        (await notes.boundingBox())!.y + (await notes.boundingBox())!.height,
      ).toBeLessThanOrEqual((await bar.boundingBox())!.y);
      await files.getByRole('button', { name: 'Hủy', exact: true }).click();
      await expect(notes).toHaveValue(originalNote);
      await bar.getByRole('button', { name: /Nhật ký/ }).click();
      await expect(workspace.getByRole('dialog')).toContainText('3500 K');
      await workspace.keyboard.press('Escape');
      await expect(workspace.getByRole('dialog')).toHaveCount(0);
    }
    await workspace.setViewportSize({ width: 1440, height: 960 });
    const demand = workspace.locator('[data-pair="demand"]');
    await demand.getByRole('button', { name: 'Sửa nhóm' }).click();
    await demand.getByRole('textbox').fill('件');
    const refreshed = workspace.waitForResponse(
      (response) => response.url().endsWith(path) && response.request().method() === 'GET',
    );
    await demand.getByRole('button', { name: 'Lưu nhóm' }).click();
    await (await refreshed).finished();
    await expect(demand.getByRole('textbox')).toBeDisabled();
    const checks = workspace.getByRole('checkbox', { name: /^[1-5]\. Đã/ });
    await expect(checks).toHaveCount(5);
    await expect(checks.nth(1)).not.toBeChecked();
    for (const index of [0, 2, 3, 4]) await expect(checks.nth(index)).toBeChecked();
    await checks.nth(1).check();
    const saved = workspace.waitForResponse(
      (response) => response.url().endsWith(path) && response.request().method() === 'PATCH',
    );
    await bar.getByRole('button', { name: 'Lưu phiếu nội bộ' }).click();
    expect((await saved).ok()).toBe(true);
    expect(
      (await vn.api<{ intakeSheet: { normalizedUnit: string } }>(path)).intakeSheet.normalizedUnit,
    ).toBe('件');
    await inspect('IN_REVIEW');
    const dispatchButton = bar.getByRole('button', { name: /Xuất phiếu song ngữ/ });
    await dispatchButton.click();
    const confirmDialog = workspace.getByRole('dialog');
    await expect(confirmDialog).toContainText('Số tệp chia sẻ với đội TQ · 2');
    await expect(confirmDialog).toContainText('CN01');
    await confirmDialog.getByRole('button', { name: 'Điều chỉnh' }).click();
    await inspect('IN_REVIEW');
    await workspace
      .locator('[data-pair="product"]')
      .getByRole('button', { name: 'Hủy', exact: true })
      .click();
    await dispatchButton.click();
    const posted = workspace.waitForResponse((res) => res.url().endsWith('/dispatch-cn'));
    await confirmDialog.getByRole('button', { name: 'Xác nhận gửi' }).click();
    const response = await posted;
    expect(response.ok()).toBe(true);
    const { dispatchedTask } = await response.json();
    await expect(confirmDialog).toContainText('HANDOFF-');
    await confirmDialog.getByRole('button', { name: 'Đóng', exact: true }).last().click();
    await inspect('SENT_TO_CN');
    const task = '/staff/cn-sourcing/' + dispatchedTask.id;
    await cn.notice('sourcing.cn_task_dispatched', 'taskId', dispatchedTask.id);
    await cn.api(path, undefined, 403);
    await cn.api(task + '/accept', {});
    await inspect('CN_ACCEPTED');
    const ticket = await cn.api<Ticket>(task);
    expect(JSON.stringify(ticket).includes(qa.buyer.email)).toBe(false);
    expect(ticket.task.requirement.attachments).toHaveLength(2);
    expect(ticket.task.requirement.attachments.map((f) => f.fileObjectId)).toEqual(
      expect.arrayContaining([files[0].fileObjectId, upload.fileId]),
    );
    expect(ticket.task.requirement.awaitingReview).toBe(0);
    expect(JSON.stringify(ticket)).not.toContain(files[1].fileObjectId);
    expect(JSON.stringify(ticket)).not.toContain('Đã xác nhận 3500 K');
    await cn.api(task + '/attachments/' + files[1].id + '/download', undefined, 403);
    await open(cn.page, '/app' + task, 1);
    await expect(cn.page.getByText(/色温/).first()).toBeVisible();
    const sheetDialog = cn.page.locator('[role="dialog"]');
    const reference = sheetDialog.getByRole('link', { name: 'https://example.org/led' });
    await expect(reference).toHaveAttribute('target', '_blank');
    await expect(reference).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(sheetDialog.locator('a[href^="https://example.org/"]')).toHaveCount(1);
    await sheetDialog.locator('figure img').first().click();
    const expanded = cn.page.locator('dialog[open]');
    await expanded.getByRole('button', { name: '放大', exact: true }).click();
    await expect(expanded.locator('img')).toHaveJSProperty('complete', true);
    await expect(expanded.locator('img')).toHaveAttribute('style', /width: 200%/);
    await cn.page.keyboard.press('Escape');
    await expect(expanded).toHaveCount(0);
    await expect(sheetDialog).toBeVisible();
    const closeTool = async () => {
      await cn.page.keyboard.press('Escape');
      await expect(cn.page.getByRole('dialog')).toHaveCount(0);
    };
    await closeTool();
    const firstCard = cn.page.getByTestId('cn-supplier-option-card-1');
    const price = firstCard.locator('[data-entry="price"]');
    await expect(firstCard).toBeVisible();
    await expect(price).toHaveValue('');
    await expect(cn.page.getByTestId('cn-summary')).toContainText(/4[.,]50? CNY/);
    await capture(cn.page, '04-cn-task');
    const cnComparison = cn.page.getByTestId('cn-comparison');
    await expect(cnComparison.getByTestId('cn-price')).toHaveText('—');
    await expect(cnComparison.getByText('0%', { exact: true })).toBeVisible();
    await expect(cn.page.locator('[data-testid^="cn-supplier-option-card-"]')).toHaveCount(1);
    await price.fill('5.25');
    await firstCard.getByTestId('company-type').selectOption('TRADING');
    await firstCard.getByTestId('company-code').fill(('JR' + qa.tag).padEnd(18, 'A'));
    await expect(firstCard.getByTestId('identity-collision')).toBeVisible();
    await firstCard.getByTestId('company-code').fill('91442000ma5100001a');
    await expect(firstCard.getByTestId('identity-collision')).toHaveCount(0);
    await firstCard.getByTestId('company-companyAddress').fill('古镇 12');
    const photo = {
      name: 'K51-factory.png',
      mimeType: 'image/png',
      buffer: await readFile(test.info().outputPath('fixture-orange.png')),
    };
    const plant = firstCard.getByTestId('company-file-factory');
    await plant.setInputFiles(photo);
    await expect(firstCard.getByText(photo.name)).toBeVisible({ timeout: 30000 });
    await firstCard.getByRole('button', { name: '移除文件' }).click();
    await expect(firstCard.getByText(photo.name)).toHaveCount(0);
    await plant.setInputFiles(photo);
    await expect(firstCard.getByText(photo.name)).toBeVisible({ timeout: 30000 });
    await firstCard.getByTestId('cn-model').fill('BD-5E');
    await firstCard.getByTestId('cn-productName').fill('Boda LED');
    await firstCard.getByTestId('cn-brand').fill('Boda');
    await firstCard.getByTestId('product-copy').click();
    await firstCard.getByTestId('product-overwrite').click();
    const uploaded = cn.page.waitForResponse(
      (res) => res.url().endsWith('/confirm') && res.request().method() === 'POST',
    );
    await firstCard
      .getByTestId('product-photo')
      .setInputFiles({ ...photo, name: 'K53-product.png' });
    const imageId = new URL((await uploaded).url()).pathname.split('/').at(-2)!;
    await expect
      .poll(async () => (await cn.api<{ scanStatus: string }>('/files/' + imageId)).scanStatus, {
        timeout: 20000,
      })
      .toBe('CLEAN');
    await firstCard.getByTestId('product-confirm').check();
    await firstCard.getByTestId('actual-1').fill('4000');
    await expect(firstCard.getByTestId('product-confirm')).not.toBeChecked();
    await firstCard.getByTestId('product-reason').fill('4000 K');
    await firstCard.getByTestId('product-alternative').fill('BD-4000');
    await firstCard.getByTestId('product-confirm').check();
    await cn.page.getByTestId('cn-result-notes').fill('K46 private memo');
    await firstCard.getByTestId('cn-quote-file').setInputFiles({
      name: 'K46-led.png',
      mimeType: 'image/png',
      buffer: await readFile(test.info().outputPath('fixture-teal.png')),
    });
    await expect(firstCard.getByText('K46-led.png')).toBeVisible({ timeout: 30000 });
    await firstCard.getByTestId('cn-remove').click();
    await expect(cn.page.getByRole('dialog')).toContainText('BD-5E');
    await expect(cn.page.getByRole('dialog')).toContainText('5.25');
    await cn.page.keyboard.press('Escape');
    await expect(price).toHaveValue('5.25');
    const accepted = cn.page.getByTestId('cn-accepted');
    const time = await accepted.getAttribute('data-time');
    expect(time).toBeTruthy();
    for (const lang of ['vi', 'zh']) {
      await cn.page.getByTestId('cn-one-tap-locale-toggle').click();
      await expect(cn.page.locator('html')).toHaveAttribute('lang', lang);
      await expect(accepted).toHaveAttribute('data-time', time!);
      await expect(price).toBeEditable();
      await expect(price).toHaveValue('5.25');
      await cn.api(task + '/attachments/' + files[1].id + '/download', undefined, 403);
    }
    await cn.page.getByTestId('cn-preview').click();
    await expect(cn.page.getByRole('dialog')).toContainText(/5[.,]25/);
    await closeTool();
    await cn.page.setViewportSize({ width: 360, height: 800 });
    const mobile = cn.page.locator('nav').filter({ has: cn.page.getByTestId('cn-tool-ask') });
    await expect(mobile.getByTestId('cn-ask-shortcut')).toBeVisible();
    await expect
      .poll(() => cn.page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(360);
    for (const tool of ['clusters', 'channels', 'warehouse', 'inquiry']) {
      await mobile.locator('button[aria-expanded]').click();
      await expect(mobile.locator('[data-testid^="cn-tool-"]')).toHaveCount(5);
      await mobile.getByTestId('cn-tool-' + tool).click();
      const panel = cn.page.getByRole('dialog');
      await expect(panel).toBeVisible();
      if (tool === 'inquiry') {
        const zh = panel.locator('textarea[lang="zh"]');
        const vi = panel.locator('textarea[lang="vi"]');
        const initial = [await zh.inputValue(), await vi.inputValue()];
        for (const message of initial) {
          expect(message).toContain('MOQ');
          expect(message).not.toContain('4.5 CNY');
        }
        await zh.fill('请确认型号');
        await expect(vi).toHaveValue(initial[1]);
        await vi.fill('Xác nhận mẫu');
        await panel.getByTestId('reset-inquiry').click();
        await expect(zh).toHaveValue(initial[0]);
        await expect(vi).toHaveValue(initial[1]);
        expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(
          1,
        );
      }
      if (tool === 'warehouse') {
        const directory = panel.getByTestId('cn-directory');
        await directory.getByRole('searchbox').fill(qa.tag);
        await directory.getByRole('combobox').selectOption('external');
        await expect(directory.getByRole('searchbox')).toHaveValue(qa.tag);
      }
      if (tool === 'clusters' || tool === 'channels' || tool === 'warehouse') {
        expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(
          1,
        );
      }
      if (tool === 'clusters') {
        const rows = panel.getByTestId('cn-areas').getByRole('listitem');
        await expect(rows).toHaveCount(31);
        await panel.getByRole('combobox').selectOption('WEST_NORTHEAST');
        await expect(rows).toHaveCount(16);
        await panel.getByRole('combobox').selectOption('EAST_CENTRAL');
        await expect(rows).toHaveCount(15);
        await panel.locator('input:not([type="checkbox"])').fill('古镇');
        await expect(rows).toHaveCount(1);
        await expect(rows.first()).toContainText('广东省');
      }
      if (tool === 'channels') {
        const boxes = panel.getByRole('checkbox');
        await expect(boxes).toHaveCount(6);
        for (const index of [0, 1, 4, 2, 2]) await boxes.nth(index).click();
        await expect(panel.getByTestId('cn-channel-count')).toContainText('3/6');
        expect(cn.page.context().pages()).toHaveLength(1);
        const saved = cn.page.waitForResponse(
          (res) => res.url().endsWith('/progress') && res.request().method() === 'PATCH',
        );
        await panel.getByTestId('cn-save-channels').click();
        expect((await saved).status()).toBe(200);
        const after = await cn.api<{
          task: { sourcingChannelsUsed: string[]; submittedQuotes: unknown[] };
        }>(task);
        expect(after.task.sourcingChannelsUsed.sort()).toEqual([
          '1688',
          'INDUSTRIAL_CLUSTER',
          'INTERNAL_DB',
        ]);
        expect(after.task.submittedQuotes).toEqual([]);
      }
      await closeTool();
    }
    await expect(price).toHaveValue('5.25');
    await cn.page.setViewportSize({ width: 1440, height: 960 });
    const resumed = await session(qa.cn, 'cn');
    await resumed.page.goto(site + '/app' + task, {
      waitUntil: 'domcontentloaded',
      timeout: 90000,
    });
    const restored = resumed.page.getByTestId('cn-supplier-option-card-1');
    await expect(restored.getByTestId('cn-model')).toHaveValue('BD-5E', { timeout: 45000 });
    await expect(restored.getByTestId('company-type')).toHaveValue('TRADING');
    await expect(restored.getByTestId('company-code')).toHaveValue('91442000MA5100001A');
    await expect(restored.getByTestId('company-companyAddress')).toHaveValue('古镇 12');
    await expect(restored.getByText(photo.name)).toBeVisible();
    await expect(restored.getByText('K46-led.png')).toBeVisible();
    await expect(restored.getByTestId('cn-productName')).toHaveValue('Boda LED');
    await expect(restored.getByTestId('actual-1')).toHaveValue('4000');
    await expect(restored.getByTestId('product-confirm')).toBeChecked();
    await expect(restored).toContainText('K53-product.png');
    await expect(resumed.page.getByTestId('cn-result-notes')).toHaveValue('K46 private memo');
    await resumed.page.getByTestId('cn-jump-price').click();
    await expect(restored.locator('[data-entry="price"]')).toBeFocused();
    await expect(restored.locator('[data-entry="price"]')).toHaveValue('5.25');
    await restored.getByTestId('cn-remove').click();
    await resumed.page.getByTestId('cn-confirm-remove').click();
    await expect(restored.locator('[data-entry="price"]')).toHaveValue('');
    await expect(resumed.page.getByTestId('cn-supplier-option-card-2')).toHaveCount(0);
    await resumed.page.close();
    await cn.page.getByTestId('cn-tool-ask').click();
    const cnChat = cn.page.getByTestId('staff-thread');
    const vnChat = vn.page.getByTestId('staff-thread');
    await cnChat.locator('textarea').fill('请确认灯光颜色');
    await cnChat.locator('fieldset > button').last().click();
    await expect(cnChat.getByText('请确认灯光颜色')).toBeVisible();
    await vn.notice('sourcing.thread_vn', 'taskId', dispatchedTask.id);
    const conversation = '/staff/sourcing-thread/' + dispatchedTask.id;
    const first = (await vn.api<{ messages: { id: string }[] }>(conversation)).messages[0].id;
    await vn.page.getByTestId('header-notifications-bell').click();
    await vn.page
      .getByText('Mở hội thoại phiếu ' + requestNo, { exact: true })
      .first()
      .click();
    await expect(vnChat.locator('#msg-' + first)).toBeFocused({ timeout: 30000 });
    await vnChat.locator('li button').first().click();
    await expect(vnChat).toContainText('[vi] 请确认灯光颜色');
    await vnChat.locator('summary').click();
    await expect(vnChat.locator('input[type=checkbox]')).toHaveCount(2);
    await vnChat.locator('input[type=checkbox]').first().check();
    await vnChat.locator('textarea').fill('Ánh sáng trắng');
    await vnChat.locator('fieldset > button').last().click();
    await cn.notice('sourcing.thread_cn', 'taskId', dispatchedTask.id);
    await expect(cnChat.getByText('Ánh sáng trắng')).toBeVisible({ timeout: 25000 });
    await cnChat
      .locator('li')
      .last()
      .getByRole('button', { name: /翻译|Dịch/ })
      .click();
    await expect(cnChat).toContainText('[zh] Ánh sáng trắng');
    await expect(cnChat.locator('li figure img')).toHaveCount(1);
    await closeTool();
    await expect(cn.page.getByTestId('cn-supplier-option-card-1')).toBeVisible();
    await capture(cn.page, '05-cn-entry');
    const asked = await cn.api<Ticket>(
      task + '/clarifications',
      { message: '请确认灯头规格' },
      201,
    );
    await vn.notice('sourcing.cn_clarification_asked', 'requestId', id);
    const question = asked.task.clarifications[0];
    await vn.api(
      path + '/clarifications',
      { message: 'Đui E27', replyToId: question.id, cnTaskId: dispatchedTask.id },
      201,
    );
    await cn.notice('sourcing.vn_clarification_replied', 'taskId', dispatchedTask.id);
    const answered = await cn.api<Ticket>(task);
    expect(answered.task.clarifications.find((q) => q.id === question.id)?.resolvedAt).toBeTruthy();
    expect(JSON.stringify(answered.task.requirement)).not.toContain('E27');
    const sources = ['1688', 'ALIBABA', 'OTHER_B2B'];
    const options = sources.map((sourceChannel, i) => ({
      product: {
        title: 'LED ' + i,
        brand: 'Boda',
        values: i === 0 ? ['10', '3500'] : i === 1 ? ['10', '4000'] : ['12', '3500'],
        confirmed: true,
        alternative: i ? 'BD-' + i : '',
        files: [{ id: imageId, name: 'K53-product.png', group: 'photo' }],
        link: '',
      },
      sourceChannel,
      companyType: 'MANUFACTURER',
      companyAddress: '古镇12',
      mainProducts: 'LED',
      province: '广东',
      city: '中山',
      contactName: '王',
      contactWechat: 'wx-test',
      unifiedSocialCreditCode: ('Q' + i + qa.tag.replace(/[^a-z0-9]/gi, '').slice(-16)).padEnd(
        18,
        'A',
      ),
      legalNameZh: '灯具厂 ' + qa.tag + ' ' + i,
      unitPriceCny: ['4.50', '4.18', '4.72'][i],
      quantity: 10000,
      unit: 'pcs',
      taxIncluded: false,
      deliveryPlace: 'Shanghai',
      manualReview: { checked: ['contact', 'legal', 'price', 'specs', 'capacity', 'terms'] },
      fulfillment: {
        sample: { available: true },
        packaging: { available: true },
        documents: { available: true },
      },
      preliminaryPayment: { mode: 'UNCONFIRMED' },
      validUntil: '2099-12-31',
      moq: [100, 500, 1000][i],
      leadTimeDays: [15, 18, 12][i],
      incoterms: i === 2 ? 'FOB' : 'EXW',
      warrantyTerms: i === 2 ? '24 months' : '12 months',
      ...(i === 0
        ? {
            tieredPrices: [
              { minQty: 100, maxQty: 999, unitPriceCny: '5' },
              { minQty: 1000, maxQty: 9999, unitPriceCny: '4.8' },
              { minQty: 10000, unitPriceCny: '4.5' },
            ],
          }
        : { specMatchStatus: 'MINOR_DIFF', specDiffNotes: i === 1 ? '4000 K' : '12 W, 24 months' }),
    }));
    if (withRequests) {
      await cn.page.setViewportSize({ width: 360, height: 800 });
      await vn.page.setViewportSize({ width: 360, height: 800 });
      await cn.page.getByTestId('cn-ask-shortcut').click();
      const groups = ['specs', 'product', 'files', 'notes'];
      for (const [index, group] of groups.entries()) {
        await cnChat.locator('select').selectOption(group);
        await cnChat.locator('textarea').fill('请补充 ' + group);
        await cnChat.locator('fieldset > button').last().click();
        await expect(
          cnChat.getByRole('button', { name: 'REQ-0' + (index + 1), exact: true }),
        ).toBeVisible();
      }
      await expect(vnChat.getByText('Còn 4 yêu cầu')).toBeVisible({ timeout: 25000 });
      for (const [index, group] of groups.entries()) {
        const code = 'REQ-0' + (index + 1);
        await vnChat
          .locator('li')
          .filter({ hasText: code })
          .getByRole('button', { name: 'Mở nhóm chỉnh sửa' })
          .click();
        const panel = workspace.locator(
          '[data-pair="' + (group === 'notes' ? 'files' : group) + '"]',
        );
        await expect(panel).toContainText(code);
        if (group === 'specs' || group === 'product')
          await expect(panel.locator('input:enabled').first()).toBeFocused();
        if (group === 'notes') await expect(panel.locator('textarea')).toBeFocused();
        if (group === 'files') {
          await expect(panel).toBeFocused();
          await expect(
            panel.getByTestId('handoff-upload').locator('input[type="file"]'),
          ).toBeVisible();
        }
        await panel.getByRole('button', { name: 'Hủy', exact: true }).click();
        await workspace.getByRole('tab', { name: /Trao đổi nội bộ/ }).click();
      }
      await cn.api(
        task + '/submit-results',
        {
          expectedVersion: (await cn.api<{ task: { version: string } }>(task)).task.version,
          sourcingChannelsUsed: sources,
          options,
        },
        409,
      );
      await inspect('CN_ACCEPTED');
      const line = (code: string) => vnChat.locator('li').filter({ hasText: code });
      const reply = async (code: string) => {
        await line(code).locator('textarea').fill('Đã xác nhận với khách');
        await line(code).getByRole('button', { name: 'Trả lời yêu cầu' }).click();
      };
      await reply('REQ-01');
      await expect(line('REQ-01')).toContainText('1/2');
      const note = line('REQ-04');
      await note.getByRole('button', { name: 'Mở nhóm chỉnh sửa' }).click();
      const panel = workspace.locator('[data-pair="files"]');
      await panel.locator('textarea').fill('Đóng hộp màu xanh');
      const currentSheet = await inspect('CN_ACCEPTED');
      const savedNote = workspace.waitForResponse(
        (response) => response.url().endsWith(path) && response.request().method() === 'PATCH',
      );
      await panel.getByRole('button', { name: 'Lưu nhóm' }).click();
      const response = await savedNote;
      expect(response.request().postDataJSON().expectedVersion).toBe(
        currentSheet.intakeSheet.version,
      );
      expect(response.status()).toBe(200);
      await workspace.getByRole('tab', { name: /Trao đổi nội bộ/ }).click();
      await expect(note).toContainText('0/2');
      await note.getByRole('button', { name: 'Gửi bản đã lưu' }).click();
      await expect(note).toContainText('1/2');
      await reply('REQ-04');
      await expect(note).toContainText('2/2');
      await expect(vnChat.getByText('Còn 3 yêu cầu')).toBeVisible();
      await expect(cnChat.locator('li').filter({ hasText: 'REQ-04' })).toContainText('2/2', {
        timeout: 25000,
      });
      await expect(line('REQ-01')).toContainText('1/2');
      await closeTool();
      const option = cn.page.getByTestId('cn-supplier-option-card-1');
      const reviewB = option.getByRole('checkbox', { name: /^B ·/ });
      const reviewD = option.getByRole('checkbox', { name: /^D ·/ });
      await expect(reviewB).toBeVisible({ timeout: 25000 });
      await expect(reviewD).toBeDisabled();
      await reviewB.check();
      await reviewD.check();
      const history = vnChat.getByTestId('handoff-history');
      await history.getByRole('button').click();
      await expect(history.locator('details')).toHaveCount(2);
      await expect(history).not.toContainText('E27');
      await line('REQ-01').getByRole('button', { name: 'Mở nhóm chỉnh sửa' }).click();
      const editor = workspace.locator('[data-pair="specs"]');
      for (const [name, value, unit] of [
        ['Đui', 'E27', ''],
        ['Kích thước', '60 × 110', 'mm'],
      ]) {
        await editor.locator('[data-add-spec]').click();
        await editor.getByPlaceholder('Tên thông số (VI)').last().fill(name);
        await editor.getByPlaceholder('Giá trị (VI)').last().fill(value);
        if (unit) await editor.getByPlaceholder('Đơn vị thông số').last().fill(unit);
      }
      await editor.getByRole('button', { name: 'Lưu nhóm' }).click();
      await expect(editor.locator('[data-add-spec]')).toHaveCount(0);
      const before = await cn.api<{ task: { requirement: unknown } }>(task);
      expect(JSON.stringify(before.task.requirement)).not.toContain('E27');
      await workspace.getByRole('tab', { name: /Trao đổi nội bộ/ }).click();
      await line('REQ-01').getByRole('button', { name: 'Gửi bản đã lưu' }).click();
      await expect(line('REQ-01')).toContainText('2/2');
      await expect(reviewB).not.toBeChecked({ timeout: 25000 });
      await expect(reviewD).toBeDisabled();
      await cn.page.getByTestId('cn-ask-shortcut').click();
      const cnHistory = cnChat.getByTestId('handoff-history');
      await history.getByRole('button').click();
      await cnHistory.getByRole('button').click();
      for (const view of [history, cnHistory]) {
        await expect(view.locator('details')).toHaveCount(3, { timeout: 25000 });
        const current = view.locator('details').first();
        await expect(current).toContainText('3500 K');
        await expect(current.locator('strong')).toContainText(['E27', '60 × 110 mm']);
        await expect(view.locator('details').last()).not.toContainText('E27');
      }
      return;
    }
    await cn.api(task + '/submit-results', {
      expectedVersion: (await cn.api<{ task: { version: string } }>(task)).task.version,
      sourcingChannelsUsed: sources,
      options,
    });
    await inspect('CN_QUOTED');
    await cn.page.reload();
    if (withRequests) await mobile.locator('button[aria-expanded]').click();
    await cn.page.getByTestId('cn-tool-warehouse').filter({ visible: true }).first().click();
    const directory = cn.page.getByTestId('cn-directory');
    await directory.getByRole('searchbox').fill(qa.tag);
    await directory.getByRole('button', { name: options[0].legalNameZh, exact: true }).click();
    await expect(directory.getByRole('heading').first()).toContainText(options[0].legalNameZh);
    const tabs = directory.locator('button[aria-pressed]');
    await expect(tabs).toHaveCount(4);
    for (const index of [1, 2, 3, 0]) {
      await tabs.nth(index).click();
      await expect(tabs.nth(index)).toHaveAttribute('aria-pressed', 'true');
      expect(await directory.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(
        1,
      );
    }
    await directory.getByRole('button').first().click();
    await expect(directory.getByRole('searchbox')).toHaveValue(qa.tag);
    await cn.api(
      task + '/submit-results',
      {
        expectedVersion: (await cn.api<{ task: { version: string } }>(task)).task.version,
        sourcingChannelsUsed: sources,
        options: [{ ...options[0], tieredPrices: [], unitPriceCny: '4.70' }],
      },
      409,
    );
    await vn.notice('sourcing.cn_results_submitted', 'requestId', id);
    const quotes = await vn.api<
      {
        id: string;
        sourceChannel: string;
        unitPriceCny: string;
        moq: number;
        incoterms: string;
        leadTimeDays: number;
      }[]
    >(path + '/proposal-candidates');
    expect(quotes.map((q) => q.sourceChannel).sort()).toEqual([...sources].sort());
    await open(vn.page, '/app' + path, 2);
    quotes.sort((a, b) => sources.indexOf(a.sourceChannel) - sources.indexOf(b.sourceChannel));
    const comparison = quotes.map(({ unitPriceCny, moq, incoterms, leadTimeDays }) => ({
      unitPriceCny,
      moq,
      incoterms,
      leadTimeDays,
    }));
    expect(comparison).toEqual(
      options.map(({ unitPriceCny, moq, incoterms, leadTimeDays }) => ({
        unitPriceCny: unitPriceCny.replace(/(\.\d)0$/, '$1'),
        moq,
        incoterms,
        leadTimeDays,
      })),
    );
    const form = vn.page.locator('#rfq-options');
    await expect(form.getByRole('checkbox')).toHaveCount(3);
    await workspace.getByRole('tab', { name: /Trao đổi nội bộ.*0/ }).click();
    await expect(workspace.getByRole('tabpanel')).toContainText('E27');
    await expect(vnChat.locator('li')).toHaveCount(2);
    await workspace.getByRole('tab', { name: 'Phương án NCC' }).click();
    await capture(vn.page, '06-vn-return');
    const proposals = quotes.map((q) => ({
      quoteId: q.id,
      priceCny: '5',
      exchangeRate: '3980',
      terms: {
        confirmed: true,
        moq: 1,
        leadTimeDays: 15,
        incoterms: 'FOB',
        deliveryConditions: 'Giao tại cảng',
        paymentTerms: 'Thanh toán khi nhận hàng',
        warrantyTerms: '12 tháng',
      } as const,
      notes: '',
      specs: specs.map((s, i) => ({
        key: 'spec_' + (i + 1),
        offered: q.sourceChannel === 'ALIBABA' && i === 1 ? '4000' : s.value,
      })),
    }));
    for (const q of proposals.slice(0, 2)) {
      await form
        .locator('fieldset')
        .filter({ has: form.page().getByTestId(q.quoteId + '-priceCny') })
        .getByRole('checkbox')
        .first()
        .check();
      const field = (suffix: string) =>
        form.locator('input[name="' + q.quoteId + '-' + suffix + '"]');
      const group = form
        .getByTestId(q.quoteId + '-priceCny')
        .locator('xpath=ancestor::fieldset[1]');
      await form.getByTestId(q.quoteId + '-priceCny').fill(q.priceCny);
      await form.getByTestId(q.quoteId + '-exchangeRate').fill(q.exchangeRate);
      for (const k of ['deliveryConditions', 'paymentTerms', 'warrantyTerms'] as const)
        await form.getByTestId(q.quoteId + '-' + k).fill(q.terms[k]);
      await group.getByRole('checkbox').check();
      await field('spec-1').fill(q.specs[1].offered);
    }
    await form.getByRole('button', { name: 'Duyệt hồ sơ và bảng phương án' }).click();
    const send = form.getByRole('button', { name: 'Gửi bảng phương án cho khách hàng' });
    await expect(send).toBeVisible();
    await capture(vn.page, '07-vn-preview', form);
    const publish = vn.page.waitForResponse(
      (r) => r.url().endsWith(path + '/proposals') && r.request().method() === 'POST',
    );
    await send.click();
    const published = await publish;
    expect(published.status()).toBe(201);
    responses.push('vn POST /staff/vn-intake/:id/proposals ' + published.status());
    await inspect('PROPOSALS_PUBLISHED');
    await vn.api(path + '/proposals', { reviewed: true, options: proposals.slice(2) }, 409);
    await cn.api(
      task + '/submit-results',
      {
        expectedVersion: (await cn.api<{ task: { version: string } }>(task)).task.version,
        sourcingChannelsUsed: sources,
        options: [{ ...options[0], tieredPrices: [], unitPriceCny: '4.90' }],
      },
      422,
    );
    await buyer.notice('sourcing.proposals_published', 'requestId', id);
    const offers = await buyer.api<{ moq: number }[]>('/sourcing-requests/' + id + '/proposals');
    expect(offers.map((offer) => offer.moq).sort((a, b) => a - b)).toEqual([100, 500]);
    expect(JSON.stringify(offers)).not.toMatch(/unitPriceCny|legalNameZh|sourceChannel|灯具厂/);
    await open(buyer.page, rfq, 2);
    await expect(buyer.page.getByText(/199[., ]000[., ]000/).first()).toBeVisible();
    await capture(buyer.page, '08-buyer-proposals');
    await writeFile(
      test.info().outputPath('baseline.json'),
      JSON.stringify(
        {
          requestNo,
          chromium: browser.version(),
          states,
          notices,
          responses,
          media: { uploaded: files.length, shared: ticket.task.requirement.attachments.length },
          candidates: quotes.length,
          comparison,
          published: offers.length,
        },
        null,
        2,
      ) + '\n',
    );
  } finally {
    try {
      await qa.close();
    } finally {
      await browser.close();
    }
  }
}
