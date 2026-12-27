import { randomUUID } from 'node:crypto';

import { expect, type Page, test } from '@playwright/test';

import {
  apiFetch,
  type AuthSession,
  loginApi,
  makeUniquePngBuffer,
  mountBrowserSession,
  putPresignedS3,
  uploadReadyPng,
} from './helpers';
import { approve, client } from './phase-k/journey';
const api = '/api/v1';
const buyerEmail = 'buyer@cvc.dev';
const excelSku = 'CVC-EX-04-028';
test.use({ trace: 'off', screenshot: 'off', video: 'off', actionTimeout: 15_000 });
test.skip(
  process.env.E2E_PHASE_H_FIXTURES !== '1',
  'Requires seeded Phase H fixtures and manual signing.',
);

async function send<T = Record<string, unknown>>(
  actor: Pick<AuthSession, 'accessToken'>,
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const response = await apiFetch<T>(api + path, { token: actor.accessToken, method, body });
  expect(
    response.ok,
    `${method} ${path}: ${response.status} ${JSON.stringify(response.body)}`,
  ).toBe(true);
  return response.body;
}

function monitorExternalRequests(page: Page) {
  const blocked: string[] = [];
  page.on('request', (request) => {
    if (
      /(^|\.)(google\.com|googleapis\.com|gstatic\.com|googletagmanager\.com|google-analytics\.com|firebaseio\.com|recaptcha\.net|facebook\.com|facebook\.net|fbcdn\.net)$/i.test(
        new URL(request.url()).hostname,
      )
    ) {
      blocked.push(request.url());
    }
  });
  return blocked;
}

