import { randomUUID } from 'node:crypto';

import { expect, type Page, test } from '@playwright/test';

import {
  apiFetch,
  type AuthSession,
  loginApi,
  mountBrowserSession,
  putPresignedS3,
  uploadReadyPng,
} from './helpers';

const api = '/api/v1';
const buyerEmail = 'buyer@cvc.dev';
const excelSku = 'CVC-EX-04-028';
test.use({ actionTimeout: 15_000 });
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
    if (/(^|\.)(googleapis\.com|gstatic\.com)$/.test(new URL(request.url()).hostname)) {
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
  const rfq = (await submitted.json()) as {
    id: string;
    categoryId: string;
    structuredSpecs: Array<{ value: string }>;
  };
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
  try {
    await mountBrowserSession(staff, vn);
    await staff.goto('/app' + vnPath);
    await expect(staff.getByRole('main')).toBeVisible();
    const claim = staff.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === api + vnPath + '/claim',
    );
    await staff.getByRole('button', { name: 'Nhận xử lý phiếu' }).first().click();
    expect((await claim).status()).toBe(200);
    await send(vn, 'PATCH', vnPath, {
      normalizedProductNameVi: normalizedName,
      normalizedProductNameZh: normalizedZh,
      confirmedCategoryId: rfq.categoryId,
      targetCnTeamCode: 'CN02',
      normalizedQuantity: 200,
      normalizedUnit: '个',
      normalizedSpecs: [
        { key: 'power', labelVi: 'Công suất', labelZh: '功率', valueVi: '300W', valueZh: '300W' },
      ],
      checklistState: {
        hasClearProductAndCategory: true,
        hasSufficientSpecsOrSample: true,
        hasConfirmedPurchaseDemand: true,
        hasVerifiedCustomerContact: true,
      },
    });
    const dispatched = await send<{ dispatchedTask: { id: string; teamCode: string } }>(
      vn,
      'POST',
      vnPath + '/dispatch-cn',
      {},
    );
    expect(dispatched.dispatchedTask.teamCode).toBe('CN02');
    const cnPath = '/staff/cn-sourcing/' + dispatched.dispatchedTask.id;
    await mountBrowserSession(china, cn);
    await china.addInitScript(() => localStorage.setItem('cvc.ui.locale', 'zh'));
    await china.goto('/app' + cnPath);
    await expect(china.locator('html')).toHaveAttribute('lang', 'zh');
    await expect(china.getByText(normalizedZh, { exact: false }).first()).toBeVisible();
    const acceptTask = china.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === api + cnPath + '/accept',
    );
    await china.getByRole('button', { name: '接单处理' }).first().click();
    expect((await acceptTask).status()).toBe(200);
    await send(cn, 'POST', cnPath + '/submit-results', {
      sourcingChannelsUsed: ['1688'],
      options: [
        { legalNameZh: '储能测试 A ' + key, unitPriceCny: '95', quantity: 200, moq: 50 },
        { legalNameZh: '储能测试 B ' + key, unitPriceCny: '97', quantity: 200, moq: 60 },
      ],
    });
    const candidates = await send<Array<{ id: string; unitPriceCny: string }>>(
      vn,
      'GET',
      vnPath + '/proposal-candidates',
    );
    expect(candidates).toHaveLength(2);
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
    await send(vn, 'POST', vnPath + '/proposals', {
      options: candidates.map((candidate, index) => ({
        quoteId: candidate.id,
        priceCny: candidate.unitPriceCny,
        exchangeRate: '3500',
        notes: '',
        specs: rfq.structuredSpecs.map((spec, row) => ({
          key: 'spec_' + (row + 1),
          offered: index === 1 && row === 0 ? 'AC110V' : spec.value,
        })),
      })),
    });
    await page.reload();
    const matrix = page
      .getByRole('table')
      .filter({ has: page.getByRole('columnheader', { name: /01/ }) });
    await expect(matrix.getByRole('columnheader')).toHaveCount(3);
    await expect(matrix.getByText(/AC110V/)).toBeVisible();
    const selection = matrix.getByRole('button', { name: /Mở Deal Room/i }).first();
    await selection.click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /Mở Deal Room/i })
      .click();
    await expect(page).toHaveURL(/\/app\/buyer\/orders\/[^/]+$/);
    const orderId = new URL(page.url()).pathname.split('/').pop()!;
    const orderPath = '/orders/' + orderId;
    const order = await send<{ dealRoomId: string }>(buyer, 'GET', orderPath);
    const roomId = order.dealRoomId;
    const invite = await send<{ path: string; pin: string }>(
      vn,
      'POST',
      '/deal-rooms/' + roomId + '/guest-invite',
      { withPin: true },
    );
    await guest.goto(invite.path);
    await guest.getByLabel('代表姓名').fill('供应商代表');
    await guest.getByLabel(/PIN/).fill(invite.pin);
    const claimed = guest.waitForResponse(
      (response) => new URL(response.url()).pathname === api + '/guest/deals/claim',
    );
    await guest.getByRole('button', { name: '加入洽谈室' }).click();
    const guestSession = (await (await claimed).json()) as { token: string };
    const guestActor = { accessToken: guestSession.token };
    const authenticated = '/deal-rooms/' + roomId;
    const scoped = '/guest/deals/' + roomId;
    const posted = guest.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === api + scoped + '/messages',
    );
    await guest.getByLabel('留言').fill('样品已准备 ' + key);
    await guest.getByRole('button', { name: '发送', exact: true }).click();
    await expect(guest.getByText('样品已准备 ' + key, { exact: true })).toBeVisible();
    const message = (await (await posted).json()) as { id: string };
    expect(message.id).toBeTruthy();
    await send(vn, 'PUT', '/messages/' + message.id + '/translations/vi', {
      text: 'Mẫu đã sẵn sàng ' + key,
    });
    await send(buyer, 'POST', authenticated + '/messages', { body: 'Khách xác nhận ' + key });
    await send(vn, 'POST', authenticated + '/messages', { body: 'CVC đã kiểm tra ' + key });
    for (const text of ['Mẫu đã sẵn sàng ', 'Khách xác nhận ', 'CVC đã kiểm tra ']) {
      await expect(guest.getByText(text + key, { exact: true })).toBeVisible();
    }
    const offer = await send<{ id: string }>(buyer, 'POST', authenticated + '/offers', {
      unitPrice: 350000,
      quantity: 100,
      currency: 'VND',
    });
    await send(guestActor, 'POST', scoped + '/offers/' + offer.id + '/accept', {});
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
    const doc = await send<{ url: string }>(
      guestActor,
      'GET',
      scoped + '/contracts/' + contract.id + '/document',
    );
    const pdf = await fetch(doc.url);
    expect(pdf.ok).toBe(true);
    const bytes = Buffer.from(await pdf.arrayBuffer());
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
    await expect(guest.getByText(/定金.*APPROVED/)).toBeVisible();
  } finally {
    await Promise.all([staff.close(), china.close(), guest.close()]);
  }
});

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
