import { randomUUID } from 'node:crypto';

import { expect, type Locator, type Page, test } from '@playwright/test';

import {
  balanced,
  fixture,
  orderFixture,
  returnedGoods,
  secondReviewer,
} from '../apps/api/test/finance-fixture';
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
const btn = (p: Page | Locator, name: RegExp) => p.getByRole('button', { name }).first();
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
  p.setDefaultTimeout(35000);
  await mountBrowserSession(p, await loginApi(id + '@cvc.dev'));
  if (id === 'multi') {
    await p.goto('/app/account/profile', { waitUntil: 'networkidle' });
    const select = p.locator('#active-role-select');
    if ((await select.inputValue()) !== role)
      await save(p, '/me/active-role', () => select.selectOption(role));
    await expect(select).toHaveValue(role);
  }
}

async function visit(p: Page, user: string, url: string) {
  await open(p, user, user);
  await p.goto(url, { waitUntil: 'networkidle' });
  await expect(p).not.toHaveURL(/login/);
}
const image = () => ({
  name: tag() + '.png',
  mimeType: 'image/png',
  buffer: makeUniquePngBuffer().buffer,
});
const row = (p: Page, no: string) => p.locator('tr').filter({ hasText: no }).first();
async function pay(p: Page, no: string, dual = false) {
  await visit(p, 'admin', '/admin/finance?tab=disbursements');
  const r = row(p, no);
  await save(p, '/approve', btn(r, /Approve/));
  if (dual) {
    await expect(btn(r, /Đánh dấu đã chuyển/)).toHaveCount(0);
    const reviewer = await secondReviewer();
    try {
      await mountBrowserSession(p, await loginApi(reviewer.email, reviewer.password));
      await p.goto('/admin/finance?tab=disbursements', { waitUntil: 'networkidle' });
      await save(p, '/approve', btn(r, /Approve/));
    } finally {
      await reviewer.close();
    }
    await visit(p, 'admin', '/admin/finance?tab=disbursements');
  }
  await btn(r, /Đánh dấu đã chuyển/).click();
  const d = p.getByRole('dialog');
  await d.locator('input[type=file]').setInputFiles(image());
  await d.getByPlaceholder('FT26...').fill(tag());
  await save(p, '/mark-paid', btn(d, /Đánh dấu đã chuyển/));
  await p.reload({ waitUntil: 'networkidle' });
  await expect(r).toBeVisible();
  await expect(r.getByRole('button', { name: /Approve|Đánh dấu/ })).toHaveCount(0);
}
test('withdrawal approval and receipt', async ({ page: p }) => {
  await visit(p, 'participant', '/app/participant/wallet');
  await p.locator('main input[placeholder="0"]').first().fill('100000');
  await p.locator('main input').last().fill(tag());
  const wd = await (await save(p, '/me/withdrawals', btn(p, /Gửi yêu cầu rút tiền/))).json();
  await pay(p, wd.withdrawalNo);
  await visit(p, 'participant', '/app/participant/wallet');
  await save(p, '/' + wd.id + '/confirm-received', btn(p, /Xác nhận đã nhận tiền/));
});
test('settlement from POS to payment', async ({ page: p }) => {
  await visit(p, 'retailer', '/app/retailer/pos');
  const form = p.locator('main form').first();
  await form.locator('input').first().fill('CVC-004');
  const sale = await (await save(p, '/sales/scan', form.locator('button[type=submit]'))).json();
  await visit(p, 'admin', '/admin/settlements');
  const select = p.getByRole('combobox', { name: 'Điểm bán' });
  await select.selectOption(sale.store.id);
  const instant = Date.parse(sale.soldAt);
  const when = (ms: number) => new Date(instant + ms).toISOString().slice(0, 19);
  await p.getByLabel('Bắt đầu', { exact: true }).fill(when(-1000));
  await p.getByLabel('Kết thúc', { exact: true }).fill(when(1500));
  const period = await (await save(p, '/settlements/generate', btn(p, /Tạo kỳ đối soát/))).json();
  expect(period.saleCount).toBe(1);
  await visit(p, 'retailer', '/app/retailer/settlements');
  await save(
    p,
    '/' + period.id + '/confirm',
    btn(row(p, period.settlementNo), /Xác nhận khớp số liệu/),
  );
  await visit(p, 'admin', '/admin/settlements');
  await select.selectOption(sale.store.id);
  const card = p.locator('[data-period="' + period.id + '"]');
  const approved = await (
    await save(p, '/' + period.id + '/approve', btn(card, /Duyệt kỳ đối soát/))
  ).json();
  expect(approved.ledgerTransactionId).toBeTruthy();
  await card.getByLabel('Mã chuyển khoản').fill(tag());
  const paid = await (
    await save(p, '/' + period.id + '/pay', btn(card, /Ghi nhận đã nộp tiền/))
  ).json();
  expect(paid).toMatchObject({ status: 'PAID', debtAmount: 0 });
  expect(await balanced(approved.ledgerTransactionId)).toBe(true);
  expect(await balanced(paid.paymentLedgerTransactionId)).toBe(true);
});