test('H7 buyer, VN staff, CN staff and guest complete sourcing on the dev stack', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const key = randomUUID().slice(0, 8);
  const external = monitorExternalRequests(page);
  const productPath = '/san-pham/' + excelSku;
  await page.goto('/');
  await page.getByRole('button', { name: 'Chỉ dùng thiết yếu' }).click();
  await expect(page.getByRole('link', { name: /CVC/i }).first()).toBeVisible();
  const banner = page.getByTestId('service-banner-carousel');
  await expect(banner).toBeVisible();
  await expect(banner.getByRole('group').getByRole('button')).toHaveCount(3);
  await expect(page.getByRole('tab', { name: 'Nguồn hàng' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Nhà cung cấp' })).toBeVisible();
  const tiles = page.getByTestId('sourcing-product-tile');
  await expect(tiles.nth(5)).toBeVisible();
  if (page.viewportSize()?.width === 1440) {
    const first = await tiles.first().boundingBox();
    const sixth = await tiles.nth(5).boundingBox();
    expect(sixth?.y).toBe(first?.y);
    expect(sixth!.x).toBeGreaterThan(first!.x);
  }
  const catalogBytes = await page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .reduce((sum, entry) => sum + (entry as PerformanceResourceTiming).encodedBodySize, 0),
  );
  expect(catalogBytes).toBeGreaterThan(0);
  expect(catalogBytes).toBeLessThan(2 * 1024 * 1024);

  const menu = page.getByRole('button', { name: 'Mở menu điều hướng' });
  if (await menu.isVisible()) await menu.click();
  await page
    .getByRole('link', { name: /^Đăng nhập$/ })
    .first()
    .click();
  await page.getByLabel(/Địa chỉ email/i).fill(buyerEmail);
  await page.locator('input[type="password"]').fill(process.env.E2E_BUYER_PASSWORD ?? 'Dev@123456');
  await page.getByRole('button', { name: /^Đăng nhập$/ }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId('public-account-trigger')).toBeVisible();

  await page.goto(productPath);
  const publicProduct = await apiFetch(api + '/public/products/' + excelSku);
  expect(publicProduct.status).toBe(200);
  expect(JSON.stringify(publicProduct.body)).not.toMatch(/Giá 110V|costPriceCny|\d\s+NDT/i);
  await page
    .getByTestId('product-gallery')
    .getByRole('button', { name: 'Phóng to ảnh sản phẩm' })
    .first()
    .click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('radio', { name: 'AC220V' }).click();
  await page.getByTestId('product-request-quantity').fill('200');
  await page.getByTestId('product-request-notes').fill('Xin gửi báo giá ' + key);
  await page.getByTestId('product-request-submit').click();
  await expect(page).toHaveURL(/\/app\/buyer\/rfqs\/new\?/);
  await expect(page.getByLabel(/Số lượng dự kiến đặt/i)).toHaveValue('200');
  await page.getByLabel(/Họ và tên người liên hệ/i).fill('Khách kiểm thử H7');
  await page.getByLabel(/Gọi điện thoại/i).check();
  await page.getByLabel(/Số điện thoại nhận phản hồi/i).fill('0908127390');
  const submission = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === api + '/sourcing-requests',
  );
  await page.getByRole('button', { name: /Gửi yêu cầu chính thức/i }).click();
  const submitted = await submission;
  expect(submitted.status()).toBe(201);
  const rfq = (await submitted.json()) as { id: string; structuredSpecs: Array<{ value: string }> };
  expect(rfq.structuredSpecs.some((spec) => spec.value.includes('AC220V'))).toBe(true);
  await expect(page).toHaveURL(new RegExp('/app/buyer/rfqs/' + rfq.id + '$'));
  expect(external).toEqual([]);

  const [buyer, vn, cn, admin] = await Promise.all([
    loginApi(buyerEmail, process.env.E2E_BUYER_PASSWORD),
    loginApi('sales@cvc.dev'),
    loginApi('cn-sourcing@cvc.dev'),
    loginApi('admin@cvc.dev'),
  ]);
  const vnPath = '/staff/vn-intake/' + rfq.id;
  const normalizedName = 'H7 trạm điện ' + key;
  const normalizedZh = '便携储能电源 ' + key;
  const baseURL = new URL(page.url()).origin;
  const staff = await browser.newPage({ baseURL });
  const china = await browser.newPage({ baseURL });
  const guest = await browser.newPage({ baseURL });
  const chinaExternal = monitorExternalRequests(china);
  const guestExternal = monitorExternalRequests(guest);
  try {
    await mountBrowserSession(staff, vn);
    await staff.goto('/app' + vnPath);
    await expect(staff.getByRole('button', { name: 'Nhận xử lý phiếu' }).first()).toBeVisible();
    const staffConsent = staff.getByRole('button', { name: 'Chỉ dùng thiết yếu' });
    if (await staffConsent.isVisible()) await staffConsent.click();
    const claim = staff.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === api + vnPath + '/claim',
    );
    await staff.getByRole('button', { name: 'Nhận xử lý phiếu' }).first().click();
    expect((await claim).status()).toBe(200);
    const edit = async (pair: string) =>
      staff
        .locator('[data-pair="' + pair + '"]')
        .getByRole('button', { name: 'Sửa nhóm' })
        .click();
    const save = async (pair: string) => {
      const panel = staff.locator('[data-pair="' + pair + '"]');
      await panel.getByRole('button', { name: 'Lưu nhóm' }).click();
      await expect(panel.getByRole('button', { name: 'Sửa nhóm' })).toBeVisible();
    };
    await edit('product');
    await staff.getByLabel('Tên sản phẩm chuẩn hóa (Tiếng Việt)').fill(normalizedName);
    await staff.getByLabel(/Tên sản phẩm Tiếng Trung/).fill(normalizedZh);
    const category = staff.getByLabel(/Ngành hàng xác nhận/);
    const mappedCategory = category.getByRole('option', { name: /→ CN02$/ }).first();
    await expect(mappedCategory).toBeAttached();
    await category.selectOption((await mappedCategory.getAttribute('value')) ?? '');
    await expect(staff.getByLabel(/Đội tìm nguồn Trung Quốc nhận phiếu/)).toHaveValue('CN02');
    await save('product');
    await edit('demand');
    await staff.getByLabel('Số lượng chuẩn hóa').fill('200');
    await staff.getByRole('textbox', { name: 'Đơn vị tính', exact: true }).fill('个');
    await save('demand');
    await edit('specs');
    await staff.getByRole('button', { name: /Thêm dòng thông số/ }).click();
    await staff
      .getByLabel(/Tên thông số \(VI\)/)
      .last()
      .fill('Công suất');
    await staff
      .getByLabel(/参数名 \(ZH\)/)
      .last()
      .fill('功率');
    await staff
      .getByLabel(/Giá trị \(VI\)/)
      .last()
      .fill('300W');
    await staff
      .getByLabel(/参数值 \(ZH\)/)
      .last()
      .fill('300W');
    await save('specs');
    const dispatchButton = staff.getByRole('button', { name: /Gửi sang (Đội Trung Quốc|TQ)$/ });
    await expect(dispatchButton).toBeDisabled();
    for (const item of [/^1\. Đã/, /^2\. Đã/, /^3\. Đã/, /^4\. Đã/, /^5\. Đã/]) {
      const checkbox = staff.getByRole('checkbox', { name: item });
      await checkbox.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await checkbox.check();
      await expect(checkbox).toBeChecked();
    }
    const dispatchResponse = staff.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === api + vnPath + '/dispatch-cn',
    );
    await dispatchButton.click();
    await staff.getByRole('button', { name: 'Xác nhận gửi', exact: true }).click();
    const dispatch = await dispatchResponse;
    expect(dispatch.ok()).toBe(true);
    const dispatched = (await dispatch.json()) as {
      dispatchedTask: { id: string; teamCode: string };
    };
    expect(dispatched.dispatchedTask.teamCode).toBe('CN02');
    const cnPath = '/staff/cn-sourcing/' + dispatched.dispatchedTask.id;
    await mountBrowserSession(china, cn);
    await china.addInitScript(() => localStorage.setItem('cvc.ui.locale', 'zh'));
    await china.goto('/app' + cnPath);
    await expect(china.locator('html')).toHaveAttribute('lang', 'zh');
    await expect(china.getByText(normalizedZh, { exact: false }).first()).toBeVisible();
    const cnConsent = china.getByRole('button', { name: '仅使用必要项' });
    if (await cnConsent.isVisible()) await cnConsent.click();
    const acceptTask = china.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === api + cnPath + '/accept',
    );
    await china.getByRole('button', { name: '接单处理' }).first().click();
    expect((await acceptTask).status()).toBe(200);
    if (await china.getByTestId('cn-ask-shortcut').isVisible()) {
      await china
        .locator('nav')
        .filter({ has: china.getByTestId('cn-ask-shortcut') })
        .locator('button[aria-expanded="false"]')
        .click();
    }
    await china.getByTestId('cn-tool-channels').click();
    await china.getByRole('checkbox', { name: /渠道 2 · 1688/ }).check();
    await china.getByRole('checkbox', { name: /渠道 3 · Alibaba/ }).check();
    await china.keyboard.press('Escape');

    const supplierNames = ['储能测试 A ' + key, '储能测试 B ' + key];
    for (const [index, name] of supplierNames.entries()) {
      if (index) await china.getByRole('button', { name: /添加另一套供应商报价方案/ }).click();
      const card = china.getByTestId('cn-supplier-option-card-' + (index + 1));
      await card.getByTestId('cn-productName').fill(name);
      await card.getByTestId('product-copy').click();
      await card.getByTestId('product-overwrite').click();
      await card.getByTestId('product-photo').setInputFiles({
        name: 'lamp.png',
        mimeType: 'image/png',
        buffer: await china.screenshot({ clip: { x: 0, y: 0, width: 20, height: 20 } }),
      });
      await card.getByTestId('company-type').selectOption('MANUFACTURER');
      for (const [k, value] of Object.entries({
        code: ('QA' + index + key.replace(/[^a-z0-9]/gi, '').slice(-15)).padEnd(18, 'A'),
        province: '广东',
        city: '中山',
        companyAddress: '古镇 12',
        mainProducts: 'LED',
        contactName: '王',
        contactWechat: 'wx-test',
      }))
        await card.getByTestId('company-' + k).fill(value);
      const channel = china.getByLabel(/该供应商发现渠道/).nth(index);
      await expect(channel).toHaveValue('');
      await channel.selectOption(index === 0 ? '1688' : 'ALIBABA');
      await china
        .getByLabel(/渠道详情/)
        .nth(index)
        .fill('internal-' + key + '-' + index);
      await china
        .getByLabel(/供应商公司全称/)
        .nth(index)
        .fill(name);
      await china
        .getByLabel(/人民币单价 CNY/)
        .nth(index)
        .fill(index === 0 ? '95' : '97');
      await china.getByLabel('对应报价数量').nth(index).fill('200');
      await china
        .getByLabel(/最小起订量/)
        .nth(index)
        .fill(index === 0 ? '50' : '60');
      await card.getByLabel(/交货地点或港口/).fill('上海');
      await card.getByLabel(/生产交货周期/).fill('15');
      for (const key of ['sample', 'packaging', 'documents'])
        await card.getByTestId('cn-cap-' + key).selectOption('yes');
      await card.getByLabel(/付款方式/).selectOption('UNCONFIRMED');
      await card.getByLabel(/报价税费/).selectOption('false');
      await card.getByLabel(/报价有效期至/).fill('2099-12-31');
      await card.getByTestId('product-confirm').check();
      for (const key of ['contact', 'legal', 'price', 'specs', 'capacity', 'terms'])
        await card.getByTestId('cn-check-' + key).check();
      await card.getByTestId('cn-batch-select').check();
    }
    const submittedQuotes = china.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === api + cnPath + '/submit-results',
    );
    await china.getByRole('button', { name: /提交寻源结果回越南/ }).click();
    await china.getByTestId('cn-confirm-batch').click();
    expect((await submittedQuotes).ok()).toBe(true);
    const warehousePath = '/staff/sourcing-warehouse';
    const warehouse = await send<{
      items: Array<{
        id: string;
        nameVi: string;
        quoteCount: number;
        latestQuote: { supplierId: string };
      }>;
    }>(vn, 'GET', warehousePath + '?q=' + encodeURIComponent(key));
    const stored = warehouse.items.find((item) => item.nameVi === normalizedName);
    expect(stored?.quoteCount).toBe(2);
    const requote = await send<{ targets: Array<{ messageZh: string }> }>(
      vn,
      'POST',
      warehousePath + '/re-quote',
      {
        productId: stored!.id,
        supplierIds: [stored!.latestQuote.supplierId],
        quantity: 500,
      },
    );
    expect(requote.targets[0].messageZh).toMatch(/功率.*300W/s);
    const sales = client(staff.context(), vn.accessToken);
    const quotes = await sales<{ id: string; sourceChannel: string }[]>(
      vnPath + '/proposal-candidates',
    );
    expect(quotes).toHaveLength(2);
    await approve(
      sales,
      vnPath,
      quotes.map((q, i) => ({
        quoteId: q.id,
        priceCny: i ? '102' : '100',
        exchangeRate: '3500',
        terms: {
          confirmed: true,
          moq: i ? 60 : 50,
          leadTimeDays: 15,
          incoterms: 'EXW',
          deliveryConditions: 'Giao tại cảng',
          paymentTerms: 'Thanh toán khi nhận hàng',
          warrantyTerms: '12 tháng',
        },
        notes: '',
        mediaFileIds: [],
        specs: rfq.structuredSpecs.map((spec, index) => ({
          key: 'spec_' + (index + 1),
          offered: i && !index ? 'AC110V' : spec.value,
        })),
      })),
    );
    await staff.reload();
    await staff.locator('#tab-optionsTab').click();
    await expect(staff.locator('#rfq-options')).toContainText(supplierNames[0]);
    const choices = staff.locator('#rfq-options form fieldset > label > input[type=checkbox]');
    await expect(choices).toHaveCount(2);
    for (const choice of await choices.all()) await choice.check();
    await staff.getByRole('button', { name: 'Duyệt hồ sơ và bảng phương án' }).click();
    const publish = staff.waitForResponse(
      (r) =>
        r.request().method() === 'POST' &&
        new URL(r.url()).pathname === api + vnPath + '/proposals',
    );
    await staff.getByRole('button', { name: 'Gửi bảng phương án cho khách hàng' }).click();
    expect((await publish).status()).toBe(201);
    await page.reload();
    const matrix = page
      .getByRole('table')
      .filter({ has: page.getByRole('columnheader', { name: /01/ }) });
    await expect(matrix.getByRole('columnheader')).toHaveCount(3);
    await expect(matrix.getByText(/AC110V/)).toBeVisible();
    await expect(page.locator('body')).not.toContainText('internal-' + key);
    const selection = matrix.getByRole('button', { name: /Mở Deal Room/i }).first();
    await selection.click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /Mở Deal Room/i })
      .click();
    await expect(page).toHaveURL(/\/app\/buyer\/orders\/[^/]+$/);
    const orderId = new URL(page.url()).pathname.split('/').pop()!;
    const orderPath = '/orders/' + orderId;
    const order = await send<{ dealRoomId: string; orderNo: string }>(buyer, 'GET', orderPath);
    const roomId = order.dealRoomId;
    await staff.setViewportSize({ width: 360, height: 800 });
    await staff.reload();
    const createLink = staff.getByRole('button', {
      name: 'Tạo link tham gia 1 lần cho Nhà cung cấp',
    });
    await expect(createLink).toBeVisible();
    const pinLabel = staff.getByText('PIN', { exact: true });
    await expect(pinLabel).toBeVisible();
    const pinBounds = await pinLabel.boundingBox();
    expect((await createLink.boundingBox())!.y).toBeGreaterThan(pinBounds!.y + pinBounds!.height);
    const quickNav = staff.getByRole('navigation', { name: 'Điều hướng nhanh trên điện thoại' });
    await expect(quickNav).toBeVisible();
    expect(
      await quickNav.evaluate((el) =>
        Array.from(el.querySelectorAll('a span')).every(
          (label) =>
            label.getBoundingClientRect().width <=
            label.closest('a')!.getBoundingClientRect().width,
        ),
      ),
    ).toBe(true);
    await createLink.click();
    const link = staff.getByRole('textbox', { name: 'Sao chép link' });
    await expect(link).toBeVisible();
    const guestUrl = await link.inputValue();
    const pin = await link.locator('xpath=ancestor::section[1]').locator('code').innerText();
    expect(
      new URL(guestUrl).origin === baseURL && new URL(guestUrl).pathname.startsWith('/guest/deal/'),
    ).toBe(true);
    expect(/^\d{6}$/.test(pin)).toBe(true);
    const invitation = await staff.getByRole('textbox', { name: 'Lời mời song ngữ' }).inputValue();
    expect(invitation.includes(pin)).toBe(false);
    await guest.goto(guestUrl);
    await guest.locator('input[name=name]').fill('供应商代表');
    await guest.locator('input[name=pin]').fill(pin);
    const claimed = guest.waitForResponse(
      (response) => new URL(response.url()).pathname === api + '/guest/deals/claim',
    );
    await guest.locator('button[type=submit]').click();
    const guestSession = (await (await claimed).json()) as { token: string };
    const guestActor = { accessToken: guestSession.token };
    const authenticated = '/deal-rooms/' + roomId;
    const scoped = '/guest/deals/' + roomId;
    await guest.waitForURL('**/guest/deal/session');
    await expect(guest.getByRole('button', { name: '与买家聊天' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(guest.getByRole('button', { name: '提交报价' })).toBeHidden();
    const posted = guest.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === api + scoped + '/messages',
    );
    const sampleImage = makeUniquePngBuffer().buffer;
    await guest.getByLabel(/选择图片、视频或 PDF/).setInputFiles({
      name: 'sample-' + key + '.png',
      mimeType: 'image/png',
      buffer: sampleImage,
    });
    await guest.locator('textarea[name=body]').fill('样品已准备 ' + key);
    await guest.getByRole('button', { name: '发送', exact: true }).click();
    await expect(guest.getByText('样品已准备 ' + key, { exact: true })).toBeVisible();
    await expect(guest.getByRole('button', { name: '下载附件 image/png' })).toBeVisible();
    const guestMessageResponse = await posted;
    expect(guestMessageResponse.status()).toBe(201);
    const message = (await guestMessageResponse.json()) as {
      id: string;
      attachments: Array<{ id: string }>;
    };
    expect(message.id).toBeTruthy();
    expect(message.attachments).toHaveLength(1);
    await expect
      .poll(async () => {
        const view = await send<{
          messages: Array<{ id: string; attachments: Array<{ scanStatus: string }> }>;
        }>(guestActor, 'GET', scoped);
        return view.messages.find((item) => item.id === message.id)?.attachments[0]?.scanStatus;
      })
      .toBe('CLEAN');
    const guestFile = async (path: string, type: string) => {
      const url = baseURL + api + scoped + path;
      const unauthorized = await fetch(url);
      expect([401, 403, 404]).toContain(unauthorized.status);
      await unauthorized.body?.cancel();
      const file = await fetch(url, {
        headers: { Authorization: 'Bearer ' + guestActor.accessToken },
        redirect: 'error',
      });
      expect(file.status).toBe(200);
      expect(file.headers.get('cache-control')).toContain('no-store');
      expect(file.headers.get('content-disposition')).toContain('attachment');
      expect(file.headers.get('content-type')).toContain(type);
      return Buffer.from(await file.arrayBuffer());
    };
    const downloaded = await guestFile('/attachments/' + message.attachments[0].id, 'image/');
    expect(downloaded.length).toBeGreaterThan(0);
    await guest.getByRole('button', { name: '请求 CVC 协助' }).click();
    await staff.getByRole('button', { name: 'Nhận hỗ trợ và vào chat' }).click();
    await staff
      .getByText('样品已准备 ' + key, { exact: true })
      .locator('xpath=ancestor::article[1]')
      .getByRole('button', { name: 'Nhập bản dịch tay' })
      .click();
    await staff.getByPlaceholder('Nhập bản dịch thủ công (vi)').fill('Mẫu đã sẵn sàng ' + key);
    await staff.getByRole('button', { name: 'Lưu bản dịch' }).click();
    await send(buyer, 'POST', authenticated + '/messages', { body: 'Khách xác nhận ' + key });
    await staff.locator('textarea[name=body]').fill('CVC đã kiểm tra ' + key);
    await staff.getByRole('button', { name: 'Gửi tin' }).click();
    for (const text of ['Mẫu đã sẵn sàng ', 'Khách xác nhận ', 'CVC đã kiểm tra ']) {
      await expect(guest.getByText(text + key, { exact: true })).toBeVisible();
    }
    await staff.getByRole('button', { name: 'Kết thúc hỗ trợ và rời chat' }).click();
    await expect(staff.locator('textarea[name=body]')).toHaveCount(0);
    await guest.getByRole('button', { name: '报价与交易详情' }).click();
    const offer = await send<{ id: string }>(buyer, 'POST', authenticated + '/offers', {
      unitPrice: 350000,
      quantity: 100,
      currency: 'VND',
    });
    const accepted = guest.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === api + scoped + '/offers/' + offer.id + '/accept',
    );
    await guest.getByRole('button', { name: '接受报价' }).click();
    expect((await accepted).ok()).toBe(true);
    await send(guestActor, 'POST', scoped + '/terms', {
      terms: { specification: '300W', depositPercent: 30 },
    });
    await send(buyer, 'POST', authenticated + '/terms/lock');
    await send(guestActor, 'POST', scoped + '/confirm-terms', {});
    const sample = await send<{ id: string }>(buyer, 'POST', orderPath + '/samples', {});
    const samplePath = '/samples/' + sample.id;
    await expect(guest.getByRole('button', { name: '更新样品' })).toBeVisible();
    await expect(guest.getByRole('button', { name: '确认寄出样品' })).toHaveCount(0);
    await guest.getByLabel('样品说明').fill('样品已准备');
    await guest.getByRole('button', { name: '更新样品' }).click();
    await guest.getByLabel('承运商').fill('SF Express');
    await guest.getByLabel('运单号').fill('SF' + key);
    const shipped = guest.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === api + scoped + samplePath + '/ship',
    );
    await guest.getByRole('button', { name: '确认寄出样品' }).click();
    expect((await shipped).status()).toBe(201);
    await send(buyer, 'POST', samplePath + '/receive', {});
    await send(buyer, 'POST', samplePath + '/approve', {});
    await send(buyer, 'PUT', orderPath + '/customer-info', {
      orgType: 'PERSONAL',
      legalName: 'Khách kiểm thử H7',
      phone: '0908127390',
      address: 'Hồ Chí Minh',
    });
    const contract = await send<{ id: string; parties: Array<{ id: string }> }>(
      vn,
      'POST',
      '/admin/contracts/from-owner',
      { ownerType: 'sourcing_order', ownerId: orderId, locale: 'vi-en', autoRender: false },
    );
    const contractPath = '/admin/contracts/' + contract.id;
    await send(vn, 'POST', contractPath + '/render', { reviewVersion: 1, locale: 'vi-en' });
    const bytes = await guestFile('/contracts/' + contract.id + '/document', 'application/pdf');
    expect(bytes.subarray(0, 4).toString()).toBe('%PDF');
    const signedBytes = Buffer.concat([bytes, Buffer.from('\n% H7 manual signing fixture ' + key)]);
    const signed = await send<{ fileId: string; uploadUrl: string }>(
      admin,
      'POST',
      '/files/presign',
      {
        purpose: 'general',
        mime: 'application/pdf',
        sizeBytes: signedBytes.length,
      },
    );
    expect(await putPresignedS3(signed.uploadUrl, signedBytes, 'application/pdf')).toBe(200);
    const fileUrl = new URL(signed.uploadUrl);
    if (fileUrl.pathname.startsWith('/signed-media/')) {
      expect(fileUrl.origin).toBe(baseURL);
      const unsigned = fileUrl.origin + fileUrl.pathname;
      expect((await fetch(unsigned)).status).toBe(403);
      expect((await fetch(unsigned.replace('/signed-media/', '/'))).status).toBe(403);
      fileUrl.searchParams.set('X-Amz-Signature', '0'.repeat(64));
      expect((await fetch(fileUrl)).status).toBe(403);
    }
    await send(admin, 'POST', '/files/' + signed.fileId + '/confirm', {});
    await send(vn, 'POST', contractPath + '/send', {});
    await send(admin, 'POST', contractPath + '/signed-file', { fileId: signed.fileId });
    for (const party of contract.parties) {
      await send(admin, 'POST', contractPath + '/parties/' + party.id + '/confirm', {});
    }
    expect((await send<{ status: string }>(buyer, 'GET', '/contracts/' + contract.id)).status).toBe(
      'SIGNED',
    );
    await send(buyer, 'POST', orderPath + '/transition', { to: 'DEPOSIT' });
    const payment = await send<{ id: string; amount: string }>(
      buyer,
      'POST',
      orderPath + '/payments',
      { kind: 'DEPOSIT' },
    );
    expect(String(payment.amount)).toBe('10500000');
    await send(buyer, 'GET', '/payments/' + payment.id + '/qr?format=json');
    const proof = await uploadReadyPng(buyer.accessToken, 'payment_proof');
    await send(buyer, 'POST', '/payments/' + payment.id + '/proofs', {
      fileObjectIds: [proof.fileObjectId],
      amount: 10500000,
      senderBank: 'H7 fixture',
      transactionRef: key,
      transferredAt: new Date().toISOString(),
    });
    await send(admin, 'POST', '/admin/payments/' + payment.id + '/approve', {
      receivedAmount: 10500000,
      checklist: {
        correctReceivingAccount: true,
        correctAmount: true,
        correctReference: true,
        validTransferTime: true,
        uniqueProofImage: true,
        settledInBankStatement: true,
      },
    });
    await expect(guest.getByText(/定金.*已批准/)).toBeVisible();
  } finally {
    await Promise.all([staff.close(), china.close(), guest.close()]);
  }
  expect([...external, ...chinaExternal, ...guestExternal]).toEqual([]);
});

