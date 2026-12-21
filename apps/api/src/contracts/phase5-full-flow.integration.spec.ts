import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { TokenService } from '../auth/token.service';
import { ConservationService } from '../common/ledger/conservation.service';
import { EMAIL_PROVIDER, type EmailProvider } from '../common/mail/email-provider';
import { encryptAesGcm } from '../common/utils/encryption';
import { PrismaService } from '../prisma/prisma.service';
import { SystemSettingsService } from '../settings/system-settings.service';
import {
  CONTRACT_PROVIDER,
  type ContractProvider,
  type ContractProviderDriver,
  type ContractProviderRef,
  type ContractSubmitInput,
  type ContractSubmitResult,
  type ProviderSignedFile,
  type ProviderSignLink,
  type ProviderStatusResult,
} from './contract-provider.types';
import { ContractsService } from './contracts.service';
import { ManualContractProvider } from './manual-contract.provider';
import { VcontractClient } from './vcontract-client';
import { VcontractContractProvider } from './vcontract-contract.provider';

// Phase 5 Full-Flow & DoD Verification Suite (P5.1–P5.23):
// 1. Simulated sign/payment paths exist ONLY in test/simulation (blocked when disabled/prod).
// 2. Full E2E order & participation & retail lifecycle across manual ContractProvider,
//    manual P2P Payments (VietQR + proof + 6-item checklist), manual Deal Room translation,
//    manual carrier tracking, manual Supplier Payout, manual E-Invoice, Bank Reconciliation
//    & 100% Ledger Conservation.
// 3. Real HTTP mock vContract server (base64 envelopes, Bearer auth, upload, input-contract
//    with isSendSms=false, MOIT_DONE callback, signed PDF sync) + 3rd-party fault isolation
//    (vContract timeout/503/circuit-breaker + SMTP outage never hang orders or money).

const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const MAILPIT_URL = process.env.MAILPIT_URL ?? 'http://mailpit:8025';
const EMAIL_PREFIX = 'p5-full-';
const SUPPLIER_PREFIX = 'P5Full Supplier ';
const ORDER_PREFIX = 'P5FULL-ORD-';
const CALLBACK_TOKEN = 'p5-full-callback-secret';

function b64Envelope(payload: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
}

class SwitchableContractProvider implements ContractProvider {
  mode: ContractProviderDriver = 'manual';
  constructor(
    private readonly manual: ManualContractProvider,
    private readonly vcontract: VcontractContractProvider,
  ) {}

  get driver(): ContractProviderDriver {
    return this.mode;
  }

  private active(): ContractProvider {
    return this.mode === 'vcontract' ? this.vcontract : this.manual;
  }

  isConfigured(): boolean {
    return this.active().isConfigured();
  }

  submit(input: ContractSubmitInput): Promise<ContractSubmitResult> {
    return this.active().submit(input);
  }

  startSigning(ref: ContractProviderRef): Promise<void> {
    return this.active().startSigning(ref);
  }

  getStatus(ref: ContractProviderRef): Promise<ProviderStatusResult> {
    return this.active().getStatus(ref);
  }

  getSignLink(ref: ContractProviderRef & { documentNumber: string }): Promise<ProviderSignLink> {
    return this.active().getSignLink(ref);
  }

  downloadSigned(ref: ContractProviderRef): Promise<ProviderSignedFile | null> {
    return this.active().downloadSigned(ref);
  }

  cancel(ref: ContractProviderRef & { reason?: string }): Promise<void> {
    return this.active().cancel(ref);
  }

  delete(ref: ContractProviderRef): Promise<void> {
    return this.active().delete(ref);
  }
}

interface TestUser {
  id: string;
  email: string;
  name: string;
  accessToken: string;
}

