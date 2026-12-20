import { randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { encryptAesGcm } from '../common/utils/encryption';
import { PrismaService } from '../prisma/prisma.service';

// Integration tests for P4.9 (supplier quoting) and P4.10 (buyer compares and
// selects a quote → order + deal room). RUN_DB_TESTS=1 required.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const EMAIL_PREFIX = 'p4e-test-';
const SUPPLIER_PREFIX = 'P4E Supplier ';
const CATEGORY_PREFIX = 'p4e-cat-';
const SKU_PREFIX = 'P4E-';

let app: INestApplication;
let prisma: PrismaService;
let tokens: TokenService;

interface TestUser {
  id: string;
  email: string;
  accessToken: string;
}

interface SupplierFixture {
  id: string;
  user: TestUser;
}

let buyer: TestUser;
let sales: TestUser;
let admin: TestUser;
let supA: SupplierFixture;
let supB: SupplierFixture;
let supC: SupplierFixture;
let categoryId: string;

function makeEmail(): string {
  return `${EMAIL_PREFIX}${Date.now()}-${Math.floor(Math.random() * 1e9)}@example.com`;
}

async function createUser(roles: string[]): Promise<TestUser> {
  const email = makeEmail();
  const user = await prisma.user.create({
    data: { email, passwordHash: 'x', emailVerifiedAt: new Date(), status: 'ACTIVE' },
  });
  await prisma.userRole.createMany({ data: roles.map((role) => ({ userId: user.id, role })) });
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
  return {
    id: user.id,
    email,
    accessToken: tokens.accessToken({ sub: user.id, email, sid: sessionId, role: roles[0] }),
  };
}

async function cleanup(): Promise<void> {
  const testUsers = await prisma.user.findMany({
    where: { email: { startsWith: EMAIL_PREFIX } },
    select: { id: true },
  });
  const userIds = testUsers.map((user) => user.id);
  const suppliers = await prisma.supplier.findMany({
    where: { name: { startsWith: SUPPLIER_PREFIX } },
    select: { id: true },
  });
  const supplierIds = suppliers.map((supplier) => supplier.id);
  const requests = await prisma.sourcingRequest.findMany({
    where: { buyerId: { in: userIds } },
    select: { id: true },
  });
  const requestIds = requests.map((row) => row.id);

  await prisma.order.deleteMany({
    where: { OR: [{ buyerId: { in: userIds } }, { supplierId: { in: supplierIds } }] },
  });
  await prisma.dealRoom.deleteMany({ where: { sourcingRequestId: { in: requestIds } } });
  await prisma.sourcingRequest.deleteMany({ where: { buyerId: { in: userIds } } });
  await prisma.supplierProduct.deleteMany({ where: { supplierId: { in: supplierIds } } });
  await prisma.product.deleteMany({ where: { sku: { startsWith: SKU_PREFIX } } });
  await prisma.supplier.deleteMany({ where: { name: { startsWith: SUPPLIER_PREFIX } } });
  await prisma.category.deleteMany({ where: { slug: { startsWith: CATEGORY_PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: EMAIL_PREFIX } } });
}

describeDb('Supplier quotes + quote selection (P4.9/P4.10)', () => {
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);
    await cleanup();

    buyer = await createUser(['buyer']);
    sales = await createUser(['sales']);
    admin = await createUser(['admin', 'admin_finance']);

    const category = await prisma.category.create({
      data: {
        name: 'P4E Test Category',
        slug: `${CATEGORY_PREFIX}${Date.now()}`,
      },
    });
    categoryId = category.id;

    const makeSupplier = async (suffix: string): Promise<SupplierFixture> => {
      const supplier = await prisma.supplier.create({
        data: { name: `${SUPPLIER_PREFIX}${suffix}` },
      });
      const user = await createUser(['supplier']);
      await prisma.supplierAccount.create({
        data: { userId: user.id, supplierId: supplier.id, isPrimary: true },
      });
      return { id: supplier.id, user };
    };
    supA = await makeSupplier('A');
    supB = await makeSupplier('B');
    supC = await makeSupplier('C');

    // B has an approved listing in the RFQ category → sees matching RFQs.
    const product = await prisma.product.create({
      data: {
        categoryId,
        sku: `${SKU_PREFIX}${Date.now()}`,
        name: 'P4E Bình giữ nhiệt',
        status: 'PUBLISHED',
        publishedAt: new Date(),
      },
    });
    await prisma.supplierProduct.create({
      data: {
        supplierId: supB.id,
        productId: product.id,
        costPrice: 30_000,
        approvedAt: new Date(),
      },
    });
  }, 90_000);

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.accessToken}` });
  const api = () => request(app.getHttpServer());

  async function createRequest(overrides: Record<string, unknown> = {}) {
    const created = await api()
      .post('/api/v1/sourcing-requests')
      .set(auth(buyer))
      .send({
        title: 'P4E Tìm nguồn túi vải',
        content: 'In 2 màu, 300 cái',
        quantity: 300,
        ...overrides,
      });
    expect(created.status).toBe(201);
    return created.body as { id: string; requestNo: string; status: string };
  }

  async function assignSales(requestId: string) {
    await api()
      .post('/api/v1/admin/sourcing-requests/' + requestId + '/assign')
      .set(auth(admin))
      .send({ assigneeId: sales.id })
      .expect(200);
  }

  function quotePayload(overrides: Record<string, unknown> = {}) {
    return {
      unitPrice: 55_500,
      currency: 'VND',
      moq: 100,
      leadTimeDays: 20,
      deliveryTerms: 'FOB Thâm Quyến',
      note: 'Giá đã gồm in 2 màu',
      ...overrides,
    };
  }

  it('H6 opens one room for the selected option and includes the assigned coordinator', async () => {
    const rfq = await createRequest();
    const warehouse = await prisma.warehouseSupplier.create({
      data: { legalNameZh: 'H6 test', supplierId: supA.id },
    });
    try {
      await prisma.sourcingIntakeSheet.update({
        where: { requestId: rfq.id },
        data: { status: 'PROPOSALS_PUBLISHED', claimedByVnUserId: sales.id },
      });
      const option = await prisma.sourcingOptionProposal.create({
        data: {
          requestId: rfq.id,
          warehouseSupplierId: warehouse.id,
          optionCode: '01',
          optionLabel: 'Option 01',
          displayUnitPriceVnd: '10000',
          anonymizedSupplierSummary: {},
          status: 'PUBLISHED',
        },
      });
      const select = () =>
        api()
          .post(`/api/v1/sourcing-requests/${rfq.id}/proposals/${option.id}/select`)
          .set(auth(buyer));
      const first = await select();
      expect(first.status).toBe(200);
      expect((await select()).body).toEqual(first.body);
      const members = await prisma.dealRoomMember.findMany({
        where: { roomId: first.body.dealRoomId },
        select: { userId: true, role: true },
      });
      expect(members).toHaveLength(3);
      expect(members).toEqual(
        expect.arrayContaining([
          { userId: buyer.id, role: 'buyer' },
          { userId: sales.id, role: 'sales' },
          { userId: supA.user.id, role: 'supplier' },
        ]),
      );
      expect(await prisma.order.count({ where: { sourcingRequestId: rfq.id } })).toBe(1);
      const base = '/api/v1/deal-rooms/' + first.body.dealRoomId;
      const lead = await createUser(['admin', 'admin_ops']);
      const replacement = await createUser(['sales']);
      const waiting = await api()
        .post(base + '/support')
        .set(auth(supA.user))
        .send({ requestKey: randomUUID() })
        .expect(201);
      const call = base + '/support/' + waiting.body.callId;
      await api()
        .post(call + '/assign')
        .set(auth(lead))
        .send({ assigneeId: replacement.id })
        .expect(201);
      const assigned = await prisma.sourcingRequest.findUniqueOrThrow({
        where: { id: rfq.id },
        include: { intakeSheet: true },
      });
      expect(assigned.assignedToId).toBe(replacement.id);
      expect(assigned.intakeSheet?.claimedByVnUserId).toBe(replacement.id);
      await api()
        .post(call + '/join')
        .set(auth(sales))
        .expect(404);
      await api()
        .post(call + '/join')
        .set(auth(replacement))
        .expect(201);
      await api()
        .post(call + '/leave')
        .set(auth(replacement))
        .expect(201);
    } finally {
      await prisma.warehouseSupplier.delete({ where: { id: warehouse.id } });
    }
  });

  it('H6 guest claims once, chats and quotes only inside the selected room until closure', async () => {
    const rfq = await createRequest();
    const warehouse = await prisma.warehouseSupplier.create({
      data: { legalNameZh: 'H6 guest factory' },
    });
    const product = await prisma.warehouseProductSpec.create({
      data: { nameVi: 'H6 fixture', canonicalSpecs: [] },
    });
    const source = await prisma.warehouseQuoteHistory.create({
      data: {
        warehouseProductId: product.id,
        warehouseSupplierId: warehouse.id,
        rfqId: rfq.id,
        quantity: 100,
        unitPriceCny: 10,
      },
    });
    let identityId: string | undefined;
    let contractId: string | undefined;
    let qcReportId: string | undefined;
    let guestSocket: Socket | undefined;
    const paymentIds: string[] = [];
    const receivingAccountIds: string[] = [];
    const uploaded: string[] = [];
    async function upload(actor: TestUser, mime: string, purpose: string, bytes: Buffer) {
      const slot = await api()
        .post('/api/v1/files/presign')
        .set(auth(actor))
        .send({ mime, purpose, sizeBytes: bytes.length })
        .expect(200);
      const id = slot.body.fileId as string;
      uploaded.push(id);
      const put = await fetch(slot.body.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': mime },
        body: new Uint8Array(bytes),
      });
      expect(put.ok).toBe(true);
      await api()
        .post('/api/v1/files/' + id + '/confirm')
        .set(auth(actor))
        .expect(200);
      for (let retry = 0; retry < 50; retry++) {
        if ((await prisma.fileObject.findUniqueOrThrow({ where: { id } })).scanStatus === 'CLEAN')
          return id;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      throw Error('Fixture scan did not finish');
    }
    try {
      const encryptionKey = app.get(ConfigService).get<string>('encryption.key', '');
      for (const purpose of ['DEPOSIT', 'OTHER'] as const) {
        const accountNo = '1012345678';
        const account = await prisma.receivingAccount.create({
          data: {
            bankName: 'Vietcombank',
            bankCode: 'VCB',
            bankBin: '970436',
            holderName: SUPPLIER_PREFIX + 'VietQR test',
            accountNoEnc: encryptAesGcm(accountNo, encryptionKey),
            accountNoLast4: accountNo.slice(-4),
            accountNoHash: randomUUID(),
            purpose,
            isDefault: true,
            // Prefer the fixture without changing defaults used by other suites.
            createdAt: new Date(0),
          },
        });
        receivingAccountIds.push(account.id);
      }
      await prisma.sourcingIntakeSheet.update({
        where: { requestId: rfq.id },
        data: { status: 'PROPOSALS_PUBLISHED', claimedByVnUserId: sales.id },
      });
      const option = await prisma.sourcingOptionProposal.create({
        data: {
          requestId: rfq.id,
          warehouseSupplierId: warehouse.id,
          optionCode: '01',
          optionLabel: SUPPLIER_PREFIX + 'guest',
          quoteHistoryId: source.id,
          exchangeRateUsed: 3500,
          displayUnitPriceVnd: '1200',
          anonymizedSupplierSummary: {},
          status: 'PUBLISHED',
        },
      });
      const opened = await api()
        .post(`/api/v1/sourcing-requests/${rfq.id}/proposals/${option.id}/select`)
        .set(auth(buyer))
        .expect(200);
      const roomId = opened.body.dealRoomId as string;
      const issue = await api()
        .post(`/api/v1/deal-rooms/${roomId}/guest-invite`)
        .set(auth(sales))
        .send({ withPin: true })
        .expect(201);
      const token = String(issue.body.path).split('/').pop();
      expect(issue.body.supplierName).toBe('H6 guest factory');
      const preview = () => api().post('/api/v1/guest/deals/preview').send({ token });
      for (let i = 0; i < 2; i++) {
        const result = await preview().expect(201);
        expect(result.body).toEqual({ requiresPin: true, expiresAt: issue.body.expiresAt });
      }
      await api()
        .post('/api/v1/guest/deals/claim')
        .send({ token, name: '请通过此一次性链接加入本次交易洽谈室。', pin: issue.body.pin })
        .expect(400);
      const claim = (pin: string) =>
        api().post('/api/v1/guest/deals/claim').send({ token, name: '代表', pin });
      expect(
        (await claim(issue.body.pin === '000000' ? '000001' : '000000').expect(403)).body.code,
      ).toBe('GUEST_PIN');
      const [a, b] = await Promise.all([claim(issue.body.pin), claim(issue.body.pin)]);
      expect([a.status, b.status].sort()).toEqual([201, 403]);
      expect((await preview().expect(403)).body.code).toBe('GUEST_USED');
      const jwt = (a.status === 201 ? a : b).body.token;
      let guest = { Authorization: 'Bearer ' + jwt };
      const base = '/api/v1/guest/deals/' + roomId;
      const support = await api()
        .post(base + '/support')
        .set(guest)
        .send({ requestKey: randomUUID() })
        .expect(201);
      expect(support.body.state).toBe('waiting');
      const help = '/api/v1/deal-rooms/' + roomId + '/support/' + support.body.callId;
      await api()
        .post(help + '/join')
        .set(auth(sales))
        .expect(201);
      expect(
        (
          await api()
            .get(base + '/support')
            .set(guest)
        ).body.state,
      ).toBe('active');
      expect((await api().get(base).set(guest).expect(200)).body.guestName).toBe(
        'H6 guest factory · 代表',
      );
      identityId = (
        await prisma.dealRoomGuestInvite.findUniqueOrThrow({ where: { dealRoomId: roomId } })
      ).guestUserId!;
      await api().get('/api/v1/sourcing-requests').set(guest).expect(403);
      await api().get('/api/v1/guest/deals/other').set(guest).expect(403);
      guestSocket = io(await app.getUrl(), {
        path: '/ws',
        autoConnect: false,
        reconnection: false,
        transports: ['websocket'],
        auth: { token: jwt, guestRoom: roomId },
      });
      const socket = guestSocket;
      const guestEvent = (event: string) =>
        new Promise<unknown[]>((resolve, reject) => {
          const handler = (...args: unknown[]) => {
            clearTimeout(timeout);
            resolve(args);
          };
          const timeout = setTimeout(() => {
            socket.off(event, handler);
            reject(new Error('Timed out waiting for ' + event));
          }, 5000);
          socket.once(event, handler);
        });
      const subscribed = guestEvent('deal.ready');
      socket.connect();
      await subscribed;
      const change = guestEvent('deal.changed');
      const message = await api()
        .post(base + '/messages')
        .set(guest)
        .send({ body: '样品已准备' })
        .expect(201);
      expect(await change).toEqual([]);
      const sharp = (await import('sharp')).default;
      const sampleImage = await sharp({
        create: { width: 48, height: 48, channels: 3, background: { r: 70, g: 120, b: 150 } },
      })
        .png()
        .toBuffer();
      const imageId = await upload(buyer, 'image/png', 'general', sampleImage);
      const sent = await api()
        .post('/api/v1/deal-rooms/' + roomId + '/messages')
        .set(auth(buyer))
        .send({ body: 'Sample', attachmentIds: [imageId] })
        .expect(201);
      const attachmentPath = base + '/attachments/' + sent.body.attachments[0].id;
      const latest = await api()
        .get(base + '/messages?limit=1')
        .set(guest)
        .expect(200);
      expect(latest.body).toMatchObject({
        roomId,
        productName: 'P4E Tìm nguồn túi vải',
        messages: [{ id: sent.body.id, senderRole: 'buyer' }],
      });
      const older = await api()
        .get(base + '/messages?cursor=' + latest.body.nextCursor)
        .set(guest)
        .expect(200);
      expect(older.body.messages.at(-1).id).toBe(message.body.id);
      expect(JSON.stringify(older.body)).not.toMatch(
        /contactWarning|internalNotes|unitPriceCny|warehouseSupplier|sourceChannel|@guest.invalid/,
      );
      await api().get('/api/v1/guest/deals/other/messages').set(guest).expect(403);
      await api()
        .post(base + '/messages/' + sent.body.id + '/translate?lang=zh')
        .set(guest)
        .expect(409);
      const attachment = await api().get(attachmentPath).set(guest).expect(200);
      expect(attachment.headers['cache-control']).toContain('no-store');
      expect(attachment.headers['content-disposition']).toMatch(/^attachment/);
      expect(Buffer.isBuffer(attachment.body)).toBe(true);
      await api()
        .post(base + '/offers')
        .set(guest)
        .send({ unitPrice: 25000, quantity: 120, currency: 'VND' })
        .expect(201);
      await api()
        .put('/api/v1/messages/' + message.body.id + '/translations/vi')
        .set(auth(sales))
        .send({ text: 'Mẫu đã sẵn sàng' })
        .expect(200);
      expect(
        (await api().get(base).set(guest)).body.messages.find(
          (m: { id: string }) => m.id === message.body.id,
        ).translations[0].text,
      ).toBe('Mẫu đã sẵn sàng');
      await api()
        .post(help + '/leave')
        .set(auth(sales))
        .expect(201);
      expect(
        (
          await api()
            .get(base + '/support')
            .set(guest)
        ).body.state,
      ).toBe('idle');
      await api()
        .put('/api/v1/messages/' + message.body.id + '/translations/vi')
        .set(auth(sales))
        .send({ text: 'Sau khi rời' })
        .expect(404);
      await api()
        .get(
          '/api/v1/deal-rooms/' +
            roomId +
            '/attachments/' +
            sent.body.attachments[0].id +
            '/download',
        )
        .set(auth(sales))
        .expect(404);
      const counter = await api()
        .post('/api/v1/deal-rooms/' + roomId + '/offers')
        .set(auth(sales))
        .send({ unitPrice: 21000, quantity: 100 })
        .expect(201);
      await api()
        .post(base + '/offers/' + counter.body.id + '/accept')
        .set(guest)
        .expect(201);
      await api()
        .post(base + '/terms')
        .set(guest)
        .send({ terms: { depositPercent: 30, packaging: 'Logo', specification: '10 mm' } })
        .expect(201);
      await api()
        .post('/api/v1/deal-rooms/' + roomId + '/terms/lock')
        .set(auth(buyer))
        .expect(200);
      await api()
        .post(base + '/confirm-terms')
        .set(guest)
        .expect(201);
      const locked = await prisma.lockedTerms.findUniqueOrThrow({
        where: { orderId: opened.body.orderId },
      });
      const history = await prisma.warehouseQuoteHistory.findMany({
        where: { sourceNote: 'LOCKED_TERMS:' + locked.id },
      });
      expect(history.map((q) => q.unitPriceCny.toString())).toEqual(['6']);
      expect(
        (
          await prisma.order.findUniqueOrThrow({ where: { id: opened.body.orderId } })
        ).depositAmount?.toString(),
      ).toBe('630000');
      const orderId = opened.body.orderId as string;
      const invitePath = '/api/v1/deal-rooms/' + roomId + '/guest-invite';
      const again = await api()
        .post(base + '/support')
        .set(guest)
        .send({ requestKey: randomUUID() })
        .expect(201);
      expect(again.body.callId).not.toBe(support.body.callId);
      const recalled = '/api/v1/deal-rooms/' + roomId + '/support/' + again.body.callId;
      await api()
        .post(recalled + '/join')
        .set(auth(sales))
        .expect(201);
      await api()
        .post('/api/v1/deal-rooms/' + roomId + '/messages')
        .set(auth(sales))
        .send({ body: 'Hỗ trợ lần hai' })
        .expect(201);
      expect(
        (
          await api()
            .get(base + '/messages')
            .set(guest)
            .expect(200)
        ).body.messages.at(-1).body,
      ).toBe('Hỗ trợ lần hai');
      await api()
        .post(recalled + '/leave')
        .set(auth(sales))
        .expect(201);
      const disconnected = guestEvent('disconnect');
      await api()
        .post(invitePath + '/revoke')
        .set(auth(sales))
        .expect(201);
      await disconnected;
      expect((await preview().expect(403)).body.code).toBe('GUEST_REVOKED');
      await api()
        .get(base + '/messages')
        .set(guest)
        .expect(403);
      await api().get(base).set(guest).expect(403);
      const replacement = await api()
        .post(invitePath)
        .set(auth(sales))
        .send({ withPin: false })
        .expect(201);
      const replacementClaim = await api()
        .post('/api/v1/guest/deals/claim')
        .send({ token: String(replacement.body.path).split('/').pop(), name: '王明' })
        .expect(201);
      await api().get(base).set(guest).expect(403);
      await api().get(attachmentPath).set(guest).expect(403);
      await api()
        .get(base + '/contracts/old/document')
        .set(guest)
        .expect(403);
      await api()
        .post(base + '/messages')
        .set(guest)
        .send({ body: 'old' })
        .expect(403);
      guest = { Authorization: 'Bearer ' + replacementClaim.body.token };
      const restored = await api().get(base).set(guest).expect(200);
      expect(restored.body.guestName).toBe('H6 guest factory · 王明');
      expect(
        restored.body.messages.find((item: { id: string }) => item.id === message.body.id).sender
          .name,
      ).toBe('H6 guest factory · 代表');
      await prisma.orderCustomerInfo.create({
        data: { orderId, legalName: 'H6 buyer fixture', address: 'Ho Chi Minh City' },
      });
      const advance = (to: string, actor = admin) =>
        api()
          .post('/api/v1/orders/' + orderId + '/transition')
          .set(auth(actor))
          .send({ to })
          .expect(200);
      const sample = await api()
        .post('/api/v1/orders/' + orderId + '/samples')
        .set(auth(buyer))
        .send({ note: 'Please send a sample.' })
        .expect(201);
      const samplePath = '/samples/' + sample.body.id;
      expect((await api().get(base).set(guest).expect(200)).body.samples).toEqual([
        expect.objectContaining({ id: sample.body.id, status: 'REQUESTED' }),
      ]);
      await api()
        .post(base + samplePath + '/upload')
        .set(guest)
        .send({ note: 'Ready' })
        .expect(201);
      await api()
        .post(base + samplePath + '/ship')
        .set(guest)
        .send({ carrier: 'SF Express', trackingNo: 'SF123456' })
        .expect(201);
      await api()
        .post('/api/v1' + samplePath + '/receive')
        .set(auth(buyer))
        .send({})
        .expect(200);
      await api()
        .post('/api/v1' + samplePath + '/approve')
        .set(auth(buyer))
        .send({})
        .expect(200);
      const created = await api()
        .post('/api/v1/admin/contracts/from-owner')
        .set(auth(sales))
        .send({ ownerType: 'sourcing_order', ownerId: orderId, autoRender: false, locale: 'vi-en' })
        .expect(201);
      contractId = created.body.id;
      expect(created.body.parties).toContainEqual(
        expect.objectContaining({ role: 'supplier', displayName: warehouse.legalNameZh }),
      );
      const contractPath = '/api/v1/admin/contracts/' + contractId;
      const clausePath = base + '/contracts/' + contractId + '/clauses';
      await api()
        .post(clausePath)
        .set(guest)
        .send({ version: 1, clause: 'Pack 10 per box.' })
        .expect(201);
      await api()
        .post(contractPath + '/render')
        .set(auth(sales))
        .send({ reviewVersion: 2, locale: 'vi-en' })
        .expect(200);
      const doc = await api()
        .get(base + '/contracts/' + contractId + '/document')
        .set(guest)
        .expect(200);
      expect(doc.headers['cache-control']).toContain('no-store');
      const bytes = Buffer.from(doc.body);
      expect(bytes.subarray(0, 4).toString()).toBe('%PDF');
      await api()
        .post(contractPath + '/send')
        .set(auth(sales))
        .send({})
        .expect(200);
      const signedId = await upload(
        admin,
        'application/pdf',
        'general',
        Buffer.concat([bytes, Buffer.from('\n% manual-signing fixture ' + randomUUID())]),
      );
      await api()
        .post(contractPath + '/signed-file')
        .set(auth(admin))
        .send({ fileId: signedId })
        .expect(200);
      for (const party of created.body.parties)
        await api()
          .post(contractPath + '/parties/' + party.id + '/confirm')
          .set(auth(admin))
          .send({})
          .expect(200);
      await advance('DEPOSIT', buyer);
      const pay = async (kind: 'DEPOSIT' | 'FINAL', amount: number, shade: number) => {
        const payment = await api()
          .post('/api/v1/orders/' + orderId + '/payments')
          .set(auth(buyer))
          .send({ kind })
          .expect(201);
        const paymentId = payment.body.id as string;
        paymentIds.push(paymentId);
        expect(Number(payment.body.amount)).toBe(amount);
        const qr = await api()
          .get('/api/v1/payments/' + paymentId + '/qr?format=json')
          .set(auth(buyer))
          .expect(200);
        expect(JSON.stringify(qr.body)).toContain(payment.body.referenceCode);
        const image = await sharp({
          create: {
            width: 420,
            height: 420,
            channels: 3,
            background: { r: shade, g: 100, b: 180 },
          },
        })
          .png()
          .toBuffer();
        const proof = await upload(buyer, 'image/png', 'payment_proof', image);
        await api()
          .post('/api/v1/payments/' + paymentId + '/proofs')
          .set(auth(buyer))
          .send({
            fileObjectIds: [proof],
            amount,
            senderBank: 'Fixture',
            transactionRef: randomUUID(),
            transferredAt: new Date().toISOString(),
          })
          .expect(200);
        const approved = await api()
          .post('/api/v1/admin/payments/' + paymentId + '/approve')
          .set(auth(admin))
          .send({
            receivedAmount: amount,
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
        const entries = await prisma.ledgerEntry.findMany({
          where: { transactionId: approved.body.ledgerTransactionId },
        });
        expect(entries.map((e) => [e.side, e.amount.toString()]).sort()).toEqual([
          ['CREDIT', String(amount)],
          ['DEBIT', String(amount)],
        ]);
      };
      await pay('DEPOSIT', 630000, 30);
      await advance('PRODUCTION');
      const ready = await api()
        .post(base + '/production/ready')
        .set(guest)
        .send({})
        .expect(201);
      expect(ready.body.orderMovedTo).toBe('QC');
      const qc = await api()
        .post('/api/v1/inspector/qc-reports')
        .set(auth(admin))
        .send({ orderId, passed: true })
        .expect(201);
      qcReportId = qc.body.id;
      await advance('FINAL_PAYMENT');
      await pay('FINAL', 1470000, 210);
      await advance('SHIPPING');
      expect((await api().get(base).set(guest).expect(200)).body.payments).toEqual([
        expect.objectContaining({ kind: 'DEPOSIT', status: 'APPROVED' }),
        expect.objectContaining({ kind: 'FINAL', status: 'APPROVED' }),
      ]);
      await prisma.order.update({
        where: { id: opened.body.orderId },
        data: { status: 'COMPLETED' },
      });
      expect((await api().get(base).set(guest).expect(200)).body.readonly).toBe(true);
      await api()
        .post(base + '/messages')
        .set(guest)
        .send({ body: 'new' })
        .expect(403);
      await api()
        .post(`/api/v1/deal-rooms/${roomId}/guest-invite/revoke`)
        .set(auth(sales))
        .expect(201);
      await api().get(base).set(guest).expect(403);
    } finally {
      guestSocket?.close();
      await prisma.dealRoom.deleteMany({ where: { sourcingRequestId: rfq.id } });
      if (qcReportId) await prisma.qcReport.delete({ where: { id: qcReportId } });
      for (const id of paymentIds) {
        await prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SET @cvc_ledger_unlocked = 1`;
          try {
            await tx.ledgerEntry.deleteMany({
              where: { transaction: { refType: 'payment', refId: id } },
            });
            await tx.ledgerTransaction.deleteMany({ where: { refType: 'payment', refId: id } });
            await tx.paymentProofFile.deleteMany({ where: { paymentId: id } });
            await tx.paymentProof.deleteMany({ where: { paymentId: id } });
            await tx.paymentProofRef.deleteMany({ where: { paymentId: id } });
            await tx.payment.delete({ where: { id } });
          } finally {
            await tx.$executeRaw`SET @cvc_ledger_unlocked = NULL`;
          }
        });
      }
      await prisma.receivingAccount.deleteMany({ where: { id: { in: receivingAccountIds } } });
      if (contractId) await prisma.contract.delete({ where: { id: contractId } });
      await prisma.fileObject.deleteMany({ where: { id: { in: uploaded } } });
      await prisma.warehouseQuoteHistory.deleteMany({ where: { warehouseProductId: product.id } });
      await prisma.warehouseProductSpec.delete({ where: { id: product.id } });
      await prisma.order.deleteMany({ where: { sourcingRequestId: rfq.id } });
      if (identityId) await prisma.user.delete({ where: { id: identityId } });
      await prisma.warehouseSupplier.delete({ where: { id: warehouse.id } });
    }
  }, 90000);

  it('RBAC: suppliers quote, buyers compare; roles never overlap', async () => {
    const requestId = (await createRequest()).id;

    // Suppliers cannot create RFQs or use the sales intake API.
    expect(
      (
        await api()
          .post('/api/v1/sourcing-requests')
          .set(auth(supA.user))
          .send({ title: 'P4E Không được tạo', quantity: 10 })
      ).status,
    ).toBe(403);
    expect((await api().get('/api/v1/admin/sourcing-requests').set(auth(supA.user))).status).toBe(
      403,
    );
    // Buyers cannot use the supplier portal.
    expect((await api().get('/api/v1/supplier/requests').set(auth(buyer))).status).toBe(403);
    expect((await api().get('/api/v1/supplier/requests')).status).toBe(401);
    // Buyers cannot use the sales intake API either.
    expect((await api().get('/api/v1/admin/sourcing-requests').set(auth(buyer))).status).toBe(403);
    // Suppliers can list their requests.
    expect((await api().get('/api/v1/supplier/requests').set(auth(supA.user))).status).toBe(200);
    expect(requestId).toBeTruthy();
  });

  it('invited supplier sees the RFQ; an uninvited, non-matching supplier does not (DoD)', async () => {
    const requestId = (await createRequest()).id;

    const beforeInvite = await api().get('/api/v1/supplier/requests').set(auth(supA.user));
    expect(beforeInvite.status).toBe(200);
    expect(beforeInvite.body.items.map((item: { id: string }) => item.id)).not.toContain(requestId);

    await assignSales(requestId);
    const invited = await api()
      .post(`/api/v1/admin/sourcing-requests/${requestId}/invite`)
      .set(auth(sales))
      .send({ supplierIds: [supA.id] });
    expect(invited.status).toBe(200);

    const afterInvite = await api().get('/api/v1/supplier/requests').set(auth(supA.user));
    const row = afterInvite.body.items.find((item: { id: string }) => item.id === requestId);
    expect(row).toBeTruthy();
    expect(row.invited).toBe(true);
    expect(row.myQuote).toBeNull();

    // B is not invited and this RFQ has no category → invisible + unquotable.
    const bList = await api().get('/api/v1/supplier/requests').set(auth(supB.user));
    expect(bList.body.items.map((item: { id: string }) => item.id)).not.toContain(requestId);
    expect(
      (
        await api()
          .post(`/api/v1/supplier/requests/${requestId}/quotes`)
          .set(auth(supB.user))
          .send(quotePayload())
      ).status,
    ).toBe(404);
  });

  it('category matching lets a supplier see RFQs without an invite', async () => {
    const requestId = (await createRequest({ categoryId })).id;

    const listB = await api().get('/api/v1/supplier/requests').set(auth(supB.user));
    const row = listB.body.items.find((item: { id: string }) => item.id === requestId);
    expect(row).toBeTruthy();
    expect(row.invited).toBe(false);
    expect(row.category.id).toBe(categoryId);

    // C has no approved listing in that category → still invisible.
    const listC = await api().get('/api/v1/supplier/requests').set(auth(supC.user));
    expect(listC.body.items.map((item: { id: string }) => item.id)).not.toContain(requestId);
  });

  it('validates quotes, updates once per supplier, withdraws and re-quotes', async () => {
    const requestId = (await createRequest()).id;
    await assignSales(requestId);
    await api()
      .post(`/api/v1/admin/sourcing-requests/${requestId}/invite`)
      .set(auth(sales))
      .send({ supplierIds: [supA.id] });

    const invalid = [
      quotePayload({ moq: 301 }), // MOQ above requested quantity
      quotePayload({ unitPrice: 0 }),
      quotePayload({ moq: 1.5 }),
      quotePayload({ leadTimeDays: -1 }),
      quotePayload({ validUntil: new Date(Date.now() - 86_400_000).toISOString() }),
    ];
    for (const payload of invalid) {
      const res = await api()
        .post(`/api/v1/supplier/requests/${requestId}/quotes`)
        .set(auth(supA.user))
        .send(payload);
      expect(res.status).toBe(400);
    }

    const created = await api()
      .post(`/api/v1/supplier/requests/${requestId}/quotes`)
      .set(auth(supA.user))
      .send(quotePayload({ unitPrice: 55_000 }));
    expect(created.status).toBe(201);
    expect(created.body.status).toBe('SUBMITTED');
    expect(created.body.moq).toBe(100);
    const quoteId = created.body.id as string;

    // One quote per supplier: posting again updates the same row.
    const again = await api()
      .post(`/api/v1/supplier/requests/${requestId}/quotes`)
      .set(auth(supA.user))
      .send(quotePayload({ unitPrice: 54_000 }));
    expect(again.status).toBe(201);
    expect(again.body.id).toBe(quoteId);
    expect(Number(again.body.unitPrice)).toBe(54_000);
    expect(await prisma.quote.count({ where: { requestId, supplierId: supA.id } })).toBe(1);

    const listed = await api().get('/api/v1/supplier/requests').set(auth(supA.user));
    const row = listed.body.items.find((item: { id: string }) => item.id === requestId);
    expect(row.myQuote.id).toBe(quoteId);
    // Supplier payload never exposes other suppliers' quotes.
    expect(row).not.toHaveProperty('quoteCount');

    // Another supplier cannot touch this quote (404, no ownership leak).
    const cross = await api()
      .put(`/api/v1/supplier/quotes/${quoteId}`)
      .set(auth(supB.user))
      .send({ unitPrice: 1 });
    expect(cross.status).toBe(404);

    const updated = await api()
      .put(`/api/v1/supplier/quotes/${quoteId}`)
      .set(auth(supA.user))
      .send({ unitPrice: 53_000, leadTimeDays: 18 });
    expect(updated.status).toBe(200);
    expect(Number(updated.body.unitPrice)).toBe(53_000);
    expect(updated.body.leadTimeDays).toBe(18);

    // Quote → RFQ becomes QUOTED; withdrawing the last quote reopens it.
    const detail = await api().get(`/api/v1/sourcing-requests/${requestId}`).set(auth(buyer));
    expect(detail.body.status).toBe('QUOTED');

    const withdrawn = await api()
      .post(`/api/v1/supplier/quotes/${quoteId}/withdraw`)
      .set(auth(supA.user));
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body.status).toBe('WITHDRAWN');
    const reopened = await api().get(`/api/v1/sourcing-requests/${requestId}`).set(auth(buyer));
    expect(reopened.body.status).toBe('OPEN');

    const requoted = await api()
      .post(`/api/v1/supplier/requests/${requestId}/quotes`)
      .set(auth(supA.user))
      .send(quotePayload({ unitPrice: 52_000 }));
    expect(requoted.status).toBe(201);
    expect(requoted.body.id).toBe(quoteId);
    expect(requoted.body.status).toBe('SUBMITTED');
    expect(await prisma.quote.count({ where: { requestId, supplierId: supA.id } })).toBe(1);
  });

  it('expired RFQ accepts no quotes and cannot be selected (DoD)', async () => {
    const requestId = (
      await createRequest({
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        categoryId,
      })
    ).id;
    await assignSales(requestId);
    await api()
      .post(`/api/v1/admin/sourcing-requests/${requestId}/invite`)
      .set(auth(sales))
      .send({ supplierIds: [supA.id] });

    const quote = await api()
      .post(`/api/v1/supplier/requests/${requestId}/quotes`)
      .set(auth(supA.user))
      .send(quotePayload());
    expect(quote.status).toBe(201);
    const quoteId = quote.body.id as string;

    await prisma.sourcingRequest.update({
      where: { id: requestId },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const newQuote = await api()
      .post(`/api/v1/supplier/requests/${requestId}/quotes`)
      .set(auth(supB.user))
      .send(quotePayload());
    expect(newQuote.status).toBe(409);

    const edited = await api()
      .put(`/api/v1/supplier/quotes/${quoteId}`)
      .set(auth(supA.user))
      .send({ unitPrice: 40_000 });
    expect(edited.status).toBe(409);

    const supplierList = await api().get('/api/v1/supplier/requests').set(auth(supA.user));
    expect(supplierList.body.items.map((item: { id: string }) => item.id)).not.toContain(requestId);

    const select = await api()
      .post(`/api/v1/sourcing-requests/${requestId}/select-quote`)
      .set(auth(buyer))
      .send({ quoteId });
    expect(select.status).toBe(409);
    expect(await prisma.order.count({ where: { sourcingRequestId: requestId } })).toBe(0);
  });

  it('buyer compares quotes and selects one → one order + deal room (DoD idempotent)', async () => {
    const requestId = (await createRequest({ categoryId })).id;
    await assignSales(requestId);
    await api()
      .post(`/api/v1/admin/sourcing-requests/${requestId}/invite`)
      .set(auth(sales))
      .send({ supplierIds: [supA.id] });

    const quoteA = await api()
      .post(`/api/v1/supplier/requests/${requestId}/quotes`)
      .set(auth(supA.user))
      .send(quotePayload({ unitPrice: 58_000, moq: 150 }));
    expect(quoteA.status).toBe(201);
    const quoteB = await api()
      .post(`/api/v1/supplier/requests/${requestId}/quotes`)
      .set(auth(supB.user))
      .send(quotePayload({ unitPrice: 45_500, moq: 100, leadTimeDays: 12 }));
    expect(quoteB.status).toBe(201);

    const compare = await api()
      .get(`/api/v1/sourcing-requests/${requestId}/quotes`)
      .set(auth(buyer));
    expect(compare.status).toBe(200);
    expect(compare.body.quotes).toHaveLength(2);
    // Sorted by unit price; comparison columns are all present.
    expect(compare.body.quotes[0].id).toBe(quoteB.body.id);
    expect(compare.body.quotes[0].moq).toBe(100);
    expect(compare.body.quotes[0].leadTimeDays).toBe(12);
    expect(compare.body.quotes[0].validUntil).toBeNull();
    expect(compare.body.quotes[0].deliveryTerms).toBe('FOB Thâm Quyến');

    const selected = await api()
      .post(`/api/v1/sourcing-requests/${requestId}/select-quote`)
      .set(auth(buyer))
      .send({ quoteId: quoteB.body.id, note: 'Chốt nhà máy B' });
    expect(selected.status).toBe(200);
    expect(selected.body.idempotent).toBe(false);
    expect(selected.body.order.status).toBe('NEGOTIATING');
    expect(Number(selected.body.order.totalAmount)).toBe(45_500 * 300);
    expect(selected.body.dealRoomId).toBeTruthy();
    const orderId = selected.body.order.id as string;

    // Selecting twice creates no second order.
    const again = await api()
      .post(`/api/v1/sourcing-requests/${requestId}/select-quote`)
      .set(auth(buyer))
      .send({ quoteId: quoteB.body.id });
    expect(again.status).toBe(200);
    expect(again.body.idempotent).toBe(true);
    expect(again.body.order.id).toBe(orderId);
    expect(await prisma.order.count({ where: { sourcingRequestId: requestId } })).toBe(1);

    // Other quote cannot be selected afterwards; no more quotes accepted.
    const other = await api()
      .post(`/api/v1/sourcing-requests/${requestId}/select-quote`)
      .set(auth(buyer))
      .send({ quoteId: quoteA.body.id });
    expect(other.status).toBe(409);
    expect(
      (
        await api()
          .post(`/api/v1/supplier/requests/${requestId}/quotes`)
          .set(auth(supA.user))
          .send(quotePayload())
      ).status,
    ).toBe(409);

    const state = await prisma.sourcingRequest.findUnique({ where: { id: requestId } });
    expect(state!.status).toBe('CONVERTED');
    const statuses = await prisma.quote.findMany({
      where: { requestId },
      select: { id: true, status: true },
    });
    expect(statuses.find((row) => row.id === quoteB.body.id)!.status).toBe('SELECTED');
    expect(statuses.find((row) => row.id === quoteA.body.id)!.status).toBe('REJECTED');

    await prisma.dealSupportCall.create({
      data: {
        roomId: selected.body.dealRoomId,
        requestKey: randomUUID(),
        requestedBy: supB.user.id,
        assignedToId: sales.id,
        joinedAt: new Date(),
        endedAt: new Date(),
      },
    });
    const history = await api()
      .get('/api/v1/admin/crm/sourcing-buyers/' + buyer.id)
      .set(auth(sales))
      .expect(200);
    expect(history.body.items).toContainEqual(
      expect.objectContaining({
        requestNo: state!.requestNo,
        offers: expect.arrayContaining([
          expect.objectContaining({ amount: '45500', selected: true }),
          expect.objectContaining({ amount: '58000', selected: false }),
        ]),
        support: [
          {
            createdAt: expect.any(String),
            joinedAt: expect.any(String),
            endedAt: expect.any(String),
          },
        ],
      }),
    );

    // Deal room members: buyer, assigned sales, winning supplier account.
    const roomMembers = await prisma.dealRoomMember.findMany({
      where: { roomId: selected.body.dealRoomId },
      select: { userId: true, role: true },
    });
    const roles = new Map(roomMembers.map((member) => [member.userId, member.role]));
    expect(roles.get(buyer.id)).toBe('buyer');
    expect(roles.get(sales.id)).toBe('sales');
    expect(roles.get(supB.user.id)).toBe('supplier');

    // Winner and losers are notified.
    expect(
      await prisma.notification.findFirst({
        where: { userId: supB.user.id, event: 'sourcing.quote_selected' },
      }),
    ).toBeTruthy();
    expect(
      await prisma.notification.findFirst({
        where: { userId: supA.user.id, event: 'sourcing.quote_rejected' },
      }),
    ).toBeTruthy();
    // Buyer was told about the incoming quote.
    expect(
      await prisma.notification.findFirst({
        where: { userId: buyer.id, event: 'sourcing.quote_received' },
      }),
    ).toBeTruthy();
  });

  it('reuses an existing deal room and preserves pre-existing buyer orders', async () => {
    const requestId = (await createRequest({ categoryId })).id;
    const room = await prisma.dealRoom.create({
      data: { sourcingRequestId: requestId, title: 'Phòng tư vấn trước đó' },
    });
    await prisma.dealRoomMember.create({
      data: { roomId: room.id, userId: buyer.id, role: 'buyer' },
    });
    const quote = await api()
      .post(`/api/v1/supplier/requests/${requestId}/quotes`)
      .set(auth(supB.user))
      .send(quotePayload({ unitPrice: 42_000 }));
    expect(quote.status).toBe(201);

    // Legacy order created before selection must stay untouched.
    const legacy = await prisma.order.create({
      data: {
        orderNo: `P4E-ORD-${Date.now()}`,
        buyerId: buyer.id,
        supplierId: supA.id,
        status: 'PRODUCTION',
        stageIndex: 4,
        totalAmount: 1_234_567,
        currency: 'VND',
        note: 'Đơn cũ giữ nguyên',
      },
    });
    const before = await prisma.order.findUnique({ where: { id: legacy.id } });

    const selected = await api()
      .post(`/api/v1/sourcing-requests/${requestId}/select-quote`)
      .set(auth(buyer))
      .send({ quoteId: quote.body.id });
    expect(selected.status).toBe(200);
    expect(selected.body.dealRoomId).toBe(room.id);

    const after = await prisma.order.findUnique({ where: { id: legacy.id } });
    expect(after!.note).toBe(before!.note);
    expect(after!.status).toBe(before!.status);
    expect(after!.stageIndex).toBe(before!.stageIndex);
    expect(after!.totalAmount.toString()).toBe(before!.totalAmount.toString());
    expect(after!.updatedAt).toEqual(before!.updatedAt);

    const linkedRoom = await prisma.dealRoom.findUnique({ where: { id: room.id } });
    expect(linkedRoom!.orderId).toBe(selected.body.order.id);
    expect(await prisma.dealRoom.count({ where: { sourcingRequestId: requestId } })).toBe(1);
    // Pre-existing member plus the winning supplier.
    const memberIds = await prisma.dealRoomMember.findMany({
      where: { roomId: room.id },
      select: { userId: true },
    });
    expect(memberIds.map((member) => member.userId)).toEqual(
      expect.arrayContaining([buyer.id, supB.user.id]),
    );
  });
});