for (const width of [360, 390, 1440]) {
  test('Cookie choices and search remain legible at ' + width + ' px', async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    const banner = page.getByTestId('cookie-consent-banner');
    await expect(banner).toBeVisible();
    for (const theme of ['dark', 'light']) {
      await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
      await expect(banner).toHaveCSS('background-color', /^rgb\(/);
    }
    await banner.getByRole('button', { name: 'Tùy chỉnh từng nhóm' }).click();
    if (width === 360) await page.setViewportSize({ width: 640, height: 360 });
    const save = banner.getByRole('button', { name: 'Lưu lựa chọn Cookie' });
    await save.scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport({ ratio: 0.99 });
    await save.click();
    await expect(banner).toBeHidden();
    await page.setViewportSize({ width, height: 800 });
    await page.reload();
    await expect(page.getByTestId('sourcing-product-tile').first()).toBeVisible();
    await expect(banner).toBeHidden();
    await page.evaluate(() => window.scrollTo(0, 1200));
    const sticky = page.getByTestId('discovery-sticky-search');
    await expect(sticky).toBeVisible();
    await expect(sticky).toHaveCSS('background-color', /^rgba?\(.*(?:0\.95\)|255\))$/);
  });
}

for (const width of [390, 360]) {
  test('H7 public pages fit at ' + width + ' px', async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const external = monitorExternalRequests(page);
    const stores = await apiFetch<{ items: Array<{ slug: string }> }>(
      api + '/public/stores?limit=1',
    );
    expect(stores.ok).toBe(true);
    expect(stores.body.items[0]).toBeDefined();
    for (const pathname of [
      '/',
      '/gian-hang',
      '/gian-hang/' + stores.body.items[0].slug,
      '/san-pham/' + excelSku,
    ]) {
      await page.goto(pathname);
      await expect(page.getByRole('main')).toBeVisible();
      await expect(page.locator('h1').first()).toBeVisible();
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width);
    }
    expect(external).toEqual([]);
  });
}