describeDb('Phase 5 Full-Flow & DoD Verification (P5.1 – P5.23)', () => {
  jest.setTimeout(180_000);

  let app: INestApplication;
  let prisma: PrismaService;
  let tokens: TokenService;
  let settings: SystemSettingsService;
  let conservation: ConservationService;
  let contractsService: ContractsService;
  let emailProvider: EmailProvider;
  let switchableProvider: SwitchableContractProvider;
  let vcontractClient: VcontractClient;

  // Real local HTTP mock vContract server
  let mockServer: Server;
  let mockBaseUrl = '';
  let mockMode: 'healthy' | 'error_503' | 'timeout' = 'healthy';
  const capturedInputContracts: Array<Record<string, unknown>> = [];

  let superAdmin1: TestUser;
  let superAdmin2: TestUser;
  let financeAdmin: TestUser;
  let opsAdmin: TestUser;
  let sales: TestUser;
  let inspector: TestUser;
  let buyer: TestUser;
  let participant: TestUser;
  let retailer: TestUser;
  let supplierUser: TestUser;

  let supplierId: string;
  let supplierBankAccountId: string;
  let receivingAccountId: string;
  let productId: string;
  let storeId: string;

  const createdContractIds: string[] = [];
  const createdInvoiceIds: string[] = [];
  const createdCampaignIds: string[] = [];
  const createdListingIds: string[] = [];

  function makeEmail(tag: string): string {
    return `${EMAIL_PREFIX}${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
  }

  async function createUser(
    tag: string,
    displayName: string,
    roles: string[],
    opts?: { withKyc?: boolean; bankAccountNo?: string },
  ): Promise<TestUser> {
    const email = makeEmail(tag);
    const encKey = process.env.ENCRYPTION_KEY ?? 'dev-encryption-key-change-me-please-32';
    const cccdPlain = `079${Math.floor(100_000_000 + Math.random() * 899_999_999)}`;
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: 'x',
        emailVerifiedAt: new Date(),
        status: 'ACTIVE',
        profile: {
          create: {
            displayName,
            orgType: 'PERSONAL',
          },
        },
        addresses: {
          create: {
            receiverName: displayName,
            phone: '0901234567',
            line: '100 Lê Lợi',
            ward: 'Phường Bến Thành',
            district: 'Quận 1',
            city: 'TP. Hồ Chí Minh',
            cityCode: 'P5_CITY_79',
            districtCode: 'P5_DIST_760',
            wardCode: 'P5_WARD_26734',
            isDefault: true,
          },
        },
      },
    });
    await prisma.userRole.createMany({
      data: roles.map((role) => ({ userId: user.id, role })),
    });
    if (opts?.withKyc) {
      await prisma.kycSubmission.create({
        data: {
          userId: user.id,
          status: 'APPROVED',
          reviewedAt: new Date(),
          cccdNumberEnc: encryptAesGcm(cccdPlain, encKey),
          cccdHash: createHash('sha256').update(`${user.id}:${cccdPlain}`).digest('hex'),
          cccdIssuedAt: new Date('2022-01-15T00:00:00.000Z'),
          cccdIssuedPlace: 'Cục Cảnh sát QLHC về TTXH',
        },
      });
    }
    if (opts?.bankAccountNo) {
      await prisma.bankAccount.create({
        data: {
          userId: user.id,
          bankName: 'Vietcombank',
          holderName: displayName.toUpperCase(),
          accountNoEnc: encryptAesGcm(opts.bankAccountNo, encKey),
          accountNoLast4: opts.bankAccountNo.slice(-4),
          accountNoHash: createHash('sha256').update(opts.bankAccountNo).digest('hex'),
          isDefault: true,
        },
      });
    }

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
      name: displayName,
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

  async function uploadProofPng(
    user: TestUser,
    purpose: string,
    seedColor: number,
  ): Promise<string> {
    const sharp = (await import('sharp')).default;
    const entropy = randomBytes(16 * 16 * 3);
    const patch = await sharp(entropy, { raw: { width: 16, height: 16, channels: 3 } })
      .png()
      .toBuffer();
    const png = await sharp({
      create: {
        width: 480 + (seedColor % 30),
        height: 420 + (seedColor % 20),
        channels: 3,
        background: { r: (seedColor * 37) % 255, g: (seedColor * 73) % 255, b: 180 },
      },
    })
      .composite([{ input: patch, top: 0, left: 0 }])
      .png()
      .toBuffer();

    const presign = await api()
      .post('/api/v1/files/presign')
      .set(auth(user))
      .send({ purpose, mime: 'image/png', sizeBytes: png.length });
    expect(presign.status).toBe(200);
    const fileId = presign.body.fileId as string;

    const put = await fetch(presign.body.uploadUrl as string, {
      method: 'PUT',
      body: png,
      headers: { 'Content-Type': 'image/png' },
    });
    expect(put.status).toBe(200);

    const confirm = await api().post(`/api/v1/files/${fileId}/confirm`).set(auth(user));
    expect(confirm.status).toBe(200);

    for (let i = 0; i < 30; i += 1) {
      const row = await prisma.fileObject.findUniqueOrThrow({ where: { id: fileId } });
      if (row.scanStatus === 'CLEAN') break;
      await new Promise((r) => setTimeout(r, 200));
    }
    return fileId;
  }

  async function uploadPdf(
    user: TestUser,
    purpose: string,
    tag: string,
  ): Promise<{
    fileId: string;
    sha256: string;
  }> {
    const bytes = Buffer.from(
      `%PDF-1.4\n1 0 obj << /Type /Catalog /Tag (${tag}-${randomUUID()}) >> endobj\n%%EOF\n`,
      'utf8',
    );
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const presign = await api()
      .post('/api/v1/files/presign')
      .set(auth(user))
      .send({ purpose, mime: 'application/pdf', sizeBytes: bytes.length });
    expect(presign.status).toBe(200);
    const fileId = presign.body.fileId as string;

    const put = await fetch(presign.body.uploadUrl as string, {
      method: 'PUT',
      body: bytes,
      headers: { 'Content-Type': 'application/pdf' },
    });
    expect(put.status).toBe(200);

    const confirm = await api().post(`/api/v1/files/${fileId}/confirm`).set(auth(user));
    expect(confirm.status).toBe(200);

    for (let i = 0; i < 30; i += 1) {
      const row = await prisma.fileObject.findUniqueOrThrow({ where: { id: fileId } });
      if (row.scanStatus === 'CLEAN') break;
      await new Promise((r) => setTimeout(r, 200));
    }
    return { fileId, sha256 };
  }

  async function startMockVcontractServer(): Promise<void> {
    mockServer = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const rawBody = Buffer.concat(chunks).toString('utf8');
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');

      if (mockMode === 'timeout') {
        await new Promise((r) => setTimeout(r, 900));
        res.statusCode = 504;
        res.end('gateway timeout');
        return;
      }
      if (mockMode === 'error_503') {
        res.statusCode = 503;
        res.end('service unavailable');
        return;
      }

      res.setHeader('Content-Type', 'text/plain; charset=utf-8');

      if (url.pathname === '/api/auth/login') {
        res.statusCode = 200;
        res.end(
          b64Envelope({
            code: '200',
            success: true,
            data: { token: 'mock-vcontract-jwt-token' },
          }),
        );
        return;
      }

      if (url.pathname === '/api/integration/upload/files') {
        res.statusCode = 200;
        res.end(
          b64Envelope({
            code: '200',
            success: true,
            data: [{ path: `/vcontract/uploads/${Date.now()}.pdf` }],
          }),
        );
        return;
      }

      if (url.pathname === '/api/integration/input-contract') {
        try {
          capturedInputContracts.push(JSON.parse(rawBody) as Record<string, unknown>);
        } catch {
          // ignore
        }
        res.statusCode = 200;
        res.end(
          b64Envelope({
            code: '200',
            success: true,
            message: 'Accepted',
            data: { accepted: true },
          }),
        );
        return;
      }

      if (url.pathname === '/api/integration/get-contract-result') {
        res.statusCode = 200;
        res.end(
          b64Envelope({
            code: '200',
            success: true,
            data: { contractStatus: 'FINISHED' },
          }),
        );
        return;
      }

      if (url.pathname === '/api/integration/get-files') {
        const signedPdf = Buffer.from(
          '%PDF-1.4\n% MOIT_DONE SIGNED VCONTRACT COPY\n%%EOF\n',
          'utf8',
        );
        res.setHeader('Content-Type', 'application/pdf');
        res.statusCode = 200;
        res.end(signedPdf);
        return;
      }

      if (url.pathname === '/api/integration/cancel') {
        res.statusCode = 200;
        res.end(b64Envelope({ code: '200', success: true, data: {} }));
        return;
      }

      res.statusCode = 404;
      res.end('not found');
    });

    await new Promise<void>((resolve) => {
      mockServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = mockServer.address();
    if (addr && typeof addr === 'object') {
      mockBaseUrl = `http://127.0.0.1:${addr.port}`;
    }
  }

  beforeAll(async () => {
    await startMockVcontractServer();

    process.env.VCONTRACT_CALLBACK_TOKEN = CALLBACK_TOKEN;
    process.env.VCONTRACT_BASE_URL = mockBaseUrl;
    process.env.VCONTRACT_USERNAME = 'cvc_uat_user';
    process.env.VCONTRACT_PASSWORD = 'cvc_uat_password';
    process.env.VCONTRACT_CP_CODE = 'CVC_CP';
    process.env.VCONTRACT_CP_ACCOUNT_CODE = 'SCONTRACT';
    process.env.VCONTRACT_CONTRACT_TYPE_SOURCING = 'CT_SRC_01';
    process.env.VCONTRACT_CONTRACT_TYPE_PARTICIPATION = 'CT_PT_01';
    process.env.VCONTRACT_CONTRACT_TYPE_RETAIL = 'CT_RT_01';
    process.env.VCONTRACT_CREATOR_DOCUMENT = '0316889900';
    process.env.VCONTRACT_TIMEOUT_MS = '1000';
    process.env.VCONTRACT_RETRY_ATTEMPTS = '1';
    process.env.VCONTRACT_CIRCUIT_FAILURES = '3';
    process.env.VCONTRACT_CIRCUIT_RESET_MS = '2000';

    const { AppModule } = await import('../app.module');
    const tempConfig = new ConfigService({
      contract: {
        vcontract: {
          baseUrl: mockBaseUrl,
          username: 'cvc_uat_user',
          password: 'cvc_uat_password',
          cpCode: 'CVC_CP',
          cpAccountCode: 'SCONTRACT',
          timeoutMs: 450,
          retryAttempts: 1,
          circuitFailures: 2,
          circuitResetMs: 1500,
        },
      },
    });
    vcontractClient = new VcontractClient(tempConfig);
    switchableProvider = new SwitchableContractProvider(
      new ManualContractProvider(),
      new VcontractContractProvider(vcontractClient),
    );

    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONTRACT_PROVIDER)
      .useValue(switchableProvider)
      .compile();

    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();

    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);
    settings = app.get(SystemSettingsService);
    conservation = app.get(ConservationService);
    contractsService = app.get(ContractsService);
    emailProvider = app.get<EmailProvider>(EMAIL_PROVIDER);

    await prisma.userRole
      .deleteMany({ where: { user: { email: { startsWith: EMAIL_PREFIX } } } })
      .catch(() => undefined);

    // Seed vContract address catalog rows for domestic parties.
    await prisma.vcontractCity.upsert({
      where: { code: 'P5_CITY_79' },
      create: { code: 'P5_CITY_79', name: 'TP. Hồ Chí Minh' },
      update: {},
    });
    await prisma.vcontractDistrict.upsert({
      where: { code: 'P5_DIST_760' },
      create: { code: 'P5_DIST_760', cityCode: 'P5_CITY_79', name: 'Quận 1' },
      update: {},
    });
    await prisma.vcontractWard.upsert({
      where: { code: 'P5_WARD_26734' },
      create: { code: 'P5_WARD_26734', districtCode: 'P5_DIST_760', name: 'Phường Bến Thành' },
      update: {},
    });

    // Ensure active templates exist for all 3 contract types (SOURCING, PARTICIPATION, RETAIL).
    for (const tpl of [
      {
        type: 'SOURCING' as const,
        title: 'Hợp đồng Tìm nguồn P5 Full',
        content:
          'HỢP ĐỒNG TÌM NGUỒN {{contractNo}}\nBên mua: {{buyerName}} ({{buyerTaxId}})\nNhà cung cấp: {{supplierName}}\nSản phẩm: {{productName}} — Tổng tiền: {{totalAmount}} {{currency}}\n{{riskWarning}}',
      },
      {
        type: 'PARTICIPATION' as const,
        title: 'Hợp đồng Mua hộ P5 Full',
        content:
          'THỎA THUẬN MUA HỘ {{contractNo}}\nNgười tham gia: {{participantName}}\nLô: {{campaignName}} — {{units}} đơn vị — {{totalAmount}} VND\nHoàn sau {{returnAfterDays}} ngày + {{returnBonusPercent}}%\n{{riskWarning}}',
      },
      {
        type: 'RETAIL' as const,
        title: 'Thỏa thuận Bán giùm P5 Full',
        content:
          'THỎA THUẬN BÁN GIÙM {{contractNo}}\nĐiểm bán: {{storeName}} ({{retailerName}})\nSản phẩm: {{productName}} × {{quantity}}\n{{depositClause}}',
      },
    ]) {
      const active = await prisma.contractTemplate.findFirst({
        where: { type: tpl.type, isActive: true },
      });
      if (!active) {
        await prisma.contractTemplate.create({
          data: {
            type: tpl.type,
            version: 950_000 + Math.floor(Math.random() * 10_000),
            title: tpl.title,
            content: tpl.content,
            isActive: true,
          },
        });
      }
    }

    superAdmin1 = await createUser('sa1', 'Super Admin One', ['admin', 'admin_super']);
    superAdmin2 = await createUser('sa2', 'Super Admin Two', ['admin', 'admin_super']);
    financeAdmin = await createUser('fin', 'Finance Admin', ['admin', 'admin_finance']);
    opsAdmin = await createUser('ops', 'Ops Admin', ['admin', 'admin_ops']);
    sales = await createUser('sales', 'Lê Sales CVC', ['sales']);
    inspector = await createUser('insp', 'Phạm Inspector CVC', ['inspector']);
    buyer = await createUser('buyer', 'Nguyễn Văn Khách', ['buyer'], {
      withKyc: true,
      bankAccountNo: `190011${Date.now().toString().slice(-6)}`,
    });
    participant = await createUser('part', 'Hoàng Người Mua Hộ', ['participant'], {
      withKyc: true,
      bankAccountNo: `190022${Date.now().toString().slice(-6)}`,
    });
    retailer = await createUser('ret', 'Đặng Điểm Bán Giùm', ['retailer'], {
      withKyc: true,
      bankAccountNo: `190033${Date.now().toString().slice(-6)}`,
    });
    const supAcctNo = `190044${Date.now().toString().slice(-6)}`;
    supplierUser = await createUser('sup', 'Shenzhen Textile Co', ['supplier'], {
      withKyc: true,
      bankAccountNo: supAcctNo,
    });
    const supBank = await prisma.bankAccount.findFirstOrThrow({
      where: { userId: supplierUser.id },
    });
    supplierBankAccountId = supBank.id;

    const supplier = await prisma.supplier.create({
      data: {
        name: `${SUPPLIER_PREFIX}${Date.now()}`,
        status: 'ACTIVE',
        contactName: 'Shenzhen Textile Co',
        address: 'Guangzhou, China',
        contactPhone: '+8613800138000',
      },
    });
    supplierId = supplier.id;
    await prisma.supplierAccount.create({
      data: { userId: supplierUser.id, supplierId, isPrimary: true },
    });

    const category =
      (await prisma.category.findFirst()) ??
      (await prisma.category.create({
        data: { name: 'Gia dụng P5', slug: `gia-dung-p5-${Date.now()}` },
      }));
    const product = await prisma.product.create({
      data: {
        sku: `CVC-P5-${Date.now().toString(36).toUpperCase()}`,
        name: 'Bình giữ nhiệt Inox 304',
        categoryId: category.id,
        status: 'PUBLISHED',
        publishedAt: new Date(),
      },
    });
    productId = product.id;

    const store = await prisma.store.create({
      data: {
        code: `ST-P5-${Date.now().toString(36).slice(-4).toUpperCase()}`,
        name: 'Cửa hàng Bán Giùm Quận 1',
        ownerId: retailer.id,
        address: '88 Đồng Khởi, Quận 1',
      },
    });
    storeId = store.id;

    await settings.set('translate.provider', 'off', { sub: superAdmin1.id, role: 'admin' });
  });

  afterAll(async () => {
    delete process.env.DISABLE_SIMULATED_SIGN;
    switchableProvider.mode = 'manual';
    if (mockServer) {
      await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    }
    if (createdInvoiceIds.length > 0) {
      await prisma.invoice
        .deleteMany({ where: { id: { in: createdInvoiceIds } } })
        .catch(() => undefined);
    }
    if (createdContractIds.length > 0) {
      await prisma.contractSignature
        .deleteMany({ where: { contractId: { in: createdContractIds } } })
        .catch(() => undefined);
      await prisma.contractParty
        .deleteMany({ where: { contractId: { in: createdContractIds } } })
        .catch(() => undefined);
      await prisma.contractVersion
        .deleteMany({ where: { contractId: { in: createdContractIds } } })
        .catch(() => undefined);
      await prisma.contract
        .deleteMany({ where: { id: { in: createdContractIds } } })
        .catch(() => undefined);
    }
    await prisma.userRole
      .deleteMany({ where: { user: { email: { startsWith: EMAIL_PREFIX } } } })
      .catch(() => undefined);
    if (app) await app.close();
  });

  it('DoD #2: blocks simulated sign/automation endpoints outside test mode and advances Participation & RetailRegistration via real ContractProvider', async () => {
    switchableProvider.mode = 'manual';

    // 1) Simulation routes are hidden (404) when ENABLE_SIMULATION is off.
    expect(
      (await api().post('/api/v1/simulation/pump').set(auth(superAdmin1)).send({})).status,
    ).toBe(404);
    expect(
      (await api().post('/api/v1/simulation/campaigns/elapsed').set(auth(superAdmin1)).send({}))
        .status,
    ).toBe(404);

    // 2) Create an active Campaign + Participation (`PENDING_SIGN`) and RetailRegistration (`PENDING_SIGN`).
    const campaign = await prisma.campaign.create({
      data: {
        name: 'Lô Bình giữ nhiệt P5',
        createdById: superAdmin1.id,
        status: 'ACTIVE',
        stage: 'REGISTRATION',
        capacity: 100,
        costPrice: 100_000,
        retailPrice: 180_000,
        logisticsCost: 10_000,
        storageCost: 5_000,
        otherCost: 5_000,
        participantShareRate: 0.4,
        retailerShareRate: 0.3,
        cvcFeeRate: 0.2,
        depositRate: 1,
        returnAfterDays: 45,
        returnBonusRate: 0.03,
        deadline: new Date(Date.now() + 7 * 86_400_000),
        lines: {
          create: [{ productId, plannedQty: 100, unitPrice: 100_000 }],
        },
      },
    });
    createdCampaignIds.push(campaign.id);

    const joinRes = await api()
      .post(`/api/v1/campaigns/${campaign.id}/participations`)
      .set(auth(participant))
      .set('Idempotency-Key', randomUUID())
      .send({ amount: 500_000 });
    expect(joinRes.status).toBe(201);
    const joinedPartRow = await prisma.participation.findUniqueOrThrow({
      where: { campaignId_userId: { campaignId: campaign.id, userId: participant.id } },
    });
    const participationId = joinedPartRow.id;
    expect(joinedPartRow.status).toBe('PENDING_SIGN');

    const listing = await prisma.resaleListing.create({
      data: {
        productId,
        salePrice: 180_000,
        retailerShareAmount: 18_000,
        currency: 'VND',
        quantityRemaining: 50,
        isActive: true,
      },
    });
    createdListingIds.push(listing.id);

    const regRes = await api()
      .post('/api/v1/retail/registrations')
      .set(auth(retailer))
      .set('Idempotency-Key', randomUUID())
      .send({ listingId: listing.id, storeId, quantity: 5 });
    expect(regRes.status).toBe(201);
    const registrationId = regRes.body.id as string;

    const approvedReg = await api()
      .post(`/api/v1/admin/retail/registrations/${registrationId}/approve`)
      .set(auth(opsAdmin))
      .set('Idempotency-Key', randomUUID())
      .send({ note: 'Đủ điều kiện cửa hàng' });
    expect(approvedReg.status).toBe(200);
    expect(approvedReg.body.status).toBe('PENDING_SIGN');

    // 3) Disable test quick-sign shortcut (simulating production/staging runtime):
    //    1-click `/sign` MUST be rejected with 409 SIMULATED_SIGN_DISABLED!
    process.env.DISABLE_SIMULATED_SIGN = '1';
    try {
      const blockedPartSign = await api()
        .post(`/api/v1/participations/${participationId}/sign`)
        .set(auth(participant))
        .set('Idempotency-Key', randomUUID())
        .send({ method: 'OTP' });
      expect(blockedPartSign.status).toBe(409);
      expect(blockedPartSign.body.code).toBe('SIMULATED_SIGN_DISABLED');

      const blockedRetailSign = await api()
        .post(`/api/v1/retail/registrations/${registrationId}/sign`)
        .set(auth(retailer))
        .set('Idempotency-Key', randomUUID())
        .send({ method: 'OTP' });
      expect(blockedRetailSign.status).toBe(409);
      expect(blockedRetailSign.body.code).toBe('SIMULATED_SIGN_DISABLED');

      // 4) Walk Participation through REAL ContractProvider (`manual`):
      const partContractRes = await api()
        .post('/api/v1/admin/contracts/from-owner')
        .set(auth(sales))
        .send({ ownerType: 'participation', ownerId: participationId });
      expect(partContractRes.status).toBe(201);
      const partContractId = partContractRes.body.id as string;
      createdContractIds.push(partContractId);

      expect(
        (
          await api()
            .post(`/api/v1/admin/contracts/${partContractId}/send`)
            .set(auth(sales))
            .send({})
        ).status,
      ).toBe(200);

      const signedPartPdf = await uploadPdf(opsAdmin, 'general', 'signed-part');
      await api()
        .post(`/api/v1/admin/contracts/${partContractId}/signed-file`)
        .set(auth(opsAdmin))
        .send({ fileId: signedPartPdf.fileId });

      for (const p of partContractRes.body.parties as Array<{ id: string }>) {
        const conf = await api()
          .post(`/api/v1/admin/contracts/${partContractId}/parties/${p.id}/confirm`)
          .set(auth(opsAdmin))
          .send({ note: 'Đã kiểm tra chữ ký tay' });
        expect(conf.status).toBe(200);
      }

      const partContractAfter = await api()
        .get(`/api/v1/contracts/${partContractId}`)
        .set(auth(participant));
      expect(partContractAfter.body.status).toBe('SIGNED');

      // Participation automatically moved PENDING_SIGN -> PENDING_PAYMENT!
      const partAfter = await prisma.participation.findUniqueOrThrow({
        where: { id: participationId },
      });
      expect(partAfter.status).toBe('PENDING_PAYMENT');
      expect(partAfter.payDueAt).toBeTruthy();

      // Signed contract is locked: editing party after SIGNED returns 409 CONTRACT_TERMINAL.
      const editLocked = await api()
        .patch(
          `/api/v1/admin/contracts/${partContractId}/parties/${partContractRes.body.parties[0].id as string}`,
        )
        .set(auth(opsAdmin))
        .send({ displayName: 'Tamper Name' });
      expect(editLocked.status).toBe(409);
      expect(editLocked.body.code).toBe('CONTRACT_TERMINAL');

      // 5) Walk RetailRegistration through REAL ContractProvider (`manual`) -> ACTIVE!
      const retContractRes = await api()
        .post('/api/v1/admin/contracts/from-owner')
        .set(auth(sales))
        .send({ ownerType: 'retail_registration', ownerId: registrationId });
      expect(retContractRes.status).toBe(201);
      const retContractId = retContractRes.body.id as string;
      createdContractIds.push(retContractId);

      await api().post(`/api/v1/admin/contracts/${retContractId}/send`).set(auth(sales)).send({});
      const signedRetPdf = await uploadPdf(opsAdmin, 'general', 'signed-ret');
      await api()
        .post(`/api/v1/admin/contracts/${retContractId}/signed-file`)
        .set(auth(opsAdmin))
        .send({ fileId: signedRetPdf.fileId });
      for (const p of retContractRes.body.parties as Array<{ id: string }>) {
        await api()
          .post(`/api/v1/admin/contracts/${retContractId}/parties/${p.id}/confirm`)
          .set(auth(opsAdmin))
          .send({});
      }

      const regAfter = await prisma.retailRegistration.findUniqueOrThrow({
        where: { id: registrationId },
      });
      expect(regAfter.status).toBe('ACTIVE');
    } finally {
      delete process.env.DISABLE_SIMULATED_SIGN;
    }
  });

  it('DoD #1 & #3: executes complete Sourcing Order E2E flow across manual eKYC, 2-layer ReceivingAccount, manual foreign-supplier Contract, VietQR Payment + 6-item checklist, manual Translation, manual Shipping, manual Payout, manual E-Invoice & 100% Bank Reconciliation', async () => {
    switchableProvider.mode = 'manual';

    // A) Verify manual eKYC provider seam (P5.17).
    const kycSla = await api().get('/api/v1/me/kyc/sla').set(auth(buyer));
    expect(kycSla.status).toBe(200);
    expect(kycSla.body.provider).toBe('manual');
    expect(kycSla.body.manualReviewOnly).toBe(true);

    // B) Two-layer ReceivingAccount setup (P5.9): superAdmin1 proposes -> superAdmin2 approves.
    const bankAccNo = `007100${Date.now().toString().slice(-6)}`;
    const proposed = await api()
      .post('/api/v1/admin/receiving-accounts')
      .set(auth(superAdmin1))
      .send({
        bankName: 'Vietcombank',
        bankCode: 'VCB',
        bankBin: '970436',
        accountNo: bankAccNo,
        holderName: 'CONG TY TNHH CVC',
        purpose: 'DEPOSIT',
        isDefault: true,
        reason: 'Tài khoản nhận tiền đơn tìm nguồn P5 E2E',
      });
    expect(proposed.status).toBe(201);
    const changeId = proposed.body.changeRequest.id as string;

    // Self-approval by superAdmin1 is rejected (409).
    expect(
      (
        await api()
          .post(`/api/v1/admin/receiving-accounts/changes/${changeId}/approve`)
          .set(auth(superAdmin1))
          .send({})
      ).status,
    ).toBe(409);

    const approvedAcc = await api()
      .post(`/api/v1/admin/receiving-accounts/changes/${changeId}/approve`)
      .set(auth(superAdmin2))
      .send({ note: 'Đã đối chiếu hồ sơ ngân hàng' });
    expect(approvedAcc.status).toBe(200);
    receivingAccountId = approvedAcc.body.account.id as string;

    // C) Sourcing Order at CONTRACT stage with foreign supplier -> Manual Contract signing (P5.3–P5.7).
    const order = await prisma.order.create({
      data: {
        orderNo: `${ORDER_PREFIX}${Date.now().toString(36).toUpperCase()}`,
        buyerId: buyer.id,
        supplierId,
        status: 'CONTRACT',
        stageIndex: 2,
        totalAmount: 12_000_000,
        depositAmount: 12_000_000,
        currency: 'VND',
      },
    });
    const room = await prisma.dealRoom.create({
      data: {
        orderId: order.id,
        title: `Deal Room ${order.orderNo}`,
        supportOwnerId: sales.id,
        members: {
          create: [
            { userId: buyer.id, role: 'buyer' },
            { userId: supplierUser.id, role: 'supplier' },
            { userId: sales.id, role: 'sales' },
          ],
        },
      },
    });
    await prisma.lockedTerms.create({
      data: {
        orderId: order.id,
        lockedById: buyer.id,
        terms: {
          productName: 'Bình giữ nhiệt Inox 304',
          quantity: 200,
          price: { unitPrice: 60_000, quantity: 200 },
          deliveryTerms: 'FOB Shenzhen / Kho Quận 1',
        },
      },
    });
    await prisma.orderCustomerInfo.create({
      data: {
        orderId: order.id,
        orgType: 'PERSONAL',
        legalName: buyer.name,
        taxId: '0319887766',
        address: '100 Lê Lợi, Quận 1, TP.HCM',
      },
    });

    const createdContract = await api()
      .post('/api/v1/admin/contracts/from-owner')
      .set(auth(sales))
      .send({ ownerType: 'sourcing_order', ownerId: order.id });
    expect(createdContract.status).toBe(201);
    const contractId = createdContract.body.id as string;
    createdContractIds.push(contractId);
    expect(createdContract.body.hasDocument).toBe(true);

    const sentContract = await api()
      .post(`/api/v1/admin/contracts/${contractId}/send`)
      .set(auth(sales))
      .send({});
    expect(sentContract.status).toBe(200);
    expect(sentContract.body.status).toBe('PENDING_SIGNATURE');

    const signUrlRes = await api().get(`/api/v1/contracts/${contractId}/sign-url`).set(auth(buyer));
    expect(signUrlRes.status).toBe(200);
    expect(signUrlRes.body.driver).toBe('manual');
    expect(signUrlRes.body.instruction).toBeTruthy();

    // Foreign supplier wet-ink scan uploaded + ordered party confirmations -> SIGNED.
    const wetInkScan = await uploadPdf(opsAdmin, 'general', 'foreign-supplier-wet-ink');
    await api()
      .post(`/api/v1/admin/contracts/${contractId}/signed-file`)
      .set(auth(opsAdmin))
      .send({ fileId: wetInkScan.fileId, note: 'Bản scan song ngữ có đóng dấu xưởng Quảng Châu' });

    for (const p of createdContract.body.parties as Array<{ id: string }>) {
      const conf = await api()
        .post(`/api/v1/admin/contracts/${contractId}/parties/${p.id}/confirm`)
        .set(auth(opsAdmin))
        .send({ note: 'Đã kiểm tra chữ ký' });
      expect(conf.status).toBe(200);
    }

    const signedContract = await api().get(`/api/v1/contracts/${contractId}`).set(auth(buyer));
    expect(signedContract.body.status).toBe('SIGNED');
    const signedDl = await api()
      .get(`/api/v1/contracts/${contractId}/signed-file`)
      .set(auth(buyer));
    expect(signedDl.status).toBe(200);
    const downloadedBytes = Buffer.from(
      await (await fetch(signedDl.body.url as string)).arrayBuffer(),
    );
    expect(createHash('sha256').update(downloadedBytes).digest('hex')).toBe(wetInkScan.sha256);

    // Transition Order CONTRACT -> DEPOSIT (buyer owns this edge per D7).
    const toDeposit = await api()
      .post(`/api/v1/orders/${order.id}/transition`)
      .set(auth(buyer))
      .send({ to: 'DEPOSIT', reason: 'Hợp đồng đã ký đủ các bên' });
    expect(toDeposit.status).toBe(200);
    expect(toDeposit.body.status).toBe('DEPOSIT');

    // D) Manual Payment + VietQR + Proof Upload + 6-item Finance Approval -> Ledger (P5.10–P5.12).
    const paymentRes = await api()
      .post(`/api/v1/orders/${order.id}/payments`)
      .set(auth(buyer))
      .send({ kind: 'DEPOSIT' });
    expect(paymentRes.status).toBe(201);
    const paymentId = paymentRes.body.id as string;
    const payReference = paymentRes.body.referenceCode as string;
    expect(paymentRes.body.receivingAccount.id).toBe(receivingAccountId);
    expect(paymentRes.body.requiresProof).toBe(true);
    expect(paymentRes.body.canMarkPaid).toBe(false);

    const qrRes = await api().get(`/api/v1/payments/${paymentId}/qr?format=json`).set(auth(buyer));
    expect(qrRes.status).toBe(200);
    expect(qrRes.body.vietQr.payload).toContain(payReference);

    const payProofFileId = await uploadProofPng(buyer, 'payment_proof', 11);
    const payTxRef = `VCB-IN-${Date.now()}`;
    const submitProof = await api()
      .post(`/api/v1/payments/${paymentId}/proofs`)
      .set(auth(buyer))
      .send({
        fileObjectIds: [payProofFileId],
        amount: 12_000_000,
        transferredAt: new Date().toISOString(),
        senderBank: 'Techcombank',
        senderName: buyer.name,
        transactionRef: payTxRef,
      });
    expect(submitProof.status).toBe(200);
    expect(submitProof.body.status).toBe('PROOF_SUBMITTED');

    const approvePay = await api()
      .post(`/api/v1/admin/payments/${paymentId}/approve`)
      .set(auth(financeAdmin))
      .send({
        receivedAmount: 12_000_000,
        checklist: {
          correctReceivingAccount: true,
          correctAmount: true,
          correctReference: true,
          validTransferTime: true,
          uniqueProofImage: true,
          settledInBankStatement: true,
        },
        note: 'Khớp sao kê Vietcombank',
      });
    expect(approvePay.status).toBe(200);
    expect(approvePay.body.payment.status).toBe('APPROVED');
    expect(approvePay.body.ledgerTransactionId).toBeTruthy();

    // E) Deal Room manual translation (P5.22) + Production + QC + Manual Shipping (P5.21).
    const chatMsg = await api()
      .post(`/api/v1/deal-rooms/${room.id}/messages`)
      .set(auth(supplierUser))
      .send({ body: '货物已生产完毕，准备发往河内仓库' });
    expect(chatMsg.status).toBe(201);

    // J3.1: Sales may translate only during a support call from the supplier.
    const support = `/api/v1/deal-rooms/${room.id}/support`;
    const call = await api()
      .post(support)
      .set(auth(supplierUser))
      .send({ requestKey: randomUUID() })
      .expect(201);
    const path = support + '/' + call.body.callId;
    await api()
      .post(path + '/join')
      .set(auth(sales))
      .expect(201);
    const manualTrans = await api()
      .put(`/api/v1/messages/${chatMsg.body.id as string}/translations/vi`)
      .set(auth(sales))
      .send({ text: 'Hàng đã sản xuất xong, chuẩn bị gửi về kho Hà Nội' });
    expect(manualTrans.status).toBe(200);
    expect(manualTrans.body.label).toBe(`Bản dịch do ${sales.name} nhập`);
    await api()
      .post(path + '/leave')
      .set(auth(sales))
      .expect(201);

    expect(
      (
        await api()
          .post(`/api/v1/orders/${order.id}/transition`)
          .set(auth(opsAdmin))
          .send({ to: 'PRODUCTION' })
      ).status,
    ).toBe(200);

    const prodReady = await api()
      .post(`/api/v1/orders/${order.id}/ready`)
      .set(auth(supplierUser))
      .send({ note: 'Đã đóng gói đủ 200 bình' });
    expect(prodReady.status).toBe(200);

    await prisma.qcReport.create({
      data: {
        orderId: order.id,
        passed: true,
        checkedById: inspector.id,
        note: 'QC đạt 100%',
      },
    });
    expect(
      (
        await api()
          .post(`/api/v1/orders/${order.id}/transition`)
          .set(auth(inspector))
          .send({ to: 'FINAL_PAYMENT' })
      ).status,
    ).toBe(200);
    expect(
      (
        await api()
          .post(`/api/v1/orders/${order.id}/transition`)
          .set(auth(opsAdmin))
          .send({ to: 'SHIPPING' })
      ).status,
    ).toBe(200);

    const shipProofId = await uploadProofPng(supplierUser, 'shipping_proof', 22);
    const shipment = await api()
      .post(`/api/v1/orders/${order.id}/shipments`)
      .set(auth(supplierUser))
      .send({
        carrier: 'Viettel Post',
        trackingNo: 'VTP55667788',
        proofFileObjectId: shipProofId,
      });
    expect(shipment.status).toBe(201);
    expect(shipment.body.trackingUrl).toContain('VTP55667788');

    await api()
      .post(`/api/v1/shipments/${shipment.body.id as string}/stops`)
      .set(auth(sales))
      .send({ type: 'DELIVERED', description: 'Đã giao hàng tại Quận 1' });

    const receivedOrder = await api()
      .post(`/api/v1/orders/${order.id}/confirm-receipt`)
      .set(auth(buyer))
      .send({ note: 'Hàng đẹp đúng mẫu' });
    expect(receivedOrder.status).toBe(200);
    expect(receivedOrder.body.status).toBe('RECEIVED');

    // F) Manual Supplier Payout (P5.13) + Manual E-Invoice (P5.20) + Bank Statement Reconciliation (P5.15).
    const payoutRes = await api().post('/api/v1/admin/payouts').set(auth(financeAdmin)).send({
      payeeType: 'supplier',
      payeeId: supplierId,
      bankAccountId: supplierBankAccountId,
      amount: 10_000_000,
      currency: 'VND',
      purposeType: 'order',
      purposeId: order.id,
      reason: 'Thanh toán tiền hàng đợt 1 cho NCC',
    });
    expect(payoutRes.status).toBe(201);
    const payoutId = payoutRes.body.id as string;
    const payoutReference = payoutRes.body.referenceCode as string;

    expect(
      (
        await api()
          .post(`/api/v1/admin/payouts/${payoutId}/approve`)
          .set(auth(financeAdmin))
          .send({})
      ).status,
    ).toBe(200);

    const payoutProofId = await uploadProofPng(financeAdmin, 'payout_proof', 33);
    const payoutTxRef = `VCB-OUT-${Date.now()}`;
    const markedPaid = await api()
      .post(`/api/v1/admin/payouts/${payoutId}/mark-paid`)
      .set(auth(financeAdmin))
      .send({
        fileObjectId: payoutProofId,
        transactionRef: payoutTxRef,
      });
    expect(markedPaid.status).toBe(200);
    expect(markedPaid.body.status).toBe('COMPLETED');

    const supConfirm = await api()
      .post(`/api/v1/payouts/${payoutId}/confirm-received`)
      .set(auth(supplierUser))
      .send({ note: 'Factory received payment' });
    expect(supConfirm.status).toBe(200);
    expect(supConfirm.body.confirmedAt).toBeTruthy();

    // Issue manual e-invoice for CVC service fee on the collected payment.
    const invoicePdf = await uploadPdf(financeAdmin, 'invoice_doc', 'fee-invoice');
    const invoiceRes = await api()
      .post('/api/v1/admin/invoices')
      .set(auth(financeAdmin))
      .send({
        serialNo: `1C26F${Date.now().toString().slice(-2)}`,
        externalInvoiceNo: `99${Math.floor(100000 + Math.random() * 899999)}`,
        lookupCode: `F5-LOOKUP-${Date.now().toString(36)}`,
        lookupUrl: 'https://sinvoice.example.vn/lookup',
        buyerName: buyer.name,
        buyerTaxCode: '0319887766',
        paymentId,
        amount: 2_000_000,
        currency: 'VND',
        pdfFileObjectId: invoicePdf.fileId,
      });
    expect(invoiceRes.status).toBe(201);
    createdInvoiceIds.push(invoiceRes.body.id as string);

    // Import CSV bank statement matching BOTH inbound payment & outbound supplier payout!
    const todayIso = new Date().toISOString().slice(0, 10);
    const csv = [
      'date,description,amount,reference',
      `${todayIso},Khach chuyen khoan ${payReference},12000000,${payReference}`,
      `${todayIso},Chi tra NCC ${payoutReference},-10000000,${payoutReference}`,
    ].join('\n');

    const importedStmt = await api()
      .post('/api/v1/admin/bank-statements')
      .set(auth(financeAdmin))
      .send({
        fileName: `vcb-${Date.now()}.csv`,
        content: csv,
        encoding: 'utf8',
      });
    expect(importedStmt.status).toBe(201);

    const reconRun = await api()
      .post('/api/v1/admin/reconciliation/runs')
      .set(auth(financeAdmin))
      .send({
        importId: importedStmt.body.id,
      });
    expect(reconRun.status).toBe(201);
    expect(reconRun.body.summary.matched).toBeGreaterThanOrEqual(2);

    // Verify 100% money conservation across ledger & wallets!
    const check = await conservation.run({ source: 'manual' });
    expect(check.status).toBe('OK');
    expect(check.ledger.balanced).toBe(true);
  });

  it('DoD #1 & #4: handles vContract mock E2E + isolates 3rd-party timeouts, 503s, circuit breaker & SMTP outages without hanging orders or money', async () => {
    switchableProvider.mode = 'vcontract';
    vcontractClient.clearToken();

    // Create a domestic supplier so vContract flow can also run end-to-end.
    const vnSupplierUser = await createUser('vnsup', 'Công ty Dệt May Việt', ['supplier'], {
      withKyc: true,
    });
    const vnSupplier = await prisma.supplier.create({
      data: { name: `${SUPPLIER_PREFIX}VN-${Date.now()}`, status: 'ACTIVE' },
    });
    await prisma.supplierAccount.create({
      data: { userId: vnSupplierUser.id, supplierId: vnSupplier.id, isPrimary: true },
    });

    // Use a Participation contract (domestic buyer + CVC) for clean vContract wire testing.
    const campaign = await prisma.campaign.create({
      data: {
        name: 'Lô Thử vContract Fault & Mock',
        createdById: superAdmin1.id,
        status: 'ACTIVE',
        stage: 'REGISTRATION',
        capacity: 50,
        costPrice: 200_000,
        retailPrice: 320_000,
        logisticsCost: 10_000,
        storageCost: 5_000,
        otherCost: 5_000,
        participantShareRate: 0.4,
        retailerShareRate: 0.3,
        cvcFeeRate: 0.2,
        depositRate: 1,
        returnAfterDays: 45,
        returnBonusRate: 0.03,
        deadline: new Date(Date.now() + 7 * 86_400_000),
        lines: { create: [{ productId, plannedQty: 50, unitPrice: 200_000 }] },
      },
    });
    createdCampaignIds.push(campaign.id);

    const join = await api()
      .post(`/api/v1/campaigns/${campaign.id}/participations`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({ amount: 400_000 });
    expect(join.status).toBe(201);
    const joinedSlot = await prisma.participation.findUniqueOrThrow({
      where: { campaignId_userId: { campaignId: campaign.id, userId: buyer.id } },
    });
    const participationId = joinedSlot.id;

    const draftRes = await api()
      .post('/api/v1/admin/contracts/from-owner')
      .set(auth(sales))
      .send({ ownerType: 'participation', ownerId: participationId });
    expect(draftRes.status).toBe(201);
    const contractId = draftRes.body.id as string;
    createdContractIds.push(contractId);

    // 1) FAULT: vContract times out -> send fails fast, Contract stays DRAFT & Participation stays PENDING_SIGN!
    mockMode = 'timeout';
    const timeoutRes = await api()
      .post(`/api/v1/admin/contracts/${contractId}/send`)
      .set(auth(sales))
      .send({});
    expect(timeoutRes.status).toBe(400);
    expect(String(timeoutRes.body.code)).toMatch(/VCONTRACT_(NETWORK|CIRCUIT_OPEN)/);

    const afterTimeout = await prisma.contract.findUniqueOrThrow({ where: { id: contractId } });
    expect(afterTimeout.status).toBe('DRAFT');
    const slotAfterTimeout = await prisma.participation.findUniqueOrThrow({
      where: { id: participationId },
    });
    expect(slotAfterTimeout.status).toBe('PENDING_SIGN');

    // Wait for short circuit-breaker window (1.5s) to reset, then switch mock vContract to healthy!
    await new Promise((r) => setTimeout(r, 1600));
    mockMode = 'healthy';
    capturedInputContracts.length = 0;

    // 2) RECOVERY: retry send over real HTTP mock vContract -> login + upload + input-contract (`isSendSms: false`)!
    const sentOk = await api()
      .post(`/api/v1/admin/contracts/${contractId}/send`)
      .set(auth(sales))
      .send({});
    expect(sentOk.status).toBe(200);
    expect(sentOk.body.status).toBe('PENDING_SIGNATURE');
    expect(sentOk.body.provider).toBe('vcontract');
    expect(capturedInputContracts.length).toBe(1);
    const contractList = capturedInputContracts[0].contractList as Array<Record<string, unknown>>;
    expect(contractList[0].isSendSms).toBe(false);

    // 3) Receive MOIT_DONE callback -> Contract becomes SIGNED, Participation advances to PENDING_PAYMENT,
    //    and syncSignedFile stores the signed PDF in cvc-private!
    const sentRow = await prisma.contract.findUniqueOrThrow({ where: { id: contractId } });
    const cbRes = await api()
      .post('/api/v1/webhooks/vcontract/contract-result')
      .set({ Authorization: `Bearer ${CALLBACK_TOKEN}` })
      .send({
        type: 'PROCESS_NOTI',
        status: 'MOIT_DONE',
        requestCode: sentRow.providerRequestCode,
        contractCode: sentRow.providerContractCode,
        timestamp: new Date().toISOString(),
      });
    expect(cbRes.status).toBe(200);

    await contractsService.syncSignedFile(contractId);
    const signedContract = await prisma.contract.findUniqueOrThrow({ where: { id: contractId } });
    expect(signedContract.status).toBe('SIGNED');
    expect(signedContract.signedFileObjectId).toBeTruthy();

    const slotAfterSign = await prisma.participation.findUniqueOrThrow({
      where: { id: participationId },
    });
    expect(slotAfterSign.status).toBe('PENDING_PAYMENT');

    // 4) FAULT: Cancel a contract while vContract returns HTTP 503 -> local cancel STILL wins (never hangs)!
    const cancelDraft = await prisma.contract.create({
      data: {
        ownerType: 'p5_fault_test',
        ownerId: `fault-${Date.now()}`,
        templateId: signedContract.templateId,
        templateVersion: signedContract.templateVersion,
        status: 'PENDING_SIGNATURE',
        provider: 'vcontract',
        providerRequestCode: `REQ-503-${Date.now()}`,
        providerContractCode: `CT-503-${Date.now()}`,
        valueAmount: 500_000,
      },
    });
    createdContractIds.push(cancelDraft.id);
    mockMode = 'error_503';

    const cancelledWhileDown = await api()
      .post(`/api/v1/admin/contracts/${cancelDraft.id}/cancel`)
      .set(auth(opsAdmin))
      .send({ reason: 'Hủy khi vContract đang bảo trì 503' });
    expect(cancelledWhileDown.status).toBe(200);
    expect(cancelledWhileDown.body.status).toBe('CANCELLED');
    mockMode = 'healthy';

    // 5) FAULT: SMTP outage during Payment approval MUST NOT roll back money/ledger or hang Participation!
    // Ensure an active PURCHASE receiving account exists via two-layer approval.
    const purchaseAccNo = `007200${Date.now().toString().slice(-6)}`;
    const proposedPurchase = await api()
      .post('/api/v1/admin/receiving-accounts')
      .set(auth(superAdmin1))
      .send({
        bankName: 'Vietcombank',
        bankCode: 'VCB',
        bankBin: '970436',
        accountNo: purchaseAccNo,
        holderName: 'CONG TY TNHH CVC',
        purpose: 'PURCHASE',
        isDefault: true,
        reason: 'Tài khoản nhận tiền mua hộ P5 E2E',
      });
    if (proposedPurchase.status === 201) {
      await api()
        .post(
          `/api/v1/admin/receiving-accounts/changes/${proposedPurchase.body.changeRequest.id as string}/approve`,
        )
        .set(auth(superAdmin2))
        .send({ note: 'Duyệt TK mua hộ' });
    }

    const payReq2 = await api()
      .post(`/api/v1/participations/${participationId}/pay`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({});
    expect([200, 201]).toContain(payReq2.status);

    const slotProofFileId = await uploadProofPng(buyer, 'payment_proof', 77);
    const submittedSlotProof = await api()
      .post(`/api/v1/participations/${participationId}/proof`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({
        fileObjectId: slotProofFileId,
        amount: 400_000,
        transferredAt: new Date().toISOString(),
        senderBank: 'Vietcombank',
        transactionRef: `VCB-PART-${Date.now()}`,
      });
    expect([200, 201]).toContain(submittedSlotProof.status);

    // Inject SMTP failure on EmailProvider.send while finance approves the slot payment!
    const smtpSpy = jest
      .spyOn(emailProvider, 'send')
      .mockRejectedValueOnce(new Error('SMTP 421 Service temporarily unavailable'));

    const approvedUnderSmtpFault = await api()
      .post(`/api/v1/admin/participations/${participationId}/approve`)
      .set(auth(financeAdmin))
      .set('Idempotency-Key', randomUUID())
      .send({ receivedAmount: 400_000, note: 'Duyệt khi SMTP chập chờn' });
    expect(approvedUnderSmtpFault.status).toBe(200);
    expect(approvedUnderSmtpFault.body.status).toBe('ACTIVE');

    // Wait briefly for worker/in-process queue attempt and verify ledger conservation stays OK!
    await new Promise((r) => setTimeout(r, 500));
    smtpSpy.mockRestore();

    const finalConservation = await conservation.run({ source: 'manual' });
    expect(finalConservation.status).toBe('OK');
    expect(finalConservation.ledger.balanced).toBe(true);

    // Verify Mailpit remained reachable after fault recovery.
    const mailpitHealth = await fetch(`${MAILPIT_URL}/api/v1/info`);
    expect(mailpitHealth.ok).toBe(true);
  });
});