async function transfer(p: Locator, proof = image(), ref = tag()) {
  await p.getByLabel('Mã chuyển khoản').fill(ref);
  await p.locator('input[type=file]').setInputFiles(proof);
}
test('45 day return checks eligibility, inspection, approval and payout', async ({ page: p }) => {
  const early = await returnedGoods(44),
    ready = await returnedGoods(46);
  await visit(p, 'participant', '/app/participant/returns');
  const select = p.locator('main select').first();
  const qty = p.locator('main input[type=number]').first();
  await select.selectOption(early.slot);
  await expect(btn(p, /Gửi yêu cầu hoàn hàng/)).toBeDisabled();
  await select.selectOption(ready.slot);
  await expect(qty).toBeEnabled();
  await qty.fill('2');
  const req = await (
    await save(p, '/' + ready.slot + '/returns', btn(p, /Gửi yêu cầu hoàn hàng/))
  ).json();
  expect(req).toMatchObject({
    quantity: 2,
    goodsValue: 200000,
    bonusAmount: 6000,
    refundAmount: 206000,
  });
  await visit(p, 'admin', '/admin/returns');
  const r = row(p, ready.name);
  await expect(btn(r, /Duyệt toàn bộ/)).toHaveCount(0);
  await r.getByLabel('Kết quả kiểm hàng').fill('QA kiểm đủ hai sản phẩm');
  await save(p, '/' + req.id + '/inspect', btn(r, /Ghi nhận kiểm hàng/));
  await r.getByLabel(/Phí gửi trả/).fill('6000');
  const approved = await (await save(p, '/' + req.id + '/approve', btn(r, /Duyệt toàn bộ/))).json();
  expect(approved.refundAmount).toBe(200000);
  await transfer(r);
  await save(p, '/' + req.id + '/complete', btn(r, /Xác nhận đã chi hoàn hàng/));
  const final = await fixture((db) =>
    db.returnRequest.findUniqueOrThrow({ where: { id: req.id } }),
  );
  expect(final.status).toBe('REFUNDED');
  expect(await balanced(final.ledgerTransactionId!)).toBe(true);
  expect(
    await fixture((db) =>
      db.inventoryBalance.findUniqueOrThrow({
        where: { lotId_storeId: { lotId: ready.lotId, storeId: ready.storeId } },
      }),
    ),
  ).toMatchObject({ quantity: 8 });
});
for (const branch of ['TOPUP', 'REFUND', 'RETURN_REFUND'] as const)
  test('claim ' + branch, async ({ page: p }) => {
    const id = await orderFixture();
    const buyer = async () => {
      await visit(p, 'buyer', '/app/buyer/orders/' + id);
      await p.getByRole('tab', { name: /Khiếu nại/ }).click();
    };
    await buyer();
    const main = p.locator('main');
    const quality = branch === 'RETURN_REFUND';
    await main
      .locator('select')
      .filter({ has: p.locator('option[value=MISSING]') })
      .selectOption(quality ? 'QUALITY' : 'MISSING');
    if (!quality) await p.getByLabel(/Số lượng bị thiếu/).fill('2');
    await p.getByPlaceholder(/Nêu rõ tình trạng/).fill('QA kiểm tra ' + branch);
    await main.locator('input[type=file]').first().setInputFiles(image());
    const c = await (await save(p, '/' + id + '/claims', btn(p, /Gửi hồ sơ khiếu nại/))).json();
    const review = async () => {
      await visit(p, 'admin', '/admin/claims');
      await btn(row(p, c.claimNo), /Mở màn xử lý/).click();
    };
    await review();
    const d = p.getByRole('dialog');
    await d
      .locator('select')
      .first()
      .selectOption(quality ? 'RETURN' : branch === 'TOPUP' ? 'REPLACE' : 'REFUND');
    await save(p, '/' + c.id + '/proposals', btn(d, /Đề xuất phương án/));
    await buyer();
    await save(
      p,
      '/' + c.id + '/choose-resolution',
      btn(
        p,
        quality ? /Chọn trả hàng/ : branch === 'TOPUP' ? /Chọn nhận gửi bù/ : /Chọn hoàn tiền/,
      ),
    );
    if (quality) {
      await p.getByLabel(/Hãng vận chuyển gửi trả/).fill('QA');
      await p.getByLabel(/Mã vận đơn gửi trả/).fill(tag());
      await main.getByRole('checkbox').first().check();
      await save(p, '/return/ship', btn(p, /Xác nhận gửi trả hàng/));
    }
    await review();
    if (branch === 'TOPUP') {
      for (let i = 0; i < 3; i++)
        await save(p, '/' + c.id + '/topup', btn(d, /Cập nhật bước giao bù/));
      await buyer();
      await save(p, '/topup/confirm', btn(p, /Xác nhận đã nhận đủ hàng gửi bù/));
    } else {
      if (quality) await save(p, '/return/receive', btn(d, /Đã nhận hàng trả/));
      if (quality) {
        const prior = await fixture((db) =>
          db.payoutProof.findFirstOrThrow({
            where: {
              payout: { purposeType: 'claim_refund' },
              fileObjectId: { not: null },
              transactionRef: { not: null },
            },
            select: { fileObjectId: true, transactionRef: true },
          }),
        );
        const token = (await loginApi('admin@cvc.dev')).accessToken;
        const reject = async (body: Record<string, unknown>, status: number, code?: string) => {
          const res = await apiFetch('/api/v1/admin/claims/' + c.id + '/execute-refund', {
            method: 'POST',
            token,
            body,
            idempotencyKey: randomUUID(),
          });
          expect(res.status).toBe(status);
          if (code) expect(res.body.code).toBe(code);
        };
        await reject({ paymentRef: tag() }, 400);
        await reject(
          { method: 'WALLET', paymentRef: tag(), fileObjectId: prior.fileObjectId },
          400,
        );
        await reject(
          { paymentRef: tag(), fileObjectId: prior.fileObjectId },
          409,
          'DUPLICATE_PROOF_IMAGE',
        );
        await reject(
          { paymentRef: prior.transactionRef, fileObjectId: prior.fileObjectId },
          409,
          'DUPLICATE_TRANSACTION_REF',
        );
        expect(await fixture((db) => db.refund.count({ where: { claimId: c.id } }))).toBe(0);
      }
      await transfer(d);
      const refund = await (
        await save(p, '/' + c.id + '/execute-refund', btn(d, /Xác nhận đã hoàn qua/))
      ).json();
      expect(await balanced(refund.ledgerTransactionId)).toBe(true);
      expect(String(refund.refund.amount)).toBe(quality ? '100000' : '20000');
      await buyer();
      await save(p, '/confirm-refund', btn(p, /Xác nhận đã nhận tiền hoàn/));
    }
    await review();
    await save(p, '/' + c.id + '/resolve', btn(d, /Nghiệm thu đóng/));
    expect(
      await fixture((db) => db.claim.findUniqueOrThrow({ where: { id: c.id } })),
    ).toMatchObject({ status: 'CLOSED' });
  });

