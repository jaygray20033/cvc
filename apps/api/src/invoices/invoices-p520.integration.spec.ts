import { createHash, randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';
import { InvoicesService } from './invoices.service';

const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const MAILPIT_URL = process.env.MAILPIT_URL ?? 'http://mailpit:8025';
const EMAIL_PREFIX = 'p520-inv-';
const SUPPLIER_PREFIX = 'P520 Supplier ';
const ORDER_PREFIX = 'P520-ORD-';
const PAY_PREFIX = 'CVC-PAY-P520-';

interface TestUser {
  id: string;
  email: string;
  accessToken: string;
}

interface MailDetail {
  Subject: string;
  Text: string;
  HTML: string;
}

async function waitForMailTo(
  email: string,
  subjectContains: string,
  tries = 25,
): Promise<MailDetail> {
  for (let attempt = 0; attempt < tries; attempt += 1) {
    const list = (await fetch(`${MAILPIT_URL}/api/v1/messages?limit=150`).then((r) =>
      r.json(),
    )) as {
      messages?: Array<{
        ID: string;
        Subject?: string;
        To?: Array<{ Address?: string }>;
      }>;
    };
    for (const msg of list.messages ?? []) {
      const recipients = (msg.To ?? []).map((t) => (t.Address ?? '').toLowerCase());
      if (
        recipients.includes(email.toLowerCase()) &&
        (msg.Subject ?? '').includes(subjectContains)
      ) {
        return (await fetch(`${MAILPIT_URL}/api/v1/message/${msg.ID}`).then((r) =>
          r.json(),
        )) as MailDetail;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`No email containing "${subjectContains}" arrived for ${email}`);
}

describeDb('Manual e-Invoices (P5.20)', () => {
  jest.setTimeout(120_000);

  let app: INestApplication;
  let prisma: PrismaService;
  let tokens: TokenService;
  let invoicesService: InvoicesService;

  let financeAdmin: TestUser;
  let opsAdmin: TestUser;
  let buyer: TestUser;
  let outsider: TestUser;
  let receivingAccountId: string;
  let orderId: string;
  let payment1Id: string;
  let payment2Id: string;
  const createdInvoiceIds: string[] = [];
  const createdFileIds: string[] = [];

  function makeEmail(tag: string): string {
    return `${EMAIL_PREFIX}${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
  }

  async function createUser(tag: string, roles: string[]): Promise<TestUser> {
    const email = makeEmail(tag);
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: 'x',
        emailVerifiedAt: new Date(),
        status: 'ACTIVE',
        profile: { create: { displayName: `User ${tag}` } },
      },
    });
    await prisma.userRole.createMany({
      data: roles.map((role) => ({ userId: user.id, role })),
    });
    const sessionId = randomUUID();
    await prisma.session.create({
      data: {
        id: sessionId,
        userId: user.id,
        familyId: randomUUID(),
        refreshHash: tokens.hashToken(randomUUID()),
        activeRole: roles[0],
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    });
    return {
      id: user.id,
      email,
      accessToken: tokens.accessToken({
        sub: user.id,
        email,
        sid: sessionId,
        role: roles[0],
      }),
    };
  }

  const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.accessToken}` });
  const api = () => request(app.getHttpServer());

  async function uploadAndScan(
    user: TestUser,
    purpose: string,
    mime: string,
    bytes: Buffer,
  ): Promise<string> {
    const presign = await api()
      .post('/api/v1/files/presign')
      .set(auth(user))
      .send({ purpose, mime, sizeBytes: bytes.length });
    expect(presign.status).toBe(200);
    const fileId = presign.body.fileId as string;
    createdFileIds.push(fileId);

    const put = await fetch(presign.body.uploadUrl as string, {
      method: 'PUT',
      body: bytes,
      headers: { 'Content-Type': mime },
    });
    expect(put.status).toBe(200);

    const confirm = await api().post(`/api/v1/files/${fileId}/confirm`).set(auth(user));
    expect(confirm.status).toBe(200);

    let row = await prisma.fileObject.findUniqueOrThrow({ where: { id: fileId } });
    for (let i = 0; i < 30 && row.scanStatus === 'PENDING'; i += 1) {
      await new Promise((r) => setTimeout(r, 200));
      row = await prisma.fileObject.findUniqueOrThrow({ where: { id: fileId } });
    }
    expect(row.scanStatus).toBe('CLEAN');
    return fileId;
  }

  async function cleanup() {
    if (createdInvoiceIds.length > 0) {
      await prisma.invoice.deleteMany({
        where: {
          OR: [{ id: { in: createdInvoiceIds } }, { parentInvoiceId: { in: createdInvoiceIds } }],
        },
      });
    }
    await prisma.invoiceExemption.deleteMany({
      where: { sourceId: { in: [payment1Id, payment2Id].filter(Boolean) } },
    });
    await prisma.payment.deleteMany({ where: { paymentNo: { startsWith: PAY_PREFIX } } });
    await prisma.order.deleteMany({ where: { orderNo: { startsWith: ORDER_PREFIX } } });
    await prisma.supplier.deleteMany({ where: { name: { startsWith: SUPPLIER_PREFIX } } });
    if (receivingAccountId) {
      await prisma.receivingAccount
        .deleteMany({ where: { id: receivingAccountId } })
        .catch(() => undefined);
    }
    if (createdFileIds.length > 0) {
      await prisma.fileObject
        .deleteMany({ where: { id: { in: createdFileIds } } })
        .catch(() => undefined);
    }
    await prisma.user.deleteMany({ where: { email: { startsWith: EMAIL_PREFIX } } });
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();

    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);
    invoicesService = app.get(InvoicesService);

    financeAdmin = await createUser('fin', ['admin', 'admin_finance']);
    opsAdmin = await createUser('ops', ['admin', 'admin_ops']);
    buyer = await createUser('buyer', ['buyer']);
    outsider = await createUser('out', ['buyer']);

    const acctNo = `998877${Date.now().toString().slice(-6)}`;
    const receiving = await prisma.receivingAccount.create({
      data: {
        bankName: 'Vietcombank',
        bankCode: 'VCB',
        bankBin: '970436',
        holderName: 'CONG TY TNHH CVC',
        accountNoEnc: 'enc-placeholder',
        accountNoLast4: acctNo.slice(-4),
        accountNoHash: createHash('sha256').update(acctNo).digest('hex'),
        purpose: 'FEE',
        isActive: true,
      },
    });
    receivingAccountId = receiving.id;

    const supplier = await prisma.supplier.create({
      data: { name: `${SUPPLIER_PREFIX}${Date.now()}`, status: 'ACTIVE' },
    });
    const order = await prisma.order.create({
      data: {
        orderNo: `${ORDER_PREFIX}${Date.now().toString(36).toUpperCase()}`,
        buyerId: buyer.id,
        supplierId: supplier.id,
        totalAmount: 15_000_000,
        currency: 'VND',
        status: 'DEPOSIT',
      },
    });
    orderId = order.id;

    const pay1 = await prisma.payment.create({
      data: {
        paymentNo: `${PAY_PREFIX}1-${Date.now().toString(36)}`,
        referenceCode: `CVC-FEE-${Date.now().toString().slice(-6)}-1`,
        userId: buyer.id,
        receivingAccountId,
        purposeType: 'order',
        purposeId: orderId,
        amount: 1_100_000,
        currency: 'VND',
        status: 'APPROVED',
        confirmedById: financeAdmin.id,
        confirmedAt: new Date(),
      },
    });
    payment1Id = pay1.id;

    const pay2 = await prisma.payment.create({
      data: {
        paymentNo: `${PAY_PREFIX}2-${Date.now().toString(36)}`,
        referenceCode: `CVC-FEE-${Date.now().toString().slice(-6)}-2`,
        userId: buyer.id,
        receivingAccountId,
        purposeType: 'order',
        purposeId: orderId,
        amount: 250_000,
        currency: 'VND',
        status: 'APPROVED',
        confirmedById: financeAdmin.id,
        confirmedAt: new Date(),
      },
    });
    payment2Id = pay2.id;
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  it('enforces RBAC, records manual invoice with PDF+XML, emails customer, blocks duplicate invoice numbers, and restricts downloads (anti-IDOR)', async () => {
    // Non-finance admin_ops is blocked with 403.
    const forbidden = await api().get('/api/v1/admin/invoices/unbilled').set(auth(opsAdmin));
    expect(forbidden.status).toBe(403);

    // Both collected payments initially appear in the unbilled queue.
    const unbilledBefore = await api()
      .get('/api/v1/admin/invoices/unbilled')
      .set(auth(financeAdmin));
    expect(unbilledBefore.status).toBe(200);
    const unbilledIdsBefore = (unbilledBefore.body.items as Array<{ sourceId: string }>).map(
      (i) => i.sourceId,
    );
    expect(unbilledIdsBefore).toEqual(expect.arrayContaining([payment1Id, payment2Id]));

    // Upload real PDF and real XML files for the invoice.
    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n', 'utf8');
    const xmlBytes = Buffer.from(
      '<?xml version="1.0" encoding="UTF-8"?><HDon><TTChung><SHDon>00008801</SHDon></TTChung></HDon>',
      'utf8',
    );
    const pdfFileId = await uploadAndScan(financeAdmin, 'invoice_doc', 'application/pdf', pdfBytes);
    const xmlFileId = await uploadAndScan(financeAdmin, 'invoice_doc', 'application/xml', xmlBytes);

    const serialNo = `1C26T${Date.now().toString().slice(-2)}`;
    const externalInvoiceNo = `0000${Math.floor(1000 + Math.random() * 8999)}`;

    const created = await api().post('/api/v1/admin/invoices').set(auth(financeAdmin)).send({
      serialNo,
      externalInvoiceNo,
      lookupCode: 'LOOKUP-CVC-8801',
      lookupUrl: 'https://sinvoice.example.vn/tra-cuu/LOOKUP-CVC-8801',
      buyerName: 'Công ty TNHH Thương Mại Khách Mua',
      buyerTaxCode: '0312345678',
      buyerAddress: '123 Nguyễn Huệ, Quận 1, TP.HCM',
      paymentId: payment1Id,
      subtotalAmount: 1_000_000,
      taxRate: 10,
      taxAmount: 100_000,
      amount: 1_100_000,
      currency: 'VND',
      pdfFileObjectId: pdfFileId,
      xmlFileObjectId: xmlFileId,
      note: 'Phí dịch vụ tìm nguồn CVC',
    });
    expect(created.status).toBe(201);
    createdInvoiceIds.push(created.body.id as string);
    expect(created.body.provider).toBe('manual');
    expect(created.body.kind).toBe('ORIGINAL');
    expect(created.body.status).toBe('ISSUED');
    expect(created.body.serialNo).toBe(serialNo.toUpperCase());
    expect(created.body.externalInvoiceNo).toBe(externalInvoiceNo);
    expect(created.body.hasPdf).toBe(true);
    expect(created.body.hasXml).toBe(true);
    expect(created.body.emailedAt).toBeTruthy();

    // Verify email arrived in Mailpit with lookup code & URL.
    const mail = await waitForMailTo(buyer.email, `${serialNo.toUpperCase()}-${externalInvoiceNo}`);
    expect(mail.HTML).toContain('LOOKUP-CVC-8801');
    expect(mail.HTML).toContain('https://sinvoice.example.vn/tra-cuu/LOOKUP-CVC-8801');

    // DoD: duplicate (serialNo, externalInvoiceNo) MUST be rejected with 409.
    const duplicate = await api().post('/api/v1/admin/invoices').set(auth(financeAdmin)).send({
      serialNo,
      externalInvoiceNo,
      buyerName: 'Công ty Khác',
      paymentId: payment2Id,
      amount: 250_000,
      currency: 'VND',
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.code).toBe('DUPLICATE_INVOICE_NUMBER');

    // Customer sees invoice in /me/invoices and downloads both PDF & XML; outsider gets 404.
    const mine = await api().get('/api/v1/me/invoices').set(auth(buyer));
    expect(mine.status).toBe(200);
    expect((mine.body.items as Array<{ id: string }>).some((i) => i.id === created.body.id)).toBe(
      true,
    );

    const pdfDl = await api()
      .get(`/api/v1/invoices/${created.body.id}/files/pdf/download`)
      .set(auth(buyer));
    expect(pdfDl.status).toBe(200);
    expect(pdfDl.body.url).toContain('X-Amz-');

    const xmlDl = await api()
      .get(`/api/v1/invoices/${created.body.id}/files/xml/download`)
      .set(auth(buyer));
    expect(xmlDl.status).toBe(200);
    expect(xmlDl.body.url).toContain('X-Amz-');

    const outsiderGet = await api().get(`/api/v1/invoices/${created.body.id}`).set(auth(outsider));
    expect(outsiderGet.status).toBe(404);
    const outsiderDl = await api()
      .get(`/api/v1/invoices/${created.body.id}/files/pdf/download`)
      .set(auth(outsider));
    expect(outsiderDl.status).toBe(404);
  });

  it('records replacement/cancellation as new records preserving history, marks exemptions with reason, reminds accountants, and exports XLSX/CSV', async () => {
    const parentId = createdInvoiceIds[0];
    const parentBefore = await prisma.invoice.findUniqueOrThrow({ where: { id: parentId } });

    // DB trigger blocks mutating core fields of an already-issued invoice directly.
    await expect(
      prisma.invoice.update({
        where: { id: parentId },
        data: { amount: 9_999_999 },
      }),
    ).rejects.toThrow(/INVOICE_CORE_IMMUTABLE/);

    // Replace original invoice with a new invoice record + mandatory reason.
    const replacementNo = `0000${Math.floor(1000 + Math.random() * 8999)}`;
    const replaced = await api()
      .post(`/api/v1/admin/invoices/${parentId}/adjust`)
      .set(auth(financeAdmin))
      .send({
        kind: 'REPLACEMENT',
        reason: 'Điều chỉnh mã số thuế đơn vị mua theo biên bản hai bên',
        serialNo: parentBefore.serialNo,
        externalInvoiceNo: replacementNo,
        buyerTaxCode: '0312345678-001',
        amount: 1_100_000,
      });
    expect(replaced.status).toBe(201);
    createdInvoiceIds.push(replaced.body.id as string);
    expect(replaced.body.kind).toBe('REPLACEMENT');
    expect(replaced.body.status).toBe('ISSUED');
    expect(replaced.body.parentInvoiceId).toBe(parentId);
    expect(replaced.body.reason).toContain('Điều chỉnh mã số thuế');

    // Original row keeps its original numbers & amount, with status REPLACED.
    const parentAfter = await prisma.invoice.findUniqueOrThrow({ where: { id: parentId } });
    expect(parentAfter.status).toBe('REPLACED');
    expect(parentAfter.externalInvoiceNo).toBe(parentBefore.externalInvoiceNo);
    expect(parentAfter.amount.toFixed(2)).toBe(parentBefore.amount.toFixed(2));

    // Cron reminder fires while payment2 is still unbilled.
    const reminder = await invoicesService.remindUnbilled();
    expect(reminder.unbilledCount).toBeGreaterThanOrEqual(1);
    expect(reminder.notifiedAdmins).toBeGreaterThanOrEqual(1);

    // Mark payment2 as "không xuất hóa đơn" with mandatory reason.
    const exempted = await api()
      .post('/api/v1/admin/invoices/exemptions')
      .set(auth(financeAdmin))
      .send({
        sourceType: 'payment',
        sourceId: payment2Id,
        reason: 'Khoản cọc thu hộ hoàn trả, không thuộc doanh thu phí dịch vụ CVC (D1)',
      });
    expect(exempted.status).toBe(200);

    // DoD: now neither payment1 nor payment2 remains in the unbilled list!
    const unbilledAfter = await api()
      .get('/api/v1/admin/invoices/unbilled')
      .set(auth(financeAdmin));
    expect(unbilledAfter.status).toBe(200);
    const unbilledIdsAfter = (unbilledAfter.body.items as Array<{ sourceId: string }>).map(
      (i) => i.sourceId,
    );
    expect(unbilledIdsAfter).not.toContain(payment1Id);
    expect(unbilledIdsAfter).not.toContain(payment2Id);

    // Accountant export: XLSX (valid PK\x03\x04 ZIP workbook) and UTF-8 BOM CSV.
    const xlsxRes = await api()
      .get('/api/v1/admin/invoices/export?format=xlsx')
      .set(auth(financeAdmin))
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(xlsxRes.status).toBe(200);
    expect(xlsxRes.headers['content-type']).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    const xlsxBody = xlsxRes.body as Buffer;
    expect(xlsxBody.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true);

    const csvRes = await api()
      .get('/api/v1/admin/invoices/export?format=csv')
      .set(auth(financeAdmin));
    expect(csvRes.status).toBe(200);
    expect(csvRes.text).toContain(replacementNo);
    expect(csvRes.text).toContain(payment2Id);
  });
});
