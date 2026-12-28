import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { ContractType as PrismaContractType, Prisma } from '@prisma/client';

import type { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import type { S3Service } from '../common/storage/s3.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { QueueService } from '../queue/queue.service';
import type { SystemSettingsService } from '../settings/system-settings.service';
import { buildStatementCsv, buildStatementPdf } from '../wallet/wallet-statement';
import type { ContractPdfService } from './contract-pdf.service';
import type { ContractProvider, ContractSubmitInput } from './contract-provider.types';
import {
  ContractsService,
  extractCallbackFields,
  statusFromProviderResult,
  statusFromProviderStatus,
} from './contracts.service';
import { ManualContractProvider } from './manual-contract.provider';
import { normalizeCatalog, VcontractCatalogService } from './vcontract-catalog.service';
import type { VcontractClient } from './vcontract-client';
import { VcontractApiError } from './vcontract-codec';
import { toStatusResult, VcontractContractProvider } from './vcontract-contract.provider';

describe('T3 / T11 — Contracts & Wallet Statement Unit Coverage', () => {
  describe('ManualContractProvider', () => {
    it('implements all provider lifecycle methods deterministically without external calls', async () => {
      const provider = new ManualContractProvider();
      expect(provider.driver).toBe('manual');
      expect(provider.isConfigured()).toBe(true);

      const submitted = await provider.submit({
        contractId: 'con-1',
        requestCode: 'REQ-1',
        contractCode: 'CON-1',
        contractName: 'Hợp đồng mẫu',
        contractType: 'SOURCING',
        contractTypeCode: 'CT_SRC',
        pdf: Buffer.from('%PDF-1.4'),
        pdfFileName: 'con.pdf',
        autoStart: false,
        isConfirmMOIT: true,
        creatorInfo: { name: 'CVC', email: 'ops@cvc.vn' },
        customers: [],
        partners: [],
      });
      expect(submitted).toEqual({
        requestCode: 'REQ-1',
        contractCode: 'CON-1',
        accepted: true,
        raw: { manual: true },
      });

      await expect(
        provider.startSigning({ requestCode: 'REQ-1', contractCode: 'CON-1' }),
      ).resolves.toBeUndefined();
      await expect(
        provider.getStatus({ requestCode: 'REQ-1', contractCode: 'CON-1' }),
      ).resolves.toEqual({ status: 'PROCESSING', providerStatus: 'MANUAL' });
      const link = await provider.getSignLink({
        requestCode: 'REQ-1',
        contractCode: 'CON-1',
        documentNumber: '001',
      });
      expect(link.instruction).toContain('thủ công');
      await expect(
        provider.downloadSigned({ requestCode: 'REQ-1', contractCode: 'CON-1' }),
      ).resolves.toBeNull();
      await expect(
        provider.cancel({ requestCode: 'REQ-1', contractCode: 'CON-1', reason: 'test' }),
      ).resolves.toBeUndefined();
      await expect(
        provider.delete({ requestCode: 'REQ-1', contractCode: 'CON-1' }),
      ).resolves.toBeUndefined();
    });
  });

  describe('VcontractCatalogService & normalizeCatalog', () => {
    it('normalizes nested catalog envelopes and ignores malformed rows', () => {
      expect(normalizeCatalog(null)).toEqual([]);
      expect(normalizeCatalog({ empty: true })).toEqual([]);
      expect(
        normalizeCatalog({
          data: {
            cities: [
              { cityCode: 79, cityName: ' TP. Hồ Chí Minh ' },
              { id: '01', title: 'Hà Nội' },
              { code: '', name: 'Missing code' },
              null,
            ],
          },
        }),
      ).toEqual([
        { code: '79', name: 'TP. Hồ Chí Minh' },
        { code: '01', name: 'Hà Nội' },
      ]);
    });

    it('rejects unconfigured or empty catalog and syncs cities, districts, and wards', async () => {
      const upsertCity = jest.fn().mockResolvedValue({});
      const upsertDistrict = jest.fn().mockResolvedValue({});
      const upsertWard = jest.fn().mockResolvedValue({});
      const prismaMock = {
        vcontractCity: {
          upsert: upsertCity,
          findMany: jest.fn().mockResolvedValue([{ code: '79' }]),
        },
        vcontractDistrict: {
          upsert: upsertDistrict,
          findMany: jest.fn().mockResolvedValue([{ code: '760' }]),
        },
        vcontractWard: {
          upsert: upsertWard,
          findMany: jest.fn().mockResolvedValue([{ code: '26734' }]),
        },
      } as unknown as PrismaService;
      const auditMock = { log: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService;

      const unconfiguredClient = {
        isConfigured: () => false,
      } as unknown as VcontractClient;
      const svcUnconf = new VcontractCatalogService(prismaMock, unconfiguredClient, auditMock);
      await expect(
        svcUnconf.syncAll({ sub: 'adm-1', email: 'a@b.c', sid: 's1', role: 'admin' }),
      ).rejects.toBeInstanceOf(BadRequestException);

      const emptyClient = {
        isConfigured: () => true,
        cities: jest.fn().mockResolvedValue([]),
      } as unknown as VcontractClient;
      const svcEmpty = new VcontractCatalogService(prismaMock, emptyClient, auditMock);
      await expect(
        svcEmpty.syncAll({ sub: 'adm-1', email: 'a@b.c', sid: 's1', role: 'admin' }),
      ).rejects.toBeInstanceOf(BadRequestException);

      const fullClient = {
        isConfigured: () => true,
        cities: jest.fn().mockResolvedValue([{ code: '79', name: 'HCM' }]),
        districts: jest.fn().mockResolvedValue([{ districtCode: '760', districtName: 'Quận 1' }]),
        wards: jest.fn().mockResolvedValue([{ wardCode: '26734', wardName: 'Bến Nghé' }]),
      } as unknown as VcontractClient;
      const svc = new VcontractCatalogService(prismaMock, fullClient, auditMock);
      const res = await svc.syncAll({ sub: 'adm-1', email: 'a@b.c', sid: 's1', role: 'admin' });
      expect(res).toEqual({ cities: 1, districts: 1, wards: 1 });
      expect(await svc.cities()).toEqual([{ code: '79' }]);
      expect(await svc.districts('79')).toEqual([{ code: '760' }]);
      expect(await svc.wards('760')).toEqual([{ code: '26734' }]);
    });
  });

  describe('VcontractContractProvider & toStatusResult', () => {
    const baseInput: ContractSubmitInput = {
      contractId: 'con-100',
      requestCode: 'REQ-100',
      contractCode: 'CON-100',
      contractName: 'HĐ Mua hộ',
      contractType: 'PARTICIPATION',
      contractTypeCode: 'CT_01',
      pdf: Buffer.from('%PDF-1.4 mock content'),
      pdfFileName: 'hd.pdf',
      autoStart: true,
      isConfirmMOIT: true,
      creatorInfo: { name: 'CVC', email: 'ops@cvc.vn' },
      customers: [],
      partners: [],
    };

    it('validates contractTypeCode, missing PDF, oversize PDF, and executes submit/status/signLink/download/cancel/delete', async () => {
      const clientMock = {
        isConfigured: jest.fn().mockReturnValue(true),
        uploadFile: jest.fn().mockResolvedValue('/remote/hd.pdf'),
        inputContract: jest.fn().mockResolvedValue({ ok: true }),
        startSignFlow: jest.fn().mockResolvedValue(undefined),
        getContractResult: jest.fn().mockResolvedValue({
          contract: { contractStatus: 'COMPLETED' },
          signUrl: 'https://sign.example.com/1',
        }),
        getSignLink: jest
          .fn()
          .mockResolvedValueOnce({ url: 'https://sign.example.com/2' })
          .mockResolvedValueOnce({}),
        getFiles: jest
          .fn()
          .mockResolvedValueOnce({ buffer: Buffer.alloc(0), contentType: 'application/pdf' })
          .mockResolvedValueOnce({
            buffer: Buffer.from(
              JSON.stringify({ data: Buffer.from('%PDF-1.4 signed').toString('base64') }),
            ),
            contentType: 'application/json',
          })
          .mockResolvedValueOnce({
            buffer: Buffer.from(Buffer.from('%PDF-1.4 plain').toString('base64')),
            contentType: 'text/plain',
          })
          .mockResolvedValueOnce({
            buffer: Buffer.from('not-a-pdf'),
            contentType: 'application/json',
          })
          .mockResolvedValueOnce({
            buffer: Buffer.from('PK\x03\x04zipbytes'),
            contentType: 'application/zip; charset=binary',
          }),
        cancel: jest.fn().mockResolvedValue(undefined),
        deleteContract: jest.fn().mockResolvedValue(undefined),
      };

      const provider = new VcontractContractProvider(clientMock as unknown as VcontractClient);
      expect(provider.isConfigured()).toBe(true);

      await expect(provider.submit({ ...baseInput, contractTypeCode: '' })).rejects.toBeInstanceOf(
        VcontractApiError,
      );
      await expect(provider.submit({ ...baseInput, pdf: Buffer.alloc(0) })).rejects.toBeInstanceOf(
        VcontractApiError,
      );
      await expect(
        provider.submit({ ...baseInput, pdf: Buffer.alloc(10 * 1024 * 1024 + 1) }),
      ).rejects.toBeInstanceOf(VcontractApiError);

      const ok = await provider.submit(baseInput);
      expect(ok.accepted).toBe(true);

      await provider.startSigning({ requestCode: 'REQ-100', contractCode: 'CON-100' });
      const st = await provider.getStatus({ requestCode: 'REQ-100', contractCode: 'CON-100' });
      expect(st.status).toBe('FINISHED');
      expect(st.signUrl).toBe('https://sign.example.com/1');
      expect(toStatusResult(null)).toEqual({ status: 'UNKNOWN', raw: null });

      const linkWithUrl = await provider.getSignLink({
        requestCode: 'REQ-100',
        contractCode: 'CON-100',
        documentNumber: '0123',
      });
      expect(linkWithUrl.url).toBe('https://sign.example.com/2');

      const linkFallback = await provider.getSignLink({
        requestCode: 'REQ-100',
        contractCode: 'CON-100',
        documentNumber: '0123',
      });
      expect(linkFallback.instruction).toContain('vContract');

      // 5 downloadSigned branches: empty, JSON base64 PDF, plain base64 PDF, invalid JSON, binary zip
      expect(
        await provider.downloadSigned({ requestCode: 'REQ-100', contractCode: 'CON-100' }),
      ).toBeNull();
      const dlJson = await provider.downloadSigned({
        requestCode: 'REQ-100',
        contractCode: 'CON-100',
      });
      expect(dlJson?.mime).toBe('application/pdf');
      const dlPlain = await provider.downloadSigned({
        requestCode: 'REQ-100',
        contractCode: 'CON-100',
      });
      expect(dlPlain?.mime).toBe('application/pdf');
      expect(
        await provider.downloadSigned({ requestCode: 'REQ-100', contractCode: 'CON-100' }),
      ).toBeNull();
      const dlZip = await provider.downloadSigned({
        requestCode: 'REQ-100',
        contractCode: 'CON-100',
      });
      expect(dlZip?.mime).toBe('application/zip');

      await provider.cancel({ requestCode: 'REQ-100', contractCode: 'CON-100' });
      await provider.delete({ requestCode: 'REQ-100', contractCode: 'CON-100' });
    });
  });

  describe('Wallet Statement CSV & PDF exporters', () => {
    it('escapes quotes/commas/newlines in CSV and paginates empty & multi-row PDF statements', () => {
      const rows = [
        {
          time: new Date('2026-12-05T10:30:00.000Z'),
          transactionId: 'tx-1',
          type: 'PAYMENT',
          reference: '',
          note: 'Ghi chú "đặc biệt", có dấu phẩy (test) — dài hơn chín mươi ký tự để kiểm tra nhánh cắt chuỗi truncate tự động trong bản sao kê PDF ví người dùng CVC',
          amount: '500000.00',
          direction: 'IN' as const,
        },
        {
          time: new Date('2026-12-05T11:00:00.000Z'),
          transactionId: 'tx-2',
          type: 'WITHDRAWAL',
          reference: '',
          note: '',
          amount: '200000.00',
          direction: 'OUT' as const,
        },
      ];

      const csv = buildStatementCsv({ from: '2026-12-01', to: '2026-12-05', rows });
      expect(csv.startsWith('\uFEFF')).toBe(true);
      expect(csv).toContain('""đặc biệt""');

      const emptyPdf = buildStatementPdf({
        wallet: {
          userId: 'u-1',
          currency: 'VND',
          balance: '300000.00',
          held: '0.00',
          available: '300000.00',
        },
        from: '2026-12-01',
        to: '2026-12-05',
        rows: [],
      });
      expect(emptyPdf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
      expect(emptyPdf.toString('ascii')).toContain('No transactions in this period.');

      const fullPdf = buildStatementPdf({
        wallet: {
          userId: 'u-1',
          currency: 'VND',
          balance: '300000.00',
          held: '0.00',
          available: '300000.00',
        },
        from: '2026-12-01',
        to: '2026-12-05',
        rows,
      });
      expect(fullPdf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
      expect(fullPdf.toString('ascii')).toContain('Money in: 500000.00');
      expect(fullPdf.toString('ascii')).toContain('Money out: 200000.00');
    });
  });

  describe('ContractsService unit lifecycle, guardrails, callbacks & rollbacks', () => {
    const adminActor: AccessPayload = { sub: 'adm-1', email: 'a@cvc.vn', sid: 's1', role: 'admin' };
    const adminActor2: AccessPayload = {
      sub: 'adm-2',
      email: 'a2@cvc.vn',
      sid: 's2',
      role: 'admin',
    };
    const buyerActor: AccessPayload = {
      sub: 'u-buyer',
      email: 'b@cvc.vn',
      sid: 'sb',
      role: 'buyer',
    };
    const supplierActor: AccessPayload = {
      sub: 'u-sup',
      email: 'sup@cvc.vn',
      sid: 'ss',
      role: 'supplier',
    };

    function buildContractRow(overrides: Record<string, unknown> = {}) {
      const now = new Date('2026-12-05T10:00:00.000Z');
      return {
        id: 'con-1',
        ownerType: 'sourcing_order',
        ownerId: 'ord-1',
        templateId: 'tpl-1',
        templateVersion: 1,
        status: 'DRAFT',
        provider: 'manual',
        providerRef: 'CVC-SO-001',
        providerRequestCode: null,
        providerContractCode: null,
        providerStatus: null,
        providerPayload: null,
        valueAmount: new Prisma.Decimal('100000000'),
        currency: 'VND',
        documentFileKey: 'contracts/con-1/v1.pdf',
        documentFileHash: 'abc123',
        documentVersion: 1,
        signedFileObjectId: null,
        fileHash: null,
        sentAt: null,
        signedAt: null,
        expiresAt: new Date('2026-12-20T10:00:00.000Z'),
        expiredAt: null,
        declinedReason: null,
        reminderCount: 0,
        lastReminderAt: null,
        lastSyncedAt: null,
        createdAt: now,
        updatedAt: now,
        template: {
          id: 'tpl-1',
          type: PrismaContractType.SOURCING,
          version: 1,
          title: 'Hợp đồng Tìm nguồn',
          locale: 'vi-en',
        },
        parties: [
          {
            id: 'p-buyer',
            contractId: 'con-1',
            role: 'buyer',
            displayName: 'Công ty Mua',
            userId: 'u-buyer',
            partyType: 'organization',
            documentNumber: '0312345678',
            taxCode: '0312345678',
            contactAddress: 'Q1, HCM',
            contactPhone: '0901112222',
            contactEmail: 'b@cvc.vn',
            signOrder: 1,
            signFree: false,
            signStatus: 'PENDING',
            confirmedBy: null,
            confirmedAt: null,
            secondConfirmedBy: null,
            secondConfirmedAt: null,
            signerUsername: null,
            identityIssuedAt: null,
            identityIssuedPlace: null,
          },
          {
            id: 'p-cvc',
            contractId: 'con-1',
            role: 'cvc',
            displayName: 'CVC',
            userId: null,
            partyType: 'organization',
            documentNumber: '0109998887',
            taxCode: '0109998887',
            contactAddress: 'HN',
            contactPhone: '0909998888',
            contactEmail: 'ops@cvc.vn',
            signOrder: 2,
            signFree: false,
            signStatus: 'PENDING',
            confirmedBy: null,
            confirmedAt: null,
            secondConfirmedBy: null,
            secondConfirmedAt: null,
            signerUsername: 'cvc_signer',
            identityIssuedAt: null,
            identityIssuedPlace: null,
          },
        ],
        signatures: [],
        signedFile: null,
        ...overrides,
      };
    }

    function createHarness(driver: 'manual' | 'vcontract' = 'manual') {
      let currentContract = buildContractRow({ provider: driver });
      const prismaMock = {
        $transaction: jest.fn(
          async (fn: (tx: typeof prismaMock) => Promise<unknown>): Promise<unknown> =>
            fn(prismaMock),
        ),
        contract: {
          findMany: jest.fn().mockImplementation(async () => [currentContract]),
          count: jest.fn().mockResolvedValue(1),
          findUnique: jest.fn().mockImplementation(async () => currentContract),
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockImplementation(async ({ data }) => {
            currentContract = buildContractRow({
              ...data,
              id: 'con-new',
              parties: currentContract.parties,
            });
            return currentContract;
          }),
          update: jest.fn().mockImplementation(async ({ data }) => {
            currentContract = { ...currentContract, ...data };
            return currentContract;
          }),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          delete: jest.fn().mockResolvedValue({}),
        },
        contractTemplate: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'tpl-1',
              type: PrismaContractType.SOURCING,
              version: 1,
              title: 'HĐ Mẫu',
              locale: 'vi-en',
              content: 'Bản Việt {{contractNo}}',
              bilingualContent: 'Bản Song Ngữ {{contractNo}}',
              isActive: true,
              signatureLayout: null,
              legalApprovedBy: null,
              legalApprovedAt: null,
              legalApprovalNote: 'Chờ pháp chế',
              createdAt: new Date(),
              updatedAt: new Date(),
            },
          ]),
          aggregate: jest.fn().mockResolvedValue({ _max: { version: 2 } }),
          create: jest.fn().mockImplementation(async ({ data }) => ({ id: 'tpl-3', ...data })),
          findUnique: jest.fn().mockResolvedValue({
            id: 'tpl-1',
            type: PrismaContractType.SOURCING,
            version: 1,
            title: 'HĐ Mẫu',
            locale: 'vi-en',
            content: 'Bản Việt {{contractNo}}',
            bilingualContent: 'Bản Song Ngữ {{contractNo}}',
            isActive: true,
            signatureLayout: null,
            legalApprovedBy: null,
            legalApprovedAt: null,
            legalApprovalNote: 'Chờ pháp chế',
          }),
          findFirst: jest.fn().mockResolvedValue({
            id: 'tpl-1',
            type: PrismaContractType.SOURCING,
            version: 1,
            title: 'HĐ Mẫu',
            locale: 'vi-en',
            content: 'Bản Việt {{contractNo}}',
            bilingualContent: 'Bản Song Ngữ {{contractNo}}',
            isActive: true,
            signatureLayout: null,
            legalApprovedBy: 'adm-1',
            legalApprovedAt: new Date(),
            legalApprovalNote: 'OK',
          }),
          update: jest.fn().mockImplementation(async ({ data }) => ({ id: 'tpl-1', ...data })),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        contractVersion: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'ver-1',
              version: 1,
              templateId: 'tpl-1',
              templateVersion: 1,
              pdfFileKey: 'contracts/con-1/v1.pdf',
              pdfFileHash: 'h1',
              pdfSizeBytes: 512,
              renderedAt: new Date(),
              createdAt: new Date(),
            },
          ]),
          findUnique: jest.fn().mockResolvedValue({
            version: 1,
            pdfFileKey: 'contracts/con-1/v1.pdf',
            pdfSizeBytes: 512,
          }),
          findFirst: jest.fn().mockResolvedValue({ content: 'Rendered {{contractNo}}' }),
          aggregate: jest.fn().mockResolvedValue({ _max: { version: 1 } }),
          upsert: jest.fn().mockResolvedValue({}),
          deleteMany: jest.fn().mockResolvedValue({}),
        },
        contractParty: {
          findFirst: jest.fn().mockResolvedValue(null),
          update: jest.fn().mockImplementation(async ({ where, data }) => {
            currentContract = {
              ...currentContract,
              parties: currentContract.parties.map((p) =>
                p.id === where.id ? { ...p, ...data } : p,
              ),
            };
            return {};
          }),
          deleteMany: jest.fn().mockResolvedValue({}),
        },
        contractSignature: {
          upsert: jest.fn().mockResolvedValue({}),
          deleteMany: jest.fn().mockResolvedValue({}),
        },
        fileObject: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'file-1',
            ownerId: 'u-buyer',
            bucket: 'cvc-private',
            s3Key: 'uploads/signed.pdf',
            declaredMime: 'application/pdf',
            detectedMime: 'application/pdf',
            sizeBytes: 1024,
            status: 'READY',
            scanStatus: 'CLEAN',
            sha256: null,
          }),
          create: jest.fn().mockResolvedValue({ id: 'file-synced' }),
        },
        supplierAccount: {
          findUnique: jest.fn().mockResolvedValue({ supplierId: 'sup-1', status: 'ACTIVE' }),
        },
        order: {
          findMany: jest.fn().mockResolvedValue([{ id: 'ord-1' }]),
          findUnique: jest.fn().mockResolvedValue({
            id: 'ord-1',
            orderNo: 'ORD-001',
            buyerId: 'u-buyer',
            supplierId: 'sup-1',
            totalAmount: new Prisma.Decimal('50000000'),
            currency: 'VND',
            supplier: {
              name: 'Shenzhen Co',
              country: 'CN',
              address: 'Shenzhen',
              contactName: 'Li',
              contactPhone: '+86123',
            },
            LockedTerms: {
              terms: {
                specification: 'Nhựa ABS',
                customSpecs: [{ name: 'Màu', value: 'Đen' }],
                price: { quantity: 100, unitPrice: 500000 },
              },
            },
            selectedQuote: { unitPrice: new Prisma.Decimal('500000'), deliveryTerms: 'FOB' },
            sourcingRequest: { title: 'Vỏ máy', quantity: 100 },
          }),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        orderCustomerInfo: {
          findUnique: jest.fn().mockResolvedValue({
            orderId: 'ord-1',
            legalName: 'Công ty Mua',
            orgType: 'COMPANY',
            taxId: '0312345678',
            cccdNumberEnc: null,
            address: 'Q1, HCM',
            representativeName: 'Nguyễn A',
          }),
        },
        participation: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'part-1',
            userId: 'u-buyer',
            campaignId: 'camp-1',
            status: 'PENDING_SIGN',
            unitsBought: 10,
            currency: 'VND',
            user: {
              email: 'b@cvc.vn',
              profile: { displayName: 'Buyer A', orgType: 'INDIVIDUAL', taxId: '079099001122' },
            },
            campaign: {
              id: 'camp-1',
              name: 'Lô Mua Hộ 01',
              stage: 'COLLECTING',
              costPrice: new Prisma.Decimal('1000000'),
              returnAfterDays: 45,
              returnBonusRate: new Prisma.Decimal('0.03'),
            },
          }),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        campaignStageLog: {
          create: jest.fn().mockResolvedValue({}),
        },
        retailRegistration: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'reg-1',
            userId: 'u-buyer',
            listingId: 'lst-1',
            status: 'PENDING_SIGN',
            quantity: 20,
            salePrice: new Prisma.Decimal('200000'),
            retailerShareAmount: new Prisma.Decimal('30000'),
            depositRequired: true,
            depositAmount: new Prisma.Decimal('500000'),
            currency: 'VND',
            quantityReleasedAt: null,
            user: {
              email: 'b@cvc.vn',
              profile: { displayName: 'Retailer B', orgType: 'COMPANY', taxId: '0319998887' },
            },
            store: { name: 'Cửa hàng Q3' },
            listing: { product: { name: 'Áo mưa CVC', sku: 'AM-01' } },
          }),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        resaleListing: {
          update: jest.fn().mockResolvedValue({}),
        },
        providerEvent: {
          create: jest.fn().mockResolvedValue({ id: 'ev-1' }),
          findUnique: jest.fn().mockResolvedValue(null),
          findMany: jest.fn().mockResolvedValue([]),
          count: jest.fn().mockResolvedValue(0),
          update: jest.fn().mockResolvedValue({}),
        },
        userRole: {
          findMany: jest.fn().mockResolvedValue([{ userId: 'adm-1' }]),
        },
        user: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'u-buyer',
            email: 'b@cvc.vn',
            profile: {
              displayName: 'Công ty Mua',
              orgType: 'COMPANY',
              taxId: '0312345678',
              representativeName: 'Nguyễn A',
            },
            addresses: [
              {
                line: '1 Lê Lợi',
                ward: 'Bến Nghé',
                district: 'Q1',
                city: 'HCM',
                cityCode: '79',
                districtCode: '760',
                wardCode: '26734',
                phone: '0901112222',
              },
            ],
            kycSubmissions: [],
          }),
        },
        vcontractCity: { findUnique: jest.fn().mockResolvedValue({ code: '79' }) },
        vcontractDistrict: { findUnique: jest.fn().mockResolvedValue({ code: '760' }) },
        vcontractWard: { findUnique: jest.fn().mockResolvedValue({ code: '26734' }) },
      };

      const configMap: Record<string, unknown> = {
        'contract.vcontract.callbackToken': 'cb-secret-123',
        'contract.vcontract.callbackMaxSkewSeconds': 300,
        'contract.vcontract.creator.documentNumber': '0109998887',
        'contract.vcontract.creator.name': 'CVC',
        'contract.vcontract.creator.email': 'ops@cvc.vn',
        'contract.vcontract.creator.phone': '0909998888',
        'contract.vcontract.username': 'cvc_signer',
        'contract.vcontract.contractTypes.SOURCING': 'CT_SRC',
        'encryption.key': '0123456789abcdef0123456789abcdef',
      };
      const configMock = {
        get: jest.fn((key: string, fallback?: unknown) => configMap[key] ?? fallback),
      } as unknown as ConfigService;

      const s3Mock = {
        privateBucket: 'cvc-private',
        presignGet: jest.fn().mockResolvedValue('https://s3.local/presigned.pdf'),
        uploadObject: jest.fn().mockResolvedValue(undefined),
        getObjectBuffer: jest.fn().mockResolvedValue(Buffer.from('%PDF-1.4 content')),
      } as unknown as S3Service;

      const auditMock = { log: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService;
      const notificationsMock = {
        emit: jest.fn().mockResolvedValue(undefined),
        emitToEmail: jest.fn().mockResolvedValue(undefined),
      } as unknown as NotificationsService;

      const settingsMap: Record<string, number> = {
        'contracts.signExpiryDays': 7,
        'contracts.dualConfirmThreshold': 50_000_000,
        'contracts.reconcileBatchSize': 20,
        'contracts.reminderIntervalDays': 3,
        'contracts.reminderMaxCount': 5,
        'campaigns.paymentDueDays': 3,
        'retail.reconciliationDays': 30,
      };
      const settingsMock = {
        get: jest.fn(async (key: string) => settingsMap[key] ?? 0),
      } as unknown as SystemSettingsService;

      const queuesMock = {
        enqueueIdempotent: jest.fn().mockResolvedValue(undefined),
      } as unknown as QueueService;

      const pdfMock = {
        render: jest.fn().mockResolvedValue(Buffer.from('%PDF-1.4 rendered')),
      } as unknown as ContractPdfService;

      const providerMock: ContractProvider = {
        driver,
        isConfigured: jest.fn().mockReturnValue(true),
        submit: jest.fn().mockResolvedValue({
          requestCode: 'REQ-99',
          contractCode: 'CON-99',
          accepted: true,
        }),
        startSigning: jest.fn().mockResolvedValue(undefined),
        getStatus: jest.fn().mockResolvedValue({ status: 'FINISHED', providerStatus: 'COMPLETED' }),
        getSignLink: jest.fn().mockResolvedValue({
          url: 'https://vcontract.local/sign',
          instruction: 'Ký hợp đồng',
        }),
        downloadSigned: jest.fn().mockResolvedValue({
          buffer: Buffer.from('%PDF-1.4 signed'),
          mime: 'application/pdf',
          fileName: 'signed.pdf',
        }),
        cancel: jest.fn().mockResolvedValue(undefined),
        delete: jest.fn().mockResolvedValue(undefined),
      };

      const svc = new ContractsService(
        prismaMock as unknown as PrismaService,
        configMock,
        s3Mock,
        auditMock,
        notificationsMock,
        settingsMock,
        queuesMock,
        pdfMock,
        providerMock,
      );

      return {
        svc,
        prismaMock,
        configMap,
        s3Mock,
        settingsMap,
        providerMock,
        notificationsMock,
        queuesMock,
        setContract: (patch: Record<string, unknown>) => {
          currentContract = buildContractRow({ provider: driver, ...patch });
          return currentContract;
        },
        getContract: () => currentContract,
      };
    }

    it('covers reads, document/signedFile safety checks, templates & versions', async () => {
      const h = createHarness('manual');
      expect(h.svc.driver).toBe('manual');

      // list as admin, supplier (with active supplierAccount), and buyer (no supplierAccount)
      const adminList = await h.svc.list(adminActor, { page: 1, limit: 10 });
      expect(adminList.total).toBe(1);
      await h.svc.list(supplierActor, { page: 1, limit: 10 });
      h.prismaMock.supplierAccount.findUnique.mockResolvedValueOnce(null);
      await h.svc.list(buyerActor, { page: 1, limit: 10 });

      // detail + assertCanView (supplier viewing own order vs stranger 404)
      await expect(h.svc.detail(supplierActor, 'con-1')).resolves.toMatchObject({ id: 'con-1' });
      const stranger: AccessPayload = { sub: 'u-other', email: 'x@y.z', sid: 'sx', role: 'buyer' };
      h.prismaMock.supplierAccount.findUnique.mockResolvedValueOnce(null);
      await expect(h.svc.detail(stranger, 'con-1')).rejects.toBeInstanceOf(NotFoundException);

      // documentUrl
      await expect(h.svc.documentUrl(adminActor, 'con-1')).resolves.toMatchObject({
        expiresIn: 300,
      });
      h.setContract({ documentFileKey: null });
      await expect(h.svc.documentUrl(adminActor, 'con-1')).rejects.toBeInstanceOf(
        BadRequestException,
      );

      // signedFileUrl: missing, not READY, non-admin PENDING scan, INFECTED, CLEAN
      h.setContract({ signedFile: null });
      await expect(h.svc.signedFileUrl(buyerActor, 'con-1')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      h.setContract({
        signedFile: {
          id: 'sf1',
          bucket: 'b',
          s3Key: 'k',
          status: 'PENDING',
          scanStatus: 'PENDING',
        },
      });
      await expect(h.svc.signedFileUrl(buyerActor, 'con-1')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      h.setContract({
        signedFile: { id: 'sf1', bucket: 'b', s3Key: 'k', status: 'READY', scanStatus: 'PENDING' },
      });
      await expect(h.svc.signedFileUrl(buyerActor, 'con-1')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      h.setContract({
        signedFile: { id: 'sf1', bucket: 'b', s3Key: 'k', status: 'READY', scanStatus: 'INFECTED' },
      });
      await expect(h.svc.signedFileUrl(adminActor, 'con-1')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      h.setContract({
        signedFile: { id: 'sf1', bucket: 'b', s3Key: 'k', status: 'READY', scanStatus: 'CLEAN' },
      });
      await expect(h.svc.signedFileUrl(buyerActor, 'con-1')).resolves.toMatchObject({
        expiresIn: 300,
      });

      // templates CRUD
      await expect(
        h.svc.createTemplate(buyerActor, {
          type: PrismaContractType.SOURCING,
          title: 'X',
          content: 'Y',
          locale: 'vi',
          isActive: false,
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect((await h.svc.listTemplates(PrismaContractType.SOURCING)).length).toBe(1);
      const createdTpl = await h.svc.createTemplate(adminActor, {
        type: PrismaContractType.SOURCING,
        title: 'Mẫu mới',
        content: 'VI',
        locale: 'vi-en',
        isActive: false,
        bilingualContent: 'VI-EN',
        signatureLayout: [{ role: 'buyer', page: 1, x: 50, y: 100, width: 120, height: 60 }],
      });
      expect(createdTpl.version).toBe(3);

      h.prismaMock.contractTemplate.findUnique.mockResolvedValueOnce(null);
      await expect(
        h.svc.approveTemplate(adminActor, 'missing', { note: 'ok' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      await h.svc.approveTemplate(adminActor, 'tpl-1', { note: 'Pháp chế duyệt' });

      h.prismaMock.contractTemplate.findUnique.mockResolvedValueOnce(null);
      await expect(
        h.svc.activateTemplate(adminActor, 'missing', { active: true }),
      ).rejects.toBeInstanceOf(NotFoundException);
      await h.svc.activateTemplate(adminActor, 'tpl-1', { active: true });
      await h.svc.activateTemplate(adminActor, 'tpl-1', { active: false });

      // listVersions & versionDocumentUrl
      const versions = await h.svc.listVersions(adminActor, 'con-1');
      expect(versions.items[0]?.hasPdf).toBe(true);
      await expect(h.svc.versionDocumentUrl(adminActor, 'con-1', 1)).resolves.toMatchObject({
        version: 1,
      });
      h.prismaMock.contractVersion.findUnique.mockResolvedValueOnce(null);
      await expect(h.svc.versionDocumentUrl(adminActor, 'con-1', 99)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('covers createFromOwner (all 3 owner types), renderDocument, attachDocument & send (manual + vcontract)', async () => {
      const h = createHarness('manual');

      // createFromOwner for sourcing_order, participation, retail_registration, and unsupported
      await h.svc.createFromOwner(adminActor, {
        ownerType: 'sourcing_order',
        ownerId: 'ord-1',
        autoRender: true,
      });
      await h.svc.createFromOwner(adminActor, {
        ownerType: 'participation',
        ownerId: 'part-1',
        autoRender: false,
      });
      await h.svc.createFromOwner(adminActor, {
        ownerType: 'retail_registration',
        ownerId: 'reg-1',
        autoRender: false,
      });
      await expect(
        h.svc.createFromOwner(adminActor, {
          ownerType: 'unknown_owner' as unknown as 'sourcing_order',
          ownerId: 'x',
          autoRender: false,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      // attachDocument with base64 PDF & invalid base64
      h.setContract({ status: 'DRAFT' });
      const validB64 = `data:application/pdf;base64,${Buffer.from('%PDF-1.4 test').toString('base64')}`;
      await h.svc.attachDocument(adminActor, 'con-1', { autoStart: false, pdfBase64: validB64 });
      await expect(
        h.svc.attachDocument(adminActor, 'con-1', {
          autoStart: false,
          pdfBase64: Buffer.from('not-pdf').toString('base64'),
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        h.svc.attachDocument(adminActor, 'con-1', { autoStart: false }),
      ).rejects.toBeInstanceOf(BadRequestException);

      // send on manual driver with auto-render fallback when documentFileKey is null and owner missing
      h.setContract({ status: 'DRAFT', documentFileKey: null, ownerType: 'legacy' });
      h.prismaMock.contractVersion.findFirst.mockResolvedValueOnce(null);
      const sentManual = await h.svc.send(adminActor, 'con-1', { autoStart: false });
      expect(sentManual.status).toBe('PENDING_SIGNATURE');

      // vcontract driver send + startSigning + signLink
      const hv = createHarness('vcontract');
      const sentVc = await hv.svc.send(adminActor, 'con-1', { autoStart: true });
      expect(sentVc.status).toBe('PENDING_SIGNATURE');

      await hv.svc.startSigning(adminActor, 'con-1', {});
      const link = await hv.svc.signLink(buyerActor, 'con-1');
      expect(link.driver).toBe('vcontract');

      // sign-order blocker when CVC tries to sign before buyer
      await expect(hv.svc.signLink(adminActor, 'con-1', 'p-cvc')).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('covers prepareParticipation/Retail, manual upload, dual-confirm, reject, updateParty, cancel & remove', async () => {
      const h = createHarness('manual');

      // prepareParticipationContract & prepareRetailRegistrationContract
      await h.svc.prepareParticipationContract(buyerActor, 'part-1');
      h.setContract({ status: 'DRAFT' });
      await h.svc.prepareRetailRegistrationContract(buyerActor, 'reg-1');

      // partyUploadSignedFile: non-owner forbidden, invalid mime, valid PDF
      h.setContract({
        status: 'PENDING_SIGNATURE',
        ownerType: 'participation',
        ownerId: 'part-1',
        valueAmount: new Prisma.Decimal('80000000'), // >= 50M dual-confirm threshold
      });
      const otherBuyer: AccessPayload = {
        sub: 'u-buyer',
        email: 'b@cvc.vn',
        sid: 'sb',
        role: 'buyer',
      };
      h.prismaMock.fileObject.findUnique.mockResolvedValueOnce({
        id: 'f-bad-owner',
        ownerId: 'someone-else',
        status: 'READY',
        declaredMime: 'application/pdf',
        detectedMime: 'application/pdf',
      });
      await expect(
        h.svc.partyUploadSignedFile(otherBuyer, 'con-1', { fileId: 'f-bad-owner' }),
      ).rejects.toBeInstanceOf(ForbiddenException);

      await h.svc.partyUploadSignedFile(otherBuyer, 'con-1', {
        fileId: 'file-1',
        note: 'Uploaded',
      });
      expect(h.getContract().signedFileObjectId).toBe('file-1');

      // Dual confirmation on both parties -> advances participation owner on SIGNED
      await h.svc.confirmParty(adminActor, 'con-1', 'p-buyer', 'First confirm');
      await expect(
        h.svc.confirmParty(adminActor, 'con-1', 'p-buyer', 'Same admin replay'),
      ).rejects.toBeInstanceOf(ConflictException);
      await h.svc.confirmParty(adminActor2, 'con-1', 'p-buyer', 'Second confirm');

      await h.svc.confirmParty(adminActor, 'con-1', 'p-cvc', 'CVC 1');
      const completed = await h.svc.confirmParty(adminActor2, 'con-1', 'p-cvc', 'CVC 2');
      expect(completed.status).toBe('SIGNED');
      expect(h.prismaMock.participation.updateMany).toHaveBeenCalled();

      // updateParty duplicate check + success, reject, cancel (with provider failure), remove
      h.setContract({
        status: 'PENDING_SIGNATURE',
        providerRequestCode: 'REQ-1',
        providerContractCode: 'CON-1',
      });
      h.prismaMock.contractParty.findFirst.mockResolvedValueOnce({ id: 'p-cvc' });
      await expect(
        h.svc.updateParty(adminActor, 'con-1', 'p-buyer', { documentNumber: '0109998887' }),
      ).rejects.toBeInstanceOf(ConflictException);
      await h.svc.updateParty(adminActor, 'con-1', 'p-buyer', { displayName: 'Tên Mới' });

      (h.providerMock.cancel as jest.Mock).mockRejectedValueOnce(new Error('network down'));
      const cancelled = await h.svc.cancel(adminActor, 'con-1', { reason: 'Đổi điều khoản' });
      expect(cancelled.status).toBe('CANCELLED');

      h.setContract({ status: 'PENDING_SIGNATURE' });
      const rejected = await h.svc.reject(adminActor, 'con-1', 'Không đồng ý');
      expect(rejected.status).toBe('DECLINED');

      h.setContract({
        status: 'DRAFT',
        providerRequestCode: 'REQ-1',
        providerContractCode: 'CON-1',
      });
      await expect(h.svc.remove(adminActor, 'con-1')).resolves.toEqual({
        message: 'Đã xóa hợp đồng nháp.',
      });
    });

    it('covers callbacks, reconcilePending, syncSignedFile, remindUnsignedParties & expireDue rollbacks', async () => {
      const h = createHarness('vcontract');
      h.setContract({
        status: 'PENDING_SIGNATURE',
        provider: 'vcontract',
        providerRequestCode: 'REQ-CB',
        providerContractCode: 'CON-CB',
        ownerType: 'retail_registration',
        ownerId: 'reg-1',
      });

      // Invalid token & stale replay protection
      await expect(
        h.svc.handleProviderCallback({
          kind: 'contract',
          authorization: 'Bearer wrong',
          body: {},
        }),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      await expect(
        h.svc.handleProviderCallback({
          kind: 'contract',
          authorization: 'Bearer cb-secret-123',
          body: { timestamp: Math.floor(Date.now() / 1000) - 9999 },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      // Valid callback -> ACTION_NOTI then PROCESS_NOTI CUSTOMER_SIGNED + MOIT_DONE
      const eventMap: Record<string, Record<string, unknown>> = {
        'ev-1': {
          id: 'ev-1',
          processStatus: 'PENDING',
          contractCode: 'CON-CB',
          requestCode: 'REQ-CB',
          payload: {
            contractCode: 'CON-CB',
            notiType: 'ACTION_NOTI',
            notiStatus: 'NEED_APPROVE',
          },
        },
        'ev-2': {
          id: 'ev-2',
          processStatus: 'PENDING',
          contractCode: 'CON-CB',
          requestCode: 'REQ-CB',
          payload: {
            contractCode: 'CON-CB',
            notiType: 'PROCESS_NOTI',
            notiStatus: 'CUSTOMER_SIGNED',
          },
        },
        'ev-3': {
          id: 'ev-3',
          processStatus: 'PENDING',
          contractCode: 'CON-CB',
          requestCode: 'REQ-CB',
          payload: {
            contractCode: 'CON-CB',
            notiType: 'PROCESS_NOTI',
            notiStatus: 'MOIT_DONE',
            contractStatus: 'FINISHED',
          },
        },
      };
      h.prismaMock.providerEvent.findUnique.mockImplementation(
        async ({ where }: { where: { id: string } }) => eventMap[where.id] ?? null,
      );
      h.prismaMock.contract.findFirst.mockImplementation(async () => h.getContract());

      await expect(
        h.svc.handleProviderCallback({
          kind: 'contract',
          authorization: 'Bearer cb-secret-123',
          body: { contractCode: 'CON-CB', notiType: 'ACTION_NOTI', notiStatus: 'NEED_APPROVE' },
        }),
      ).resolves.toEqual({ accepted: true });

      await h.svc.retryProviderEvent(adminActor, 'ev-2');
      expect(h.getContract().status).toBe('PARTIALLY_SIGNED');

      await h.svc.retryProviderEvent(adminActor, 'ev-3');
      expect(h.getContract().status).toBe('SIGNED');
      expect(h.prismaMock.retailRegistration.updateMany).toHaveBeenCalled();

      await expect(h.svc.listProviderEvents({ page: 1, limit: 10 })).resolves.toMatchObject({
        total: 0,
      });

      // reconcilePending & syncSignedFile
      h.setContract({
        status: 'PENDING_SIGNATURE',
        provider: 'vcontract',
        providerRequestCode: 'REQ-CB',
        providerContractCode: 'CON-CB',
      });
      const rec = await h.svc.reconcilePending();
      expect(rec.updated).toBe(1);

      const synced = await h.svc.syncSignedFile('con-1');
      expect(synced).toMatchObject({ stored: true, fileId: 'file-synced' });

      // remindUnsignedParties (both userId & external contactEmail)
      h.setContract({
        status: 'PENDING_SIGNATURE',
        expiresAt: new Date(Date.now() + 86_400_000),
      });
      const reminded = await h.svc.remindUnsignedParties(new Date());
      expect(reminded.reminded).toBe(1);
      expect(h.notificationsMock.emit).toHaveBeenCalled();
      expect(h.notificationsMock.emitToEmail).toHaveBeenCalled();

      // expireDue rollbacks across sourcing_order, participation, and retail_registration
      h.setContract({
        status: 'PENDING_SIGNATURE',
        ownerType: 'sourcing_order',
        ownerId: 'ord-1',
        expiresAt: new Date(Date.now() - 60_000),
      });
      expect((await h.svc.expireDue(new Date())).expired).toBe(1);

      h.setContract({
        status: 'PENDING_SIGNATURE',
        ownerType: 'participation',
        ownerId: 'part-1',
        expiresAt: new Date(Date.now() - 60_000),
      });
      expect((await h.svc.expireDue(new Date())).expired).toBe(1);

      h.setContract({
        status: 'PENDING_SIGNATURE',
        ownerType: 'retail_registration',
        ownerId: 'reg-1',
        expiresAt: new Date(Date.now() - 60_000),
      });
      expect((await h.svc.expireDue(new Date())).expired).toBe(1);
      expect(h.prismaMock.resaleListing.update).toHaveBeenCalled();

      // Helper exports
      expect(
        extractCallbackFields({
          data: {
            requestCode: ['R1'],
            contractNo: 'C1',
            type: 'PROCESS_NOTI',
            status: 'OK',
            contractStatus: 'DRAFT',
            message: 'msg',
          },
        }),
      ).toEqual({
        requestCode: 'R1',
        contractCode: 'C1',
        notiType: 'PROCESS_NOTI',
        notiStatus: 'OK',
        contractStatus: 'DRAFT',
        message: 'msg',
      });
      expect(statusFromProviderResult('DRAFT')).toBe('PENDING_SIGNATURE');
      expect(statusFromProviderStatus('PROCESSING')).toBeNull();
      expect(statusFromProviderStatus('REJECTED')).toBe('REJECTED');
      expect(statusFromProviderStatus('CANCEL')).toBe('CANCELLED');
      expect(statusFromProviderStatus('UNKNOWN')).toBeNull();
    });

    it('covers attachSignedFile, documentFileId resolution & vContract party/address validation errors', async () => {
      const h = createHarness('vcontract');

      // attachSignedFile validation & success
      h.setContract({ status: 'SIGNED' });
      await expect(
        h.svc.attachSignedFile(adminActor, 'con-1', { fileId: 'file-1' }),
      ).rejects.toBeInstanceOf(ConflictException);

      h.setContract({ status: 'PENDING_SIGNATURE' });
      h.prismaMock.fileObject.findUnique.mockResolvedValueOnce(null);
      await expect(
        h.svc.attachSignedFile(adminActor, 'con-1', { fileId: 'missing' }),
      ).rejects.toBeInstanceOf(BadRequestException);

      h.prismaMock.fileObject.findUnique.mockResolvedValueOnce({
        id: 'f-png',
        status: 'READY',
        declaredMime: 'image/png',
        detectedMime: 'image/png',
      });
      await expect(
        h.svc.attachSignedFile(adminActor, 'con-1', { fileId: 'f-png' }),
      ).rejects.toBeInstanceOf(BadRequestException);

      await h.svc.attachSignedFile(adminActor, 'con-1', { fileId: 'file-1', note: 'Admin attach' });
      expect(h.getContract().signedFileObjectId).toBe('file-1');

      // attachDocument via documentFileId (oversize vs valid)
      h.setContract({ status: 'DRAFT' });
      h.prismaMock.fileObject.findUnique.mockResolvedValueOnce({
        id: 'f-huge',
        status: 'READY',
        sizeBytes: 151 * 1024 * 1024,
      });
      await expect(
        h.svc.attachDocument(adminActor, 'con-1', { autoStart: false, documentFileId: 'f-huge' }),
      ).rejects.toBeInstanceOf(BadRequestException);

      await h.svc.attachDocument(adminActor, 'con-1', {
        autoStart: false,
        documentFileId: 'file-1',
      });

      // vContract party validation errors: missing profile, missing address codes, missing catalog, external party, provider VcontractApiError
      h.setContract({ status: 'DRAFT' });
      h.prismaMock.user.findUnique.mockResolvedValueOnce({ id: 'u-buyer', profile: null });
      await expect(h.svc.send(adminActor, 'con-1', { autoStart: false })).rejects.toBeInstanceOf(
        BadRequestException,
      );

      h.prismaMock.user.findUnique.mockResolvedValueOnce({
        id: 'u-buyer',
        email: 'b@cvc.vn',
        profile: { displayName: 'Buyer', orgType: 'INDIVIDUAL' },
        addresses: [{ cityCode: '', districtCode: '', wardCode: '', phone: '090' }],
        kycSubmissions: [],
      });
      await expect(h.svc.send(adminActor, 'con-1', { autoStart: false })).rejects.toBeInstanceOf(
        BadRequestException,
      );

      h.prismaMock.vcontractWard.findUnique.mockResolvedValueOnce(null);
      await expect(h.svc.send(adminActor, 'con-1', { autoStart: false })).rejects.toBeInstanceOf(
        BadRequestException,
      );

      // External non-CVC party without userId must fail on vcontract driver
      h.setContract({
        status: 'DRAFT',
        parties: [
          {
            id: 'p-ext',
            contractId: 'con-1',
            role: 'supplier',
            displayName: 'Foreign Supplier',
            userId: null,
            partyType: 'organization',
            documentNumber: 'CN-999',
            signOrder: 1,
            signFree: false,
            signStatus: 'PENDING',
          },
        ],
      });
      await expect(h.svc.send(adminActor, 'con-1', { autoStart: false })).rejects.toBeInstanceOf(
        BadRequestException,
      );

      // Provider VcontractApiError mapped to BadRequestException
      h.setContract({ status: 'DRAFT' });
      (h.providerMock.submit as jest.Mock).mockRejectedValueOnce(
        new VcontractApiError('0x99', 'Quota exceeded'),
      );
      await expect(h.svc.send(adminActor, 'con-1', { autoStart: false })).rejects.toBeInstanceOf(
        BadRequestException,
      );

      // Duplicate party documents, missing CVC doc, empty parties, individual missing identity
      h.setContract({
        status: 'DRAFT',
        parties: [
          {
            id: 'p1',
            contractId: 'con-1',
            role: 'buyer',
            displayName: 'B1',
            userId: 'u-buyer',
            documentNumber: '0312345678',
            signOrder: 1,
            signStatus: 'PENDING',
          },
          {
            id: 'p2',
            contractId: 'con-1',
            role: 'cvc',
            displayName: 'CVC',
            userId: null,
            documentNumber: '0312345678',
            signOrder: 2,
            signStatus: 'PENDING',
          },
        ],
      });
      await expect(h.svc.send(adminActor, 'con-1', { autoStart: false })).rejects.toBeInstanceOf(
        BadRequestException,
      );

      h.setContract({ status: 'DRAFT', parties: [] });
      await expect(h.svc.send(adminActor, 'con-1', { autoStart: false })).rejects.toBeInstanceOf(
        BadRequestException,
      );

      h.configMap['contract.vcontract.creator.documentNumber'] = '';
      h.setContract({
        status: 'DRAFT',
        parties: [
          {
            id: 'p-cvc-nodoc',
            contractId: 'con-1',
            role: 'cvc',
            displayName: 'CVC',
            userId: null,
            documentNumber: null,
            signOrder: 1,
            signStatus: 'PENDING',
          },
        ],
      });
      await expect(h.svc.send(adminActor, 'con-1', { autoStart: false })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      h.configMap['contract.vcontract.creator.documentNumber'] = '0109998887';

      // signLink manual driver, supplier party selection, missing partyId, forbidden partyId
      const hm = createHarness('manual');
      hm.setContract({
        status: 'PENDING_SIGNATURE',
        providerRequestCode: 'REQ-M',
        providerContractCode: 'CON-M',
        parties: [
          {
            id: 'p-sup',
            contractId: 'con-1',
            role: 'supplier',
            displayName: 'NCC',
            userId: null,
            documentNumber: 'SUP-1',
            signOrder: 1,
            signStatus: 'PENDING',
          },
          {
            id: 'p-buy2',
            contractId: 'con-1',
            role: 'buyer',
            displayName: 'Buyer',
            userId: 'u-buyer',
            documentNumber: 'BUY-1',
            signOrder: 1,
            signStatus: 'PENDING',
          },
        ],
      });
      expect((await hm.svc.signLink(supplierActor, 'con-1')).driver).toBe('manual');
      await expect(hm.svc.signLink(buyerActor, 'con-1', 'missing-party')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(hm.svc.signLink(buyerActor, 'con-1', 'p-sup')).rejects.toBeInstanceOf(
        ForbiddenException,
      );

      // syncSignedFile edge branches & processProviderEvent edge branches
      hm.setContract({
        status: 'PENDING_SIGNATURE',
        providerRequestCode: null,
        providerContractCode: null,
      });
      await expect(hm.svc.syncSignedFile('con-1')).rejects.toBeInstanceOf(ConflictException);
      hm.setContract({
        status: 'PENDING_SIGNATURE',
        providerRequestCode: 'R1',
        providerContractCode: 'C1',
      });
      expect(await hm.svc.syncSignedFile('con-1')).toEqual({ skipped: true, driver: 'manual' });

      h.setContract({
        status: 'PENDING_SIGNATURE',
        provider: 'vcontract',
        providerRequestCode: 'R1',
        providerContractCode: 'C1',
      });
      (h.providerMock.downloadSigned as jest.Mock).mockResolvedValueOnce(null);
      expect(await h.svc.syncSignedFile('con-1')).toEqual({ skipped: true, reason: 'NO_FILE' });

      h.prismaMock.providerEvent.findUnique.mockResolvedValueOnce(null);
      expect(await h.svc.processProviderEvent('ev-missing')).toEqual({
        ok: false,
        reason: 'EVENT_NOT_FOUND',
      });

      h.prismaMock.providerEvent.findUnique.mockResolvedValueOnce({
        id: 'ev-done',
        processStatus: 'PROCESSED',
      });
      expect(await h.svc.processProviderEvent('ev-done')).toEqual({
        ok: true,
        alreadyProcessed: true,
      });

      h.prismaMock.providerEvent.findUnique.mockResolvedValueOnce({
        id: 'ev-orphan',
        processStatus: 'PENDING',
        contractCode: 'ORPHAN',
        payload: { contractCode: 'ORPHAN' },
      });
      h.prismaMock.contract.findFirst.mockResolvedValueOnce(null);
      expect(await h.svc.processProviderEvent('ev-orphan')).toEqual({
        ok: false,
        reason: 'CONTRACT_NOT_FOUND',
      });

      // Terminal contract ignores late REJECTED callback without reopening
      h.setContract({
        status: 'SIGNED',
        provider: 'vcontract',
        providerRequestCode: 'R1',
        providerContractCode: 'C1',
      });
      h.prismaMock.providerEvent.findUnique.mockResolvedValueOnce({
        id: 'ev-late',
        processStatus: 'PENDING',
        contractCode: 'C1',
        payload: { contractCode: 'C1', contractStatus: 'REJECTED', message: 'Late reject' },
      });
      h.prismaMock.contract.findFirst.mockResolvedValueOnce(h.getContract());
      await h.svc.processProviderEvent('ev-late');
      expect(h.getContract().status).toBe('SIGNED');

      // Active contract transitions to REJECTED on provider REJECTED callback
      h.setContract({
        status: 'PENDING_SIGNATURE',
        provider: 'vcontract',
        providerRequestCode: 'R1',
        providerContractCode: 'C1',
      });
      h.prismaMock.providerEvent.findUnique.mockResolvedValueOnce({
        id: 'ev-rej',
        processStatus: 'PENDING',
        contractCode: 'C1',
        payload: { contractCode: 'C1', contractStatus: 'REJECTED', message: 'Declined' },
      });
      h.prismaMock.contract.findFirst.mockResolvedValueOnce(h.getContract());
      await h.svc.processProviderEvent('ev-rej');
      expect(h.getContract().status).toBe('REJECTED');
    });
  });
});