test('supplier payout approval and supplier receipt', async ({ page: p }) => {
  const id = await orderFixture('60000000');
  const bank = await fixture(async (db) => {
    const { userId, supplier } = await db.supplierAccount.findFirstOrThrow({
      where: { user: { email: 'supplier@cvc.dev' } },
      include: { supplier: true },
    });
    return db.bankAccount.create({
      data: {
        userId,
        holderName: supplier.name,
        bankName: 'QA',
        accountNoEnc: 'fixture',
        accountNoLast4: '8888',
        accountNoHash: randomUUID(),
        verificationStatus: 'VERIFIED',
      },
      select: { id: true },
    });
  });
  const payout = await apiFetch<{ id: string; payoutNo: string; code?: string }>(
    '/api/v1/admin/orders/' + id + '/supplier-payouts',
    {
      method: 'POST',
      token: (await loginApi('admin@cvc.dev')).accessToken,
      idempotencyKey: randomUUID(),
      body: { amount: 50000000, reason: 'QA-' + id, bankAccountId: bank.id },
    },
  );
  expect(payout.status, payout.body.code).toBe(201);
  await pay(p, payout.body.payoutNo, true);
  await visit(p, 'supplier', '/app/supplier/profile');
  await save(
    p,
    '/' + payout.body.id + '/confirm-received',
    btn(row(p, payout.body.payoutNo), /Xác nhận đã nhận tiền/),
  );
  expect(
    await fixture((db) =>
      db.payout.findUniqueOrThrow({ where: { id: payout.body.id }, select: { confirmedAt: true } }),
    ),
  ).toMatchObject({ confirmedAt: expect.any(Date) });
});
