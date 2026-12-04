import { createHash, randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Contract, ContractStatus } from '@prisma/client';
import request from 'supertest';

import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';
import type {
  ContractProvider,
  ContractProviderDriver,
  ContractProviderRef,
  ContractSubmitInput,
  ContractSubmitResult,
  ProviderSignedFile,
  ProviderSignLink,
  ProviderStatusResult,
} from './contract-provider.types';
import { CONTRACT_PROVIDER } from './contract-provider.types';
import { ContractsService } from './contracts.service';

// P5.3 integration — manual driver end-to-end, callback token/idempotency,
// late callback, reconcile after a lost callback and duplicate contractCode.
// RUN_DB_TESTS=1 required (real MySQL/Redis/SeaweedFS from the dev stack).
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

jest.setTimeout(60_000);

const EMAIL_PREFIX = 'p5c-test-';
const TEMPLATE_PREFIX = 'P5C Template ';
const CODE_PREFIX = 'P5C-';
const CALLBACK_TOKEN = 'p5c-callback-token';

class FakeContractProvider implements ContractProvider {
  driver: ContractProviderDriver = 'manual';

  isConfigured(): boolean {
    return true;
  }

  async submit(input: ContractSubmitInput): Promise<ContractSubmitResult> {
    return {
      requestCode: input.requestCode,
      contractCode: input.contractCode,
      accepted: true,
      raw: { fake: true },
    };
  }

  async startSigning(_ref: ContractProviderRef): Promise<void> {
    // manual driver: no remote action
  }

  async getStatus(ref: ContractProviderRef): Promise<ProviderStatusResult> {
    if (ref.contractCode.startsWith(CODE_PREFIX)) {
      return { status: 'FINISHED', providerStatus: 'FINISHED' };
    }
    return { status: 'UNKNOWN' };
  }

  async getSignLink(
    _ref: ContractProviderRef & { documentNumber: string },
  ): Promise<ProviderSignLink> {
    return { instruction: 'manual' };
  }

  async downloadSigned(_ref: ContractProviderRef): Promise<ProviderSignedFile | null> {
    return null;
  }

  async cancel(_ref: ContractProviderRef & { reason?: string }): Promise<void> {
    // local only
  }

  async delete(_ref: ContractProviderRef): Promise<void> {
    // local only
  }
}

let app: INestApplication;
let prisma: PrismaService;
let tokens: TokenService;
let contracts: ContractsService;
let fakeProvider: FakeContractProvider;
let templateId: string;

interface TestUser {
  id: string;
  email: string;
  accessToken: string;
}

let admin: TestUser;
let buyer: TestUser;
let outsider: TestUser;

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
  const rows = await prisma.contract.findMany({
    where: {
      OR: [
        { ownerType: 'p5c_test' },
        { providerRef: { startsWith: CODE_PREFIX } },
        { providerContractCode: { startsWith: CODE_PREFIX } },
        { providerRequestCode: { startsWith: CODE_PREFIX } },
      ],
    },
    select: { id: true },
  });
  const ids = rows.map((row) => row.id);
  if (ids.length > 0) {
    await prisma.providerEvent.deleteMany({
      where: {
        OR: [
          { contractCode: { startsWith: CODE_PREFIX } },
          { requestCode: { startsWith: CODE_PREFIX } },
        ],
      },
    });
    await prisma.fileObject.deleteMany({ where: { ownerType: 'contract', ownerId: { in: ids } } });
    await prisma.contractSignature.deleteMany({ where: { contractId: { in: ids } } });
    await prisma.contractParty.deleteMany({ where: { contractId: { in: ids } } });
    await prisma.contract.deleteMany({ where: { id: { in: ids } } });
  }
  await prisma.user.deleteMany({ where: { email: { startsWith: EMAIL_PREFIX } } });
}

