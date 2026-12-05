import { randomBytes, randomUUID } from 'node:crypto';

import { orderStageIndex } from '@cvc/shared';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { ConservationService } from '../common/ledger/conservation.service';
import {
  EMAIL_PROVIDER,
  type EmailProvider,
  type RawEmailMessage,
} from '../common/mail/email-provider';
import { MailService } from '../common/mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { VcontractClient } from './vcontract-client';
import { VcontractContractProvider } from './vcontract-contract.provider';

// T9 — End-to-End 3rd-Party Fault Injection & Recovery Integration Suite:
// 1. Mid-flight vContract failure (`uploadFile` 200 -> `inputContract` 503/timeout) leaves Contract & Order
//    uncorrupted, and completing via `manual` signed PDF upload + admin party confirmation advances Order
//    cleanly (`CONTRACT -> DEPOSIT`) with 0 lost/duplicate money.
// 2. Late/duplicate vContract webhooks arriving AFTER a contract is already `CANCELLED`, `EXPIRED`, or
//    `SIGNED` (manual) are safely ignored/logged without double-advancing or throwing 500.
// 3. SMTP timeout / 5xx during critical money/order actions never rolls back DB transactions, keeps `in_app`
//    notifications intact, marks `EmailDeliveryLog = FAILED`, and supports manual admin retry (`POST /admin/emails/:id/retry`).

const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

jest.setTimeout(120_000);

const RUN = Date.now().toString(36).toUpperCase();
const EMAIL_PREFIX = `t9fault-${RUN.toLowerCase()}-`;
const ORDER_PREFIX = `CVC-T9F-${RUN}-`;
const FILE_PREFIX = `t9fault/${RUN}/`;
const SUP_PREFIX = `T9F Supplier ${RUN} `;
const CALLBACK_TOKEN = 't9-test-vcontract-callback-token';

interface TestUser {
  id: string;
  email: string;
  accessToken: string;
  actor: AccessPayload;
}

class ControllableEmailProvider implements EmailProvider {
  readonly name = 'fault-injectable-smtp';
  shouldFail = false;
  failureMessage = 'SMTP 554 5.7.1 Upstream relay timeout (ETIMEDOUT)';
  sentMessages: RawEmailMessage[] = [];

  async send(msg: RawEmailMessage): Promise<{ messageId?: string }> {
    if (this.shouldFail) {
      throw new Error(this.failureMessage);
    }
    const messageId = `<t9-${randomUUID()}@cvc.test>`;
    this.sentMessages.push(msg);
    return { messageId };
  }
}

