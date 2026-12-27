import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';

import { Test } from '@nestjs/testing';
import type { SourcingStaffRole } from '@prisma/client';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { S3Service as InspectionStorage } from '../common/storage/s3.service';
import { PrismaService } from '../prisma/prisma.service';

export const describeSourcingDb = process.env.RUN_DB_TESTS === '1' ? describe : describe.skip;

export const reviewedTerms = {
  confirmed: true,
  moq: 1,
  leadTimeDays: 15,
  incoterms: 'FOB',
  deliveryConditions: 'Giao tại cảng',
  paymentTerms: 'Thanh toán khi nhận hàng',
  warrantyTerms: '12 tháng',
} as const;

export const fullChecklist = {
  hasClearProductAndCategory: true,
  hasSufficientSpecsOrSample: true,
  hasConfirmedPurchaseDemand: true,
  hasReviewedFiles: true,
  hasProtectedCustomerData: true,
};

const specs = [
  { key: 'power', labelVi: 'Công suất', labelZh: '功率', valueVi: '200W', valueZh: '200W' },
];

export async function createSourcingFixture(
  beforeInit?: (app: import('@nestjs/common').INestApplication) => void,
) {
  const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = module.createNestApplication();
  app.setGlobalPrefix('api/v1');
  beforeInit?.(app);
  await app.init();
  const api = request(app.getHttpServer());
  const prisma = app.get(PrismaService);
  const tokens = app.get(TokenService);
  // A UUID prefix can accidentally resemble a phone number in the RFQ name.
  // Keep it hexadecimal for team IDs, breaking long digit runs only in fixtures.
  const key = randomUUID()
    .slice(0, 12)
    .replace(/(\d{4})/gu, '$1a');
  const productName = 'H7 LED ' + key;
  const productNameZh = '测试灯 ' + key;
  const supplierName = '测试供应商 ' + key;
  function company(index = 0) {
    return {
      unifiedSocialCreditCode: ('QA' + index + key.replace(/-/g, ''))
        .padEnd(18, 'A')
        .slice(0, 18)
        .toUpperCase(),
      companyType: 'MANUFACTURER',
      province: '广东',
      city: '中山',
      companyAddress: '古镇 12',
      mainProducts: 'LED',
      contactName: '王',
      contactWechat: 'wx-' + key,
    };
  }
  const supplierNames = [supplierName];
  const privateContact = {
    contactPhone: '0908127456',
    contactZalo: 'zalo-' + key,
    contactEmail: 'contact-' + key + '@example.com',
  };
  const users: string[] = [];
  const requestIds: string[] = [];
  const extraCategoryIds: string[] = [];
  const extraSupplierIds: string[] = [];

  async function user(role: string, sourcingRole?: SourcingStaffRole) {
    const email = 'h7-' + randomUUID() + '@example.com';
    const { id } = await prisma.user.create({
      data: { email, passwordHash: 'fixture', emailVerifiedAt: new Date(), status: 'ACTIVE' },
    });
    users.push(id);
    await prisma.userRole.create({ data: { userId: id, role } });
    if (sourcingRole) {
      await prisma.sourcingStaffProfile.create({
        data: {
          userId: id,
          sourcingRole,
          cnTeamCodes: sourcingRole === 'CN_SOURCING' ? ['CN01'] : [],
        },
      });
    }
    const sid = randomUUID();
    await prisma.session.create({
      data: {
        id: sid,
        userId: id,
        familyId: randomUUID(),
        refreshHash: tokens.hashToken(randomUUID()),
        activeRole: role,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    return {
      id,
      auth: { Authorization: 'Bearer ' + tokens.accessToken({ sub: id, email, role, sid }) },
    };
  }

  async function registeredSupplier() {
    const owner = await user('supplier');
    const company = await prisma.supplier.create({
      data: {
        name: supplierName,
        status: 'ACTIVE',
        country: 'CN',
        accounts: { create: { userId: owner.id, isPrimary: true } },
      },
    });
    extraSupplierIds.push(company.id);
    return { supplierId: company.id, userId: owner.id };
  }

  const buyer = await user('buyer');
  const vn = await user('sales', 'VN_INTAKE');
  const cn = await user('sales', 'CN_SOURCING');
  async function photo(ownerId = cn.id) {
    const row = await prisma.fileObject.create({
      data: {
        ownerType: 'user',
        ownerId,
        purpose: 'general',
        bucket: 'cvc-private',
        s3Key: 'k53/' + randomUUID(),
        declaredMime: 'image/png',
        status: 'READY',
        scanStatus: 'CLEAN',
        sizeBytes: 125,
      },
    });
    return { id: row.id, name: 'lamp.png', group: 'photo' };
  }
  const pricing = {
    incoterms: 'EXW',
    leadTimeDays: 15,
    manualReview: { checked: ['contact', 'legal', 'price', 'specs', 'capacity', 'terms'] },
    fulfillment: {
      sample: { available: true },
      packaging: { available: true },
      documents: { available: true },
    },
    deliveryPlace: 'Shanghai',
    preliminaryPayment: { mode: 'UNCONFIRMED' },
    unit: 'pcs',
    moq: 1,
    taxIncluded: false,
    validUntil: '2099-12-31',
  };
  const product = {
    title: '测试灯',
    brand: '',
    values: ['200W'],
    alternative: '',
    confirmed: true,
    files: [await photo()],
    link: '',
  };
  const category = await prisma.category.create({
    data: { name: productName, slug: 'h7-' + key, cnTeamCode: 'CN01' },
  });

  async function createRequest(categoryId = category.id, fields: Record<string, unknown> = {}) {
    const result = await api
      .post('/api/v1/sourcing-requests')
      .set(buyer.auth)
      .send({
        title: productName,
        quantity: 200,
        categoryId,
        ...privateContact,
        ...fields,
      })
      .expect(201);
    const id = result.body.id as string;
    requestIds.push(id);
    return id;
  }

  const vnPath = (id: string) => '/api/v1/staff/vn-intake/' + id;
  const cnPath = (id: string) => '/api/v1/staff/cn-sourcing/' + id;
  const versions = new Map<string, string>();
  async function version(path: string, auth: typeof vn.auth): Promise<string> {
    const { body } = await api.get(path).set(auth).expect(200);
    return (body.intakeSheet ?? body.task).version;
  }
  const sheet = {
    normalizedProductNameVi: productName,
    normalizedProductNameZh: productNameZh,
    confirmedCategoryId: category.id,
    targetCnTeamCode: 'CN01',
    normalizedSpecs: specs,
    normalizedQuantity: 200,
    normalizedUnit: '个',
  };

  async function prepareQuote(
    overrides: Partial<typeof sheet> = {},
    fields: Record<string, unknown> = {},
  ) {
    const id = await createRequest(category.id, fields);
    await api
      .post(vnPath(id) + '/claim')
      .set(vn.auth)
      .expect(200);
    await api
      .patch(vnPath(id))
      .set(vn.auth)
      .send({
        expectedVersion: await version(vnPath(id), vn.auth),
        ...sheet,
        ...overrides,
        checklistState: fullChecklist,
      })
      .expect(200);
    const dispatched = await api
      .post(vnPath(id) + '/dispatch-cn')
      .set(vn.auth)
      .send({ expectedVersion: await version(vnPath(id), vn.auth) })
      .expect(200);
    const taskPath = cnPath(dispatched.body.dispatchedTask.id);
    const accepted = await api
      .post(taskPath + '/accept')
      .set(cn.auth)
      .expect(200);
    versions.set(taskPath, accepted.body.task.version);
    return { id, taskPath };
  }

  async function quote(price: string, existingWarehouseSupplierId?: string) {
    const { id, taskPath } = await prepareQuote();
    await api
      .post(taskPath + '/submit-results')
      .set(cn.auth)
      .send({
        expectedVersion: versions.get(taskPath),
        sourcingChannelsUsed: ['1688'],
        options: [
          {
            ...company(),
            product,
            sourceChannel: '1688',
            ...(existingWarehouseSupplierId
              ? { existingWarehouseSupplierId }
              : { legalNameZh: supplierName }),
            contactPhone: '13801057719',
            contactWechat: 'wx-' + key,
            ...pricing,
            unitPriceCny: price,
            quantity: 200,
          },
        ],
      })
      .expect(200);
    return id;
  }

  async function close() {
    try {
      // Sent versions are immutable. Retire their synthetic accounts and retain the
      // linked rows for the lifetime of the isolated test database.
      if (await prisma.sourcingRevision.count({ where: { requestId: { in: requestIds } } })) {
        await prisma.user.updateMany({
          where: { id: { in: users } },
          data: { status: 'DISABLED' },
        });
        await prisma.sourcingStaffProfile.updateMany({
          where: { userId: { in: users } },
          data: { isActive: false },
        });
        return;
      }
      const roomWhere = { sourcingRequestId: { in: requestIds } };
      const invites = await prisma.dealRoomGuestInvite.findMany({
        where: { room: roomWhere },
        select: { guestUserId: true },
      });
      const suppliers = await prisma.warehouseSupplier.findMany({
        where: { legalNameZh: { in: supplierNames } },
        select: { supplierId: true },
      });
      await prisma.dealRoom.deleteMany({ where: roomWhere });
      await prisma.order.deleteMany({ where: roomWhere });
      await prisma.sourcingRequest.deleteMany({ where: { id: { in: requestIds } } });
      await prisma.fileObject.deleteMany({
        where: { ownerId: buyer.id, s3Key: { startsWith: 'j711/' } },
      });
      await prisma.warehouseQuoteHistory.deleteMany({
        where: { warehouseSupplier: { legalNameZh: { in: supplierNames } } },
      });
      await prisma.warehouseProductSpec.deleteMany({
        where: { categoryId: { in: [category.id, ...extraCategoryIds] } },
      });
      await prisma.warehouseSupplier.deleteMany({ where: { legalNameZh: { in: supplierNames } } });
      await prisma.supplier.deleteMany({
        where: {
          id: {
            in: [
              ...extraSupplierIds,
              ...suppliers.flatMap(({ supplierId }) => (supplierId ? [supplierId] : [])),
            ],
          },
        },
      });
      await prisma.product.deleteMany({ where: { categoryId: category.id } });
      if (extraCategoryIds.length)
        await prisma.category.deleteMany({ where: { id: { in: extraCategoryIds } } });
      await prisma.category.delete({ where: { id: category.id } });
      await prisma.user.deleteMany({
        where: {
          id: {
            in: [
              ...users,
              ...invites.flatMap(({ guestUserId }) => (guestUserId ? [guestUserId] : [])),
            ],
          },
        },
      });
    } finally {
      await app.close();
    }
  }

  return {
    app,
    product,
    photo,
    api,
    prisma,
    buyer,
    vn,
    cn,
    key,
    category,
    extraCategoryIds,
    extraSupplierIds,
    privateContact,
    sheet,
    user,
    registeredSupplier,
    createRequest,
    async createLegacyRequest() {
      const row = await prisma.sourcingRequest.create({
        data: {
          requestNo: 'K91-' + key,
          title: productName,
          buyerId: buyer.id,
          categoryId: category.id,
          quantity: 200,
          quantityUnit: 'kg',
        },
      });
      requestIds.push(row.id);
      return row;
    },
    async inspect(path: string, size: number, taskId = 'original') {
      const existing = jest.isMockFunction(app.get(InspectionStorage).getObjectStream);
      const mock = jest
        .spyOn(app.get(InspectionStorage), 'getObjectStream')
        .mockImplementationOnce(async () => Readable.from([Buffer.alloc(size)]));
      try {
        const url: string = (
          await api
            .get(path + '/download?inspect=' + taskId)
            .set(vn.auth)
            .expect(200)
        ).body.url;
        await api.get(url).set(vn.auth).expect(200);
        return url.split('/').pop()!;
      } finally {
        if (!existing) mock.mockRestore();
      }
    },
    versions,
    version,
    vnPath,
    async approve<T extends { options: { quoteId: string }[] }>(
      id: string,
      body: T,
      reviewer = vn,
    ) {
      const path = vnPath(id);
      const read = async (quoteId: string) => {
        const rows: {
          id: string;
          approval: { token: string };
          reviewFiles: { id: string; sequence: number; decision: string }[];
        }[] = (
          await api
            .get(path + '/proposal-candidates')
            .set(reviewer.auth)
            .expect(200)
        ).body;
        return rows.find((r) => r.id === quoteId)!;
      };
      for (const option of body.options) {
        const row = await read(option.quoteId);
        for (const file of row.reviewFiles.filter((f) => f.decision === 'PENDING')) {
          await api
            .post(path + '/quotes/' + option.quoteId + '/materials/' + file.id + '/review')
            .set(reviewer.auth)
            .send({ decision: 'INTERNAL', sequence: file.sequence })
            .expect(200);
        }
        const { approval } = await read(option.quoteId);
        await api
          .post(path + '/proposal-approvals')
          .set(reviewer.auth)
          .send({
            token: approval.token,
            option,
            checks: { company: true, product: true, pricing: true, security: true },
          })
          .expect(201);
      }
      const preview = await api
        .post(path + '/proposal-preview')
        .set(reviewer.auth)
        .send({ ...body, reviewed: true })
        .expect(200);
      return { ...body, previewVersion: preview.body.previewVersion as string };
    },
    cnPath,
    quote,
    company,
    pricing,
    prepareQuote,
    supplierName,
    supplierNames,
    close,
  };
}