async function createContract(input: {
  status: ContractStatus;
  provider?: string;
  providerRef?: string | null;
  providerRequestCode?: string | null;
  providerContractCode?: string | null;
  documentFileKey?: string | null;
  lastSyncedAt?: Date | null;
  valueAmount?: number;
  expiresAt?: Date | null;
  reminderCount?: number;
  lastReminderAt?: Date | null;
  parties?: Array<{
    role: string;
    displayName: string;
    userId?: string;
    documentNumber?: string;
    contactEmail?: string;
    signOrder?: number;
  }>;
}): Promise<Contract & { parties: Array<{ id: string; role: string }> }> {
  return prisma.contract.create({
    data: {
      ownerType: 'p5c_test',
      ownerId: `${CODE_PREFIX}${Date.now().toString(36)}`,
      templateId,
      templateVersion: 1,
      status: input.status,
      provider: input.provider ?? 'manual',
      providerRef: input.providerRef ?? null,
      providerRequestCode: input.providerRequestCode ?? null,
      providerContractCode: input.providerContractCode ?? null,
      providerStatus: input.provider ? 'PROCESSING' : null,
      documentFileKey: input.documentFileKey ?? null,
      documentFileHash: input.documentFileKey ? 'a'.repeat(64) : null,
      lastSyncedAt: input.lastSyncedAt ?? null,
      valueAmount: input.valueAmount ?? 1_000_000,
      expiresAt: input.expiresAt ?? null,
      reminderCount: input.reminderCount ?? 0,
      lastReminderAt: input.lastReminderAt ?? null,
      parties: {
        create: input.parties ?? [
          { role: 'buyer', displayName: 'P5C Buyer', userId: buyer.id, signOrder: 1 },
          { role: 'cvc', displayName: 'Công ty TNHH CVC', signOrder: 2 },
        ],
      },
    },
    include: { parties: { select: { id: true, role: true } } },
  });
}

function auth(user: TestUser): { Authorization: string } {
  return { Authorization: `Bearer ${user.accessToken}` };
}