describeDb('T9 — 3rd-Party Fault Injection & Recovery Integration Suite', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tokens: TokenService;
  let mailService: MailService;
  let conservation: ConservationService;
  let config: ConfigService;
  let emailProvider: ControllableEmailProvider;

  let buyer: TestUser;
  let supplierUser: TestUser;
  let adminOps: TestUser;
  let adminSuper: TestUser;
  let adminFinance: TestUser;
  let supplierId: string;
  let _receivingAccountId: string;
  let activeCallbackToken: string;

  const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.accessToken}` });
  const api = () => request(app.getHttpServer());

  async function createUser(roles: string[], displayName: string): Promise<TestUser> {
    const email = `${EMAIL_PREFIX}${Date.now()}-${Math.floor(Math.random() * 1e9)}@example.com`;
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: 'x',
        emailVerifiedAt: new Date(),
        status: 'ACTIVE',
        profile: {
          create: {
            displayName,
            orgType: 'COMPANY',
            taxId: `${Math.floor(1_000_000_000 + Math.random() * 8_999_999_999)}`,
            representativeName: displayName,
            address: '100 Nguyễn Huệ, Q.1, TP.HCM',
          },
        },
        wallet: {
          create: {
            currency: 'VND',
            balance: 0,
            heldBalance: 0,
          },
        },
      },
    });
    await prisma.userRole.createMany({
      data: roles.map((role) => ({ userId: user.id, role })),
    });
    await prisma.kycSubmission.create({
      data: { userId: user.id, status: 'APPROVED' },
    });
    const sessionId = randomUUID();
    await prisma.session.create({
      data: {
        id: sessionId,
        userId: user.id,
        familyId: randomUUID(),
        refreshHash: tokens.hashToken(randomUUID()),
        activeRole: roles[0],
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    const actor: AccessPayload = {
      sub: user.id,
      email,
      sid: sessionId,
      role: roles[0],
    };
    return {
      id: user.id,
      email,
      accessToken: tokens.accessToken(actor),
      actor,
    };
  }

  async function makeReadyFile(
    ownerId: string,
    mime = 'application/pdf',
    purpose = 'general',
  ): Promise<string> {
    const file = await prisma.fileObject.create({
      data: {
        ownerType: 'user',
        ownerId,
        bucket: 'cvc-private',
        s3Key: `${FILE_PREFIX}${randomUUID()}`,
        purpose,
        declaredMime: mime,
        detectedMime: mime,
        sizeBytes: 512,
        width: mime.startsWith('image/') ? 800 : null,
        height: mime.startsWith('image/') ? 600 : null,
        status: 'READY',
        scanStatus: 'CLEAN',
        sha256: randomBytes(32).toString('hex'),
      },
    });
    return file.id;
  }

  async function withUnlock<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET @cvc_ledger_unlocked = 1`;
      const out = await fn(tx);
      await tx.$executeRaw`SET @cvc_ledger_unlocked = NULL`;
      return out;
    });
  }

  async function cleanup(): Promise<void> {
    const users = await prisma.user.findMany({
      where: { email: { startsWith: EMAIL_PREFIX } },
      select: { id: true, email: true },
    });
    const userIds = users.map((u) => u.id);
    const userEmails = users.map((u) => u.email);

    const orders = await prisma.order.findMany({
      where: { orderNo: { startsWith: ORDER_PREFIX } },
      select: { id: true },
    });
    const orderIds = orders.map((o) => o.id);

    const payments = await prisma.payment.findMany({
      where: { OR: [{ userId: { in: userIds } }, { purposeId: { in: orderIds } }] },
      select: { id: true },
    });
    const paymentIds = payments.map((p) => p.id);

    const ledgerTxs = await prisma.ledgerTransaction.findMany({
      where: { refType: 'payment', refId: { in: paymentIds } },
      select: { id: true },
    });
    const txIds = ledgerTxs.map((t) => t.id);

    await withUnlock(async (tx) => {
      if (txIds.length > 0) {
        await tx.ledgerEntry.deleteMany({ where: { transactionId: { in: txIds } } });
        await tx.ledgerTransaction.deleteMany({ where: { id: { in: txIds } } });
      }
      if (paymentIds.length > 0) {
        await tx.paymentProofRef.deleteMany({ where: { paymentId: { in: paymentIds } } });
        await tx.paymentProofFile.deleteMany({ where: { paymentId: { in: paymentIds } } });
        await tx.paymentProof.deleteMany({ where: { paymentId: { in: paymentIds } } });
      }
    });

    await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
    await prisma.providerEvent.deleteMany({
      where: { contractCode: { startsWith: `CVC-T9-${RUN}` } },
    });

    const contracts = await prisma.contract.findMany({
      where: { ownerType: 'sourcing_order', ownerId: { in: orderIds } },
      select: { id: true },
    });
    const contractIds = contracts.map((c) => c.id);
    if (contractIds.length > 0) {
      await prisma.contractSignature.deleteMany({ where: { contractId: { in: contractIds } } });
      await prisma.contractParty.deleteMany({ where: { contractId: { in: contractIds } } });
      await prisma.contractVersion.deleteMany({ where: { contractId: { in: contractIds } } });
      await prisma.contract.deleteMany({ where: { id: { in: contractIds } } });
    }
    await prisma.contractTemplate.deleteMany({
      where: { title: { startsWith: `T9Tpl ${RUN}` } },
    });

    await prisma.lockedTerms.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.orderCustomerInfo.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.orderStageLog.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.orderEvent.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });

    const sups = await prisma.supplier.findMany({
      where: { name: { startsWith: SUP_PREFIX } },
      select: { id: true },
    });
    const supIds = sups.map((s) => s.id);
    await prisma.supplierAccount.deleteMany({ where: { supplierId: { in: supIds } } });
    await prisma.supplier.deleteMany({ where: { id: { in: supIds } } });

    await prisma.receivingAccount.deleteMany({
      where: { accountNoHash: { startsWith: `t9f-recv-${RUN}` } },
    });
    await prisma.emailDeliveryLog.deleteMany({
      where: { OR: [{ userId: { in: userIds } }, { toEmail: { in: userEmails } }] },
    });
    await prisma.wallet.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.kycSubmission.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.profile.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.fileObject.deleteMany({ where: { s3Key: { startsWith: FILE_PREFIX } } });
    await prisma.ledgerAccount.deleteMany({
      where: {
        code: { in: userIds.map((uid) => `CUS-${uid}`) },
        entries: { none: {} },
      },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }

  beforeAll(async () => {
    emailProvider = new ControllableEmailProvider();

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(EMAIL_PROVIDER)
      .useValue(emailProvider)
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();

    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);
    mailService = app.get(MailService);
    // Keep queued jobs in-process so cvc-dev-worker-1 cannot steal jobs from our fault-injected provider
    jest
      .spyOn((mailService as unknown as { queue: { add: () => Promise<unknown> } }).queue, 'add')
      .mockResolvedValue({ id: `t9-inproc-${RUN}` });
    conservation = app.get(ConservationService);
    config = app.get(ConfigService);

    // Ensure callback token is configured so real HTTP webhook calls authenticate cleanly
    const existingToken = config.get<string>('contract.vcontract.callbackToken', '');
    if (existingToken) {
      activeCallbackToken = existingToken;
    } else {
      activeCallbackToken = CALLBACK_TOKEN;
      const origGet = config.get.bind(config);
      jest.spyOn(config, 'get').mockImplementation(((key: string, fallback?: unknown) => {
        if (key === 'contract.vcontract.callbackToken') return CALLBACK_TOKEN;
        return origGet(key, fallback);
      }) as typeof config.get);
    }

    buyer = await createUser(['buyer'], 'CONG TY TNHH MINH KHOI T9');
    supplierUser = await createUser(['supplier'], 'XUONG SAN XUAT T9');
    adminOps = await createUser(['admin', 'admin_ops'], 'ADMIN OPS T9');
    adminSuper = await createUser(['admin', 'admin_super'], 'ADMIN SUPER T9');
    adminFinance = await createUser(['admin', 'admin_finance'], 'ADMIN FINANCE T9');

    const sup = await prisma.supplier.create({
      data: {
        name: `${SUP_PREFIX}VN`,
        contactName: 'Đại diện NCC T9',
        contactPhone: '0909111222',
        address: 'KCN Tân Bình, TP.HCM',
        country: 'VN',
        status: 'ACTIVE',
      },
    });
    supplierId = sup.id;
    await prisma.supplierAccount.create({
      data: { userId: supplierUser.id, supplierId, isPrimary: true, status: 'ACTIVE' },
    });

    const recv = await prisma.receivingAccount.create({
      data: {
        bankName: 'Vietcombank',
        bankCode: 'VCB',
        bankBin: '970436',
        holderName: 'CONG TY TNHH CVC',
        accountNoEnc: 'enc',
        accountNoLast4: '7799',
        accountNoHash: `t9f-recv-${RUN}-${randomUUID()}`,
        isDefault: true,
        isActive: true,
      },
    });
    _receivingAccountId = recv.id;
  });

  afterAll(async () => {
    await cleanup();
    await conservation.run({ source: `t9-cleanup-${RUN}` });
    await app.close();
  });

  // =========================================================================
  // 1. Mid-flight vContract failure (uploadFile 200 -> inputContract 503) + manual fallback
  // =========================================================================
  it('leaves Contract & Order uncorrupted when vContract fails mid-flight (uploadFile 200 -> inputContract 503), then completes via manual signed PDF + admin confirmation to advance Order CONTRACT -> DEPOSIT', async () => {
    const order = await prisma.order.create({
      data: {
        orderNo: `${ORDER_PREFIX}MID`,
        buyerId: buyer.id,
        supplierId,
        status: 'CONTRACT',
        stageIndex: orderStageIndex('CONTRACT'),
        totalAmount: 12_000_000, // below dualConfirmThreshold (50_000_000) -> 1-layer confirm per party
        depositAmount: 3_600_000,
        currency: 'VND',
      },
    });
    await prisma.lockedTerms.create({
      data: {
        orderId: order.id,
        terms: { productName: 'Bình giữ nhiệt T9', quantity: 200, unitPrice: 60_000 },
        currency: 'VND',
        lockedById: adminOps.id,
      },
    });
    await prisma.orderCustomerInfo.create({
      data: {
        orderId: order.id,
        orgType: 'COMPANY',
        legalName: 'Công ty TNHH Minh Khôi T9',
        taxId: '0319876543',
        representativeName: 'Nguyễn Minh Khôi',
        address: '100 Nguyễn Huệ, Q.1, TP.HCM',
      },
    });

    const tpl = await prisma.contractTemplate.create({
      data: {
        type: 'SOURCING',
        version: Math.floor(Math.random() * 800_000) + 100_000,
        title: `T9Tpl ${RUN} Sourcing`,
        content: 'HĐ {{contractNo}} | SP: {{productName}} | Tổng: {{totalAmount}}',
      },
    });

    const createdRes = await api()
      .post('/api/v1/admin/contracts/from-owner')
      .set(auth(adminOps))
      .send({
        ownerType: 'sourcing_order',
        ownerId: order.id,
        templateId: tpl.id,
        autoRender: true,
      })
      .expect(201);
    const contractId = createdRes.body.id as string;
    expect(createdRes.body.status).toBe('DRAFT');

    // Simulate mid-flight vContract outage: login 200 -> uploadFile 200 -> inputContract 503!
    const originalFetch = global.fetch;
    const fetchSpy = jest.fn();
    global.fetch = fetchSpy;
    try {
      const env = (body: Record<string, unknown>) =>
        Buffer.from(JSON.stringify(body), 'utf8').toString('base64');
      fetchSpy
        .mockResolvedValueOnce(
          new Response(env({ code: '200', success: true, data: { token: 'vct-tok' } }), {
            status: 200,
          }),
        )
        .mockResolvedValueOnce(
          new Response(
            env({ code: '200', success: true, data: { path: '/vcontract/uploaded/mid.pdf' } }),
            { status: 200 },
          ),
        )
        .mockResolvedValueOnce(new Response('Service Unavailable', { status: 503 }));

      const vcClient = new VcontractClient({
        get: (k: string, fb?: unknown) =>
          ({
            'contract.vcontract.baseUrl': 'https://vcontract-mid.test',
            'contract.vcontract.username': 'u',
            'contract.vcontract.password': 'p',
            'contract.vcontract.cpCode': 'CP',
            'contract.vcontract.timeoutMs': 1000,
            'contract.vcontract.retryAttempts': 0,
            'contract.vcontract.circuitFailures': 5,
            'contract.vcontract.circuitResetMs': 60_000,
          })[k] ?? fb,
      } as unknown as ConfigService);
      const vcProvider = new VcontractContractProvider(vcClient);

      await expect(
        vcProvider.submit({
          contractId,
          contractCode: `CVC-T9-${RUN}-MID`,
          requestCode: `REQ-T9-${RUN}-MID`,
          contractType: 'SOURCING',
          contractTypeCode: 'SRC01',
          contractName: 'HĐ Mua hộ T9',
          pdf: Buffer.from('%PDF-1.4 midflight'),
          pdfFileName: 'mid.pdf',
          creatorInfo: { fullName: 'CVC' },
          customers: [],
          partners: [],
          autoStart: true,
          isConfirmMOIT: true,
        }),
      ).rejects.toMatchObject({ code: 'HTTP_503', retryable: false });
      expect(fetchSpy).toHaveBeenCalledTimes(3); // login + uploadFile + inputContract (no retry!)
    } finally {
      global.fetch = originalFetch;
    }

    // Verify Contract & Order stayed completely uncorrupted in DRAFT / CONTRACT
    const afterOutageContract = await prisma.contract.findUniqueOrThrow({
      where: { id: contractId },
    });
    expect(afterOutageContract.status).toBe('DRAFT');
    expect(afterOutageContract.sentAt).toBeNull();

    // Order CANNOT advance to DEPOSIT before contract is SIGNED (buyer/sales actor -> 409 guard)
    await api()
      .post(`/api/v1/orders/${order.id}/transition`)
      .set(auth(buyer))
      .send({ to: 'DEPOSIT' })
      .expect(409);

    // Fallback to `manual` driver: send -> attach signed PDF -> confirm each party in signOrder
    const pdfBase64 = Buffer.from('%PDF-1.4\n%Fallback Manual PDF\n%%EOF', 'utf8').toString(
      'base64',
    );
    const sentManual = await api()
      .post(`/api/v1/admin/contracts/${contractId}/send`)
      .set(auth(adminOps))
      .send({ pdfBase64, autoStart: true })
      .expect(200);
    expect(sentManual.body.status).toBe('PENDING_SIGNATURE');
    expect(sentManual.body.provider).toBe('manual');

    const signedPdfId = await makeReadyFile(adminOps.id, 'application/pdf');
    await api()
      .post(`/api/v1/admin/contracts/${contractId}/signed-file`)
      .set(auth(adminOps))
      .send({ fileId: signedPdfId, note: 'Bản ký tay fallback T9' })
      .expect(200);

    const parties = [...(sentManual.body.parties as Array<{ id: string; signOrder: number }>)].sort(
      (a, b) => a.signOrder - b.signOrder,
    );
    let finalContractStatus = '';
    for (const party of parties) {
      const confirmRes = await api()
        .post(`/api/v1/admin/contracts/${contractId}/parties/${party.id}/confirm`)
        .set(auth(adminOps))
        .send({ note: 'Xác nhận ký thủ công khi vContract bảo trì' })
        .expect(200);
      finalContractStatus = confirmRes.body.status as string;
    }
    expect(finalContractStatus).toBe('SIGNED');

    // Now Order transitions cleanly CONTRACT -> DEPOSIT with 0 lost/duplicate money
    const transRes = await api()
      .post(`/api/v1/orders/${order.id}/transition`)
      .set(auth(buyer))
      .send({ to: 'DEPOSIT', note: 'Hợp đồng manual đã ký đủ các bên' })
      .expect(200);
    expect(transRes.body.status).toBe('DEPOSIT');

    const check = await conservation.run({ source: `t9-manual-fallback-${RUN}` });
    expect(check.status).toBe('OK');
    expect(check.ledger.balanced).toBe(true);
  });

  // =========================================================================
  // 2. Late / Duplicate vContract Webhooks on Terminal Contracts
  // =========================================================================
  it('safely ignores/logs late or duplicate vContract webhooks arriving AFTER a contract is CANCELLED, EXPIRED, or SIGNED (manual) without reopening or throwing 500', async () => {
    const tpl = await prisma.contractTemplate.create({
      data: {
        type: 'SOURCING',
        version: Math.floor(Math.random() * 800_000) + 100_000,
        title: `T9Tpl ${RUN} Webhook`,
        content: 'HĐ Webhook T9',
      },
    });

    const createTerminalContract = async (
      tag: string,
      status: 'CANCELLED' | 'EXPIRED' | 'SIGNED',
      provider: 'vcontract' | 'manual',
    ) => {
      const ord = await prisma.order.create({
        data: {
          orderNo: `${ORDER_PREFIX}WH-${tag}`,
          buyerId: buyer.id,
          supplierId,
          status: status === 'SIGNED' ? 'DEPOSIT' : 'SAMPLING',
          stageIndex: orderStageIndex(status === 'SIGNED' ? 'DEPOSIT' : 'SAMPLING'),
          totalAmount: 10_000_000,
          currency: 'VND',
        },
      });
      const contractCode = `CVC-T9-${RUN}-${tag}`;
      const requestCode = `REQ-T9-${RUN}-${tag}`;
      const fixedSignedAt = status === 'SIGNED' ? new Date('2026-04-01T00:00:00Z') : null;
      const contract = await prisma.contract.create({
        data: {
          ownerType: 'sourcing_order',
          ownerId: ord.id,
          templateId: tpl.id,
          templateVersion: 1,
          provider,
          providerContractCode: contractCode,
          providerRequestCode: requestCode,
          providerRef: contractCode,
          status,
          signedAt: fixedSignedAt,
          expiredAt: status === 'EXPIRED' ? new Date('2026-04-01T00:00:00Z') : null,
          valueAmount: 10_000_000,
          currency: 'VND',
        },
      });
      return { ord, contract, contractCode, requestCode, fixedSignedAt };
    };

    const cancelledCase = await createTerminalContract('CANC', 'CANCELLED', 'vcontract');
    const expiredCase = await createTerminalContract('EXP', 'EXPIRED', 'vcontract');
    const signedManualCase = await createTerminalContract('MAN', 'SIGNED', 'manual');

    // 2a. Late FINISHED webhook on CANCELLED contract + exact duplicate replay
    const payloadCancelled = {
      requestCode: cancelledCase.requestCode,
      contractCode: cancelledCase.contractCode,
      notiType: 'PROCESS_NOTI',
      notiStatus: 'MOIT_DONE',
      contractStatus: 'FINISHED',
      timestamp: Date.now(),
    };
    await api()
      .post('/api/v1/webhooks/vcontract/contract-result')
      .set('Authorization', `Bearer ${activeCallbackToken}`)
      .send(payloadCancelled)
      .expect(200);
    // Exact duplicate delivery must also return 200 without 500
    await api()
      .post('/api/v1/webhooks/vcontract/contract-result')
      .set('Authorization', `Bearer ${activeCallbackToken}`)
      .send(payloadCancelled)
      .expect(200);

    const freshCancelled = await prisma.contract.findUniqueOrThrow({
      where: { id: cancelledCase.contract.id },
    });
    expect(freshCancelled.status).toBe('CANCELLED');

    // 2b. Late FINISHED webhook on EXPIRED contract
    await api()
      .post('/api/v1/webhooks/vcontract/contract-result')
      .set('Authorization', `Bearer ${activeCallbackToken}`)
      .send({
        requestCode: expiredCase.requestCode,
        contractCode: expiredCase.contractCode,
        notiType: 'PROCESS_NOTI',
        notiStatus: 'MOIT_DONE',
        contractStatus: 'FINISHED',
        timestamp: Date.now(),
      })
      .expect(200);
    const freshExpired = await prisma.contract.findUniqueOrThrow({
      where: { id: expiredCase.contract.id },
    });
    expect(freshExpired.status).toBe('EXPIRED');

    // 2c. Late webhook arriving for a contract already completed via `manual`
    await api()
      .post('/api/v1/webhooks/vcontract/contract-result')
      .set('Authorization', `Bearer ${activeCallbackToken}`)
      .send({
        requestCode: signedManualCase.requestCode,
        contractCode: signedManualCase.contractCode,
        notiType: 'PROCESS_NOTI',
        notiStatus: 'REJECTED',
        contractStatus: 'REJECTED',
        timestamp: Date.now(),
      })
      .expect(200);
    const freshManualSigned = await prisma.contract.findUniqueOrThrow({
      where: { id: signedManualCase.contract.id },
    });
    expect(freshManualSigned.status).toBe('SIGNED');
    expect(freshManualSigned.signedAt?.toISOString()).toBe(
      signedManualCase.fixedSignedAt?.toISOString(),
    );

    const ignoredEvent = await prisma.providerEvent.findFirstOrThrow({
      where: { contractCode: signedManualCase.contractCode },
    });
    expect(ignoredEvent.processStatus).toBe('IGNORED');
  });

  // =========================================================================
  // 3. SMTP Timeout / 5xx During Critical Money Action + Admin Retry
  // =========================================================================
  it('never rolls back DB money transactions when SMTP fails (timeout/5xx), preserves in_app notification, records EmailDeliveryLog = FAILED, and succeeds on manual admin retry', async () => {
    emailProvider.shouldFail = true;

    const depositAmount = 2_000_000;
    const order = await prisma.order.create({
      data: {
        orderNo: `${ORDER_PREFIX}SMTP`,
        buyerId: buyer.id,
        supplierId,
        status: 'DEPOSIT',
        stageIndex: orderStageIndex('DEPOSIT'),
        totalAmount: 6_000_000,
        depositAmount: depositAmount,
        currency: 'VND',
      },
    });

    const payCreate = await api()
      .post(`/api/v1/orders/${order.id}/payments`)
      .set(auth(buyer))
      .send({ kind: 'DEPOSIT' })
      .expect(201);
    const paymentId = payCreate.body.id as string;

    const proofFileId = await makeReadyFile(buyer.id, 'image/png', 'payment_proof');
    await api()
      .post(`/api/v1/payments/${paymentId}/proofs`)
      .set(auth(buyer))
      .send({
        fileObjectId: proofFileId,
        amount: depositAmount,
        transferredAt: new Date().toISOString(),
        senderBank: 'ACB',
        senderName: 'CONG TY TNHH MINH KHOI T9',
        transactionRef: `T9SMTP-${RUN}`,
      })
      .expect(200);

    // Critical money action: approve deposit while SMTP provider is down!
    const approveRes = await api()
      .post(`/api/v1/admin/payments/${paymentId}/approve`)
      .set(auth(adminFinance))
      .send({
        receivedAmount: depositAmount,
        checklist: {
          correctReceivingAccount: true,
          correctAmount: true,
          correctReference: true,
          validTransferTime: true,
          uniqueProofImage: true,
          settledInBankStatement: true,
        },
      })
      .expect(200);
    expect(approveRes.body.payment.status).toBe('APPROVED');

    // 1. DB transaction & ledger MUST be committed and balanced
    const ledgerTxs = await prisma.ledgerTransaction.findMany({
      where: { refType: 'payment', refId: paymentId },
    });
    expect(ledgerTxs).toHaveLength(1);

    // 2. In-app notification MUST exist intact for buyer
    const inApp = await prisma.notification.findFirst({
      where: { userId: buyer.id, event: 'payment.approved' },
    });
    expect(inApp).not.toBeNull();

    // 3. Drain background BullMQ job so external worker container cannot race our fault-injected provider,
    //    then execute final retry attempt against failing SMTP -> EmailDeliveryLog = FAILED
    const mailQueue = (
      mailService as unknown as {
        queue: { getJob: (id: string) => Promise<{ remove: () => Promise<void> } | null> };
      }
    ).queue;
    const emailLog = await prisma.emailDeliveryLog.findFirstOrThrow({
      where: { userId: buyer.id, event: 'payment.approved' },
      orderBy: { createdAt: 'desc' },
    });
    if (emailLog.jobId) {
      const pendingJob = await mailQueue.getJob(emailLog.jobId).catch(() => null);
      await pendingJob?.remove().catch(() => undefined);
    }
    await expect(
      mailService.processQueuedJob(
        {
          logId: emailLog.id,
          to: emailLog.toEmail,
          subject: emailLog.subject,
          html: emailLog.bodyHtml ?? '<p>Approved</p>',
          text: emailLog.bodyText ?? 'Approved',
          category: emailLog.category,
          mandatory: emailLog.mandatory,
          sensitive: emailLog.sensitive,
          event: emailLog.event,
        },
        2, // attemptsMade = 2 -> attempt 3/3 (final attempt)
        3,
      ),
    ).rejects.toThrow('ETIMEDOUT');

    const failedLog = await prisma.emailDeliveryLog.findUniqueOrThrow({
      where: { id: emailLog.id },
    });
    expect(failedLog.status).toBe('FAILED');
    expect(failedLog.lastError).toContain('ETIMEDOUT');

    // Admin sees it in GET /api/v1/admin/emails/failed with canRetry: true
    const failedList = await api()
      .get(`/api/v1/admin/emails/failed?to=${encodeURIComponent(buyer.email)}`)
      .set(auth(adminSuper))
      .expect(200);
    expect(
      failedList.body.items.some(
        (item: { id: string; canRetry: boolean }) => item.id === emailLog.id && item.canRetry,
      ),
    ).toBe(true);

    // 4. Recover SMTP and trigger manual admin retry (`POST /api/v1/admin/emails/:id/retry`)
    emailProvider.shouldFail = false;
    const retryRes = await api()
      .post(`/api/v1/admin/emails/${emailLog.id}/retry`)
      .set(auth(adminSuper))
      .expect(200);
    expect(retryRes.body.status).toBe('QUEUED');

    const freshLog = await prisma.emailDeliveryLog.findUniqueOrThrow({
      where: { id: emailLog.id },
    });
    if (freshLog.jobId) {
      const retryJob = await mailQueue.getJob(freshLog.jobId).catch(() => null);
      await retryJob?.remove().catch(() => undefined);
    }
    if (freshLog.status !== 'SENT') {
      const delivered = await mailService.processQueuedJob(
        {
          logId: freshLog.id,
          to: freshLog.toEmail,
          subject: freshLog.subject,
          html: freshLog.bodyHtml ?? '<p>Approved</p>',
          text: freshLog.bodyText ?? 'Approved',
          category: freshLog.category,
          mandatory: freshLog.mandatory,
          sensitive: freshLog.sensitive,
          event: freshLog.event,
        },
        0,
        3,
      );
      expect(delivered.sent).toBe(true);
    }

    const sentLog = await prisma.emailDeliveryLog.findUniqueOrThrow({
      where: { id: emailLog.id },
    });
    expect(sentLog.status).toBe('SENT');
    expect(sentLog.lastError).toBeNull();

    // Still strictly 1 ledger transaction & balanced conservation
    expect(
      await prisma.ledgerTransaction.count({ where: { refType: 'payment', refId: paymentId } }),
    ).toBe(1);
    const check = await conservation.run({ source: `t9-smtp-recovery-${RUN}` });
    expect(check.status).toBe('OK');
  });
});