describeDb('Contracts (P5.3)', () => {
  beforeAll(async () => {
    // ConfigModule.forRoot() runs when AppModule is evaluated, so the test
    // token must be in process.env *before* this dynamic import.
    process.env.VCONTRACT_CALLBACK_TOKEN = CALLBACK_TOKEN;
    const { AppModule } = await import('../app.module');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONTRACT_PROVIDER)
      .useValue((fakeProvider = new FakeContractProvider()))
      .compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();
    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);
    contracts = app.get(ContractsService);

    await cleanup();
    admin = await createUser(['admin', 'admin_ops']);
    buyer = await createUser(['buyer']);
    outsider = await createUser(['buyer']);

    const template = await prisma.contractTemplate.create({
      data: {
        type: 'SOURCING',
        version: 900_000 + Math.floor(Math.random() * 90_000),
        title: `${TEMPLATE_PREFIX}${Date.now()}`,
        content: 'Hợp đồng P5C {{contractNo}}',
      },
    });
    templateId = template.id;
  });

  afterAll(async () => {
    if (!prisma) return;
    if (fakeProvider) fakeProvider.driver = 'manual';
    await cleanup();
    await prisma.contractTemplate.deleteMany({ where: { title: { startsWith: TEMPLATE_PREFIX } } });
    if (app) await app.close();
  });

  beforeEach(() => {
    fakeProvider.driver = 'manual';
  });

  it('runs the manual driver from send to signed', async () => {
    const contract = await createContract({
      status: 'DRAFT',
      documentFileKey: 'contracts/p5c/manual.pdf',
    });

    const sent = await request(app.getHttpServer())
      .post(`/api/v1/admin/contracts/${contract.id}/send`)
      .set(auth(admin))
      .send({});
    expect(sent.status).toBe(200);
    expect(sent.body.status).toBe('PENDING_SIGNATURE');
    expect(sent.body.provider).toBe('manual');
    expect(sent.body.providerContractCode).toBeTruthy();

    const hidden = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${contract.id}`)
      .set(auth(outsider));
    expect(hidden.status).toBe(404);

    const mine = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${contract.id}`)
      .set(auth(buyer));
    expect(mine.status).toBe(200);
    expect(mine.body.status).toBe('PENDING_SIGNATURE');

    const signedFile = await prisma.fileObject.create({
      data: {
        ownerType: 'contract',
        ownerId: contract.id,
        bucket: 'cvc-private',
        s3Key: 'contracts/p5c/signed.pdf',
        purpose: 'contract_signed',
        declaredMime: 'application/pdf',
        detectedMime: 'application/pdf',
        sizeBytes: 128,
        status: 'READY',
        scanStatus: 'CLEAN',
        sha256: createHash('sha256').update('signed').digest('hex'),
      },
    });

    const attached = await request(app.getHttpServer())
      .post(`/api/v1/admin/contracts/${contract.id}/signed-file`)
      .set(auth(admin))
      .send({ fileId: signedFile.id });
    expect(attached.status).toBe(200);
    expect(attached.body.status).toBe('PENDING_SIGNATURE');

    const buyerParty = contract.parties.find((party) => party.role === 'buyer');
    const cvcParty = contract.parties.find((party) => party.role === 'cvc');
    expect(buyerParty).toBeTruthy();

    const first = await request(app.getHttpServer())
      .post(`/api/v1/admin/contracts/${contract.id}/parties/${buyerParty?.id}/confirm`)
      .set(auth(admin))
      .send({ note: 'buyer signed' });
    expect(first.status).toBe(200);
    expect(first.body.status).toBe('PARTIALLY_SIGNED');

    const second = await request(app.getHttpServer())
      .post(`/api/v1/admin/contracts/${contract.id}/parties/${cvcParty?.id}/confirm`)
      .set(auth(admin))
      .send({});
    expect(second.status).toBe(200);
    expect(second.body.status).toBe('SIGNED');

    const download = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${contract.id}/signed-file`)
      .set(auth(buyer));
    expect(download.status).toBe(200);
    expect(download.body.url).toContain('http');
  });

  it('rejects a callback with the wrong token', async () => {
    const contract = await createContract({
      status: 'PENDING_SIGNATURE',
      provider: 'vcontract',
      providerRequestCode: `${CODE_PREFIX}REQ-BAD`,
      providerContractCode: `${CODE_PREFIX}CT-BAD`,
    });

    const response = await request(app.getHttpServer())
      .post('/api/v1/webhooks/vcontract/contract-result')
      .set({ Authorization: 'Bearer wrong-token' })
      .send({
        type: 'PROCESS_NOTI',
        status: 'MOIT_DONE',
        requestCode: contract.providerRequestCode,
        contractCode: contract.providerContractCode,
      });

    expect(response.status).toBe(401);
    const after = await prisma.contract.findUnique({ where: { id: contract.id } });
    expect(after?.status).toBe('PENDING_SIGNATURE');
  });

  it('applies a valid callback once and ignores duplicate/late deliveries', async () => {
    const contract = await createContract({
      status: 'PENDING_SIGNATURE',
      provider: 'vcontract',
      providerRequestCode: `${CODE_PREFIX}REQ-OK`,
      providerContractCode: `${CODE_PREFIX}CT-OK`,
    });
    const body = {
      type: 'PROCESS_NOTI',
      status: 'MOIT_DONE',
      requestCode: contract.providerRequestCode,
      contractCode: contract.providerContractCode,
      timestamp: new Date().toISOString(),
    };

    const first = await request(app.getHttpServer())
      .post('/api/v1/webhooks/vcontract/contract-result')
      .set({ Authorization: `Bearer ${CALLBACK_TOKEN}` })
      .send(body);
    expect(first.status).toBe(200);
    const signed = await prisma.contract.findUnique({ where: { id: contract.id } });
    expect(signed?.status).toBe('SIGNED');
    expect(signed?.signedAt).toBeTruthy();

    const duplicate = await request(app.getHttpServer())
      .post('/api/v1/webhooks/vcontract/contract-result')
      .set({ Authorization: `Bearer ${CALLBACK_TOKEN}` })
      .send(body);
    expect(duplicate.status).toBe(200);
    const events = await prisma.providerEvent.count({
      where: { contractCode: contract.providerContractCode },
    });
    expect(events).toBe(1);

    // A late "party signed" must not reopen a terminal contract.
    const late = await request(app.getHttpServer())
      .post('/api/v1/webhooks/vcontract/contract-result')
      .set({ Authorization: `Bearer ${CALLBACK_TOKEN}` })
      .send({
        type: 'PROCESS_NOTI',
        status: 'CUSTOMER_SIGNED',
        requestCode: contract.providerRequestCode,
        contractCode: contract.providerContractCode,
        timestamp: new Date().toISOString(),
      });
    expect(late.status).toBe(200);
    const stillSigned = await prisma.contract.findUnique({ where: { id: contract.id } });
    expect(stillSigned?.status).toBe('SIGNED');
  });

  it('recovers a lost callback through the reconcile job', async () => {
    const contract = await createContract({
      status: 'PENDING_SIGNATURE',
      provider: 'vcontract',
      providerRequestCode: `${CODE_PREFIX}REQ-REC`,
      providerContractCode: `${CODE_PREFIX}CT-REC`,
      lastSyncedAt: new Date(Date.now() - 10 * 60_000),
    });
    fakeProvider.driver = 'vcontract';

    const result = await contracts.reconcilePending();
    expect(result.driver).toBe('vcontract');
    expect(result.updated).toBeGreaterThanOrEqual(1);

    const after = await prisma.contract.findUnique({ where: { id: contract.id } });
    expect(after?.status).toBe('SIGNED');
    expect(after?.lastSyncedAt).toBeTruthy();
  });

  it('never reuses a providerContractCode already taken by another contract', async () => {
    const duplicateRef = `${CODE_PREFIX}DUP-${Date.now().toString(36)}`;
    // A previous contract already holds this code at the provider.
    await createContract({
      status: 'SIGNED',
      providerContractCode: duplicateRef,
      documentFileKey: null,
    });
    const draft = await createContract({
      status: 'DRAFT',
      providerRef: duplicateRef,
      documentFileKey: 'contracts/p5c/first.pdf',
    });

    const sent = await request(app.getHttpServer())
      .post(`/api/v1/admin/contracts/${draft.id}/send`)
      .set(auth(admin))
      .send({});

    expect(sent.status).toBe(200);
    expect(sent.body.providerContractCode).not.toBe(duplicateRef);
    expect(sent.body.providerContractCode).toMatch(/^CVC-SRC-/);
  });

  // ---- P5.4 rendered documents -------------------------------------------

  it('renders an unsigned PDF from the template and keeps every version', async () => {
    const contract = await createContract({ status: 'DRAFT' });

    const rendered = await request(app.getHttpServer())
      .post(`/api/v1/admin/contracts/${contract.id}/render`)
      .set(auth(admin))
      .send({});
    expect(rendered.status).toBe(200);
    expect(rendered.body.renderedVersion).toBe(1);

    const versions = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${contract.id}/versions`)
      .set(auth(buyer));
    expect(versions.status).toBe(200);
    expect(versions.body.currentVersion).toBe(1);
    expect(versions.body.items).toHaveLength(1);
    expect(versions.body.items[0].hasPdf).toBe(true);

    const outsiderView = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${contract.id}/versions`)
      .set(auth(outsider));
    expect(outsiderView.status).toBe(404);

    const link = await request(app.getHttpServer())
      .get(`/api/v1/contracts/${contract.id}/versions/1/document`)
      .set(auth(buyer));
    expect(link.status).toBe(200);
    expect(link.body.url).toContain('http');

    const stored = await prisma.contractVersion.findUnique({
      where: { contractId_version: { contractId: contract.id, version: 1 } },
      select: { pdfFileHash: true, pdfSizeBytes: true },
    });
    expect(stored?.pdfFileHash).toMatch(/^[a-f0-9]{64}$/);
    expect(stored?.pdfSizeBytes).toBeGreaterThan(1_000);
  });

  it('auto-renders before send when the draft has no attached PDF', async () => {
    const contract = await createContract({ status: 'DRAFT' });
    const sent = await request(app.getHttpServer())
      .post(`/api/v1/admin/contracts/${contract.id}/send`)
      .set(auth(admin))
      .send({});
    expect(sent.status).toBe(200);
    expect(sent.body.status).toBe('PENDING_SIGNATURE');
    const stored = await prisma.contract.findUnique({
      where: { id: contract.id },
      select: { documentFileKey: true, documentVersion: true },
    });
    expect(stored?.documentFileKey).toContain(`contracts/${contract.id}/`);
    expect(stored?.documentVersion).toBe(1);
  });

  // ---- P5.5 multi-party signing, expiry and rejection ---------------------

  it('blocks a later signer until every earlier party signed', async () => {
    const contract = await createContract({
      status: 'DRAFT',
      parties: [
        {
          role: 'buyer',
          displayName: 'P5C Buyer',
          userId: buyer.id,
          documentNumber: '012345678901',
          signOrder: 1,
        },
        {
          role: 'supplier',
          displayName: 'P5C Supplier',
          contactEmail: 'p5c@example.com',
          signOrder: 2,
        },
        { role: 'cvc', displayName: 'Công ty TNHH CVC', signOrder: 3 },
      ],
    });
    const sent = await request(app.getHttpServer())
      .post(`/api/v1/admin/contracts/${contract.id}/send`)
      .set(auth(admin))
      .send({});
    expect(sent.status).toBe(200);

    const supplier = contract.parties.find((party) => party.role === 'supplier');
    const buyerParty = contract.parties.find((party) => party.role === 'buyer');
    const cvcParty = contract.parties.find((party) => party.role === 'cvc');

    const early = await request(app.getHttpServer())
      .post(`/api/v1/admin/contracts/${contract.id}/parties/${supplier?.id}/confirm`)
      .set(auth(admin))
      .send({});
    expect(early.status).toBe(409);
    expect(early.body.code).toBe('CONTRACT_SIGN_ORDER');

    const first = await request(app.getHttpServer())
      .post(`/api/v1/admin/contracts/${contract.id}/parties/${buyerParty?.id}/confirm`)
      .set(auth(admin))
      .send({});
    expect(first.status).toBe(200);
    expect(first.body.status).toBe('PARTIALLY_SIGNED');

    const second = await request(app.getHttpServer())
      .post(`/api/v1/admin/contracts/${contract.id}/parties/${supplier?.id}/confirm`)
      .set(auth(admin))
      .send({});
    expect(second.status).toBe(200);

    const third = await request(app.getHttpServer())
      .post(`/api/v1/admin/contracts/${contract.id}/parties/${cvcParty?.id}/confirm`)
      .set(auth(admin))
      .send({});
    // No signed file yet, so all parties confirmed still means PARTIALLY_SIGNED.
    expect(third.status).toBe(200);
    expect(third.body.status).toBe('PARTIALLY_SIGNED');
  });

  it('marks the party from provider signing callbacks', async () => {
    const contract = await createContract({
      status: 'PENDING_SIGNATURE',
      provider: 'vcontract',
      providerRequestCode: `${CODE_PREFIX}REQ-SIGN`,
      providerContractCode: `${CODE_PREFIX}CT-SIGN`,
      parties: [
        { role: 'buyer', displayName: 'P5C Buyer', userId: buyer.id, signOrder: 1 },
        { role: 'supplier', displayName: 'P5C Supplier', signOrder: 2 },
        { role: 'cvc', displayName: 'Công ty TNHH CVC', signOrder: 3 },
      ],
    });

    const first = await request(app.getHttpServer())
      .post('/api/v1/webhooks/vcontract/contract-result')
      .set({ Authorization: `Bearer ${CALLBACK_TOKEN}` })
      .send({
        type: 'PROCESS_NOTI',
        status: 'CUSTOMER_SIGNED',
        requestCode: contract.providerRequestCode,
        contractCode: contract.providerContractCode,
      });
    expect(first.status).toBe(200);
    const buyerParty = await prisma.contractParty.findFirst({
      where: { contractId: contract.id, role: 'buyer' },
    });
    expect(buyerParty?.signStatus).toBe('SIGNED');
    const partially = await prisma.contract.findUnique({ where: { id: contract.id } });
    expect(partially?.status).toBe('PARTIALLY_SIGNED');

    const second = await request(app.getHttpServer())
      .post('/api/v1/webhooks/vcontract/contract-result')
      .set({ Authorization: `Bearer ${CALLBACK_TOKEN}` })
      .send({
        type: 'PROCESS_NOTI',
        status: 'USER_SIGNED',
        requestCode: contract.providerRequestCode,
        contractCode: contract.providerContractCode,
      });
    expect(second.status).toBe(200);
    const supplier = await prisma.contractParty.findFirst({
      where: { contractId: contract.id, role: 'supplier' },
    });
    expect(supplier?.signStatus).toBe('SIGNED');
  });

  it('expires overdue contracts and records expiredAt', async () => {
    const contract = await createContract({
      status: 'PENDING_SIGNATURE',
      provider: 'manual',
      expiresAt: new Date(Date.now() - 60_000),
    });

    const result = await contracts.expireDue();
    expect(result.expired).toBeGreaterThanOrEqual(1);

    const after = await prisma.contract.findUnique({ where: { id: contract.id } });
    expect(after?.status).toBe('EXPIRED');
    expect(after?.expiredAt).toBeTruthy();
  });

  it('reminds unsigned parties and increments the reminder counter', async () => {
    const contract = await createContract({
      status: 'PENDING_SIGNATURE',
      provider: 'manual',
      expiresAt: new Date(Date.now() + 3 * 86_400_000),
    });

    await contracts.remindUnsignedParties();

    const after = await prisma.contract.findUnique({ where: { id: contract.id } });
    expect(after?.reminderCount).toBe(1);
    expect(after?.lastReminderAt).toBeTruthy();
  });

  it('notifies every party when a contract is rejected', async () => {
    const contract = await createContract({
      status: 'PENDING_SIGNATURE',
      provider: 'manual',
    });

    const rejected = await request(app.getHttpServer())
      .post(`/api/v1/admin/contracts/${contract.id}/reject`)
      .set(auth(admin))
      .send({ reason: 'Thông tin không khớp.' });
    expect(rejected.status).toBe(200);
    expect(rejected.body.status).toBe('DECLINED');

    const notification = await prisma.notification.findFirst({
      where: { userId: buyer.id, event: 'contract.rejected' },
    });
    expect(notification).toBeTruthy();
  });

  it('blocks sending when two parties share one document number', async () => {
    const contract = await createContract({
      status: 'DRAFT',
      parties: [
        {
          role: 'buyer',
          displayName: 'P5C Buyer',
          userId: buyer.id,
          documentNumber: '099999999999',
          signOrder: 1,
        },
        {
          role: 'supplier',
          displayName: 'P5C Supplier',
          documentNumber: '099999999999',
          signOrder: 2,
        },
      ],
    });

    const sent = await request(app.getHttpServer())
      .post(`/api/v1/admin/contracts/${contract.id}/send`)
      .set(auth(admin))
      .send({});
    expect(sent.status).toBe(400);
    expect(sent.body.code).toBe('CONTRACT_DUPLICATE_DOCUMENT');
  });
});
