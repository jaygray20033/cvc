import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { verify } from '@node-rs/argon2';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { S3Service } from '../common/storage/s3.service';
import { NOTIFICATION_TEMPLATES } from '../notifications/notification-templates';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  ensureContractTemplates,
  ensureProductionAdmin,
  ensureSettings,
  isProductionSeedMode,
  provisionInitialAccounts,
} from './admin-bootstrap.helpers';

const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const TAG = `${Date.now().toString(36).toUpperCase()}${Math.floor(Math.random() * 900 + 100)}`;
const EMAIL_PREFIX = `p10-${TAG.toLowerCase()}-`;

interface TestUser {
  id: string;
  email: string;
  accessToken: string;
}

function escapeXml(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function colLetters(idx: number): string {
  let n = idx + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function buildMinimalXlsx(rows: string[][]): Buffer {
  const sharedStrings: string[] = [];
  const sharedIndex = new Map<string, number>();
  const getSharedIdx = (text: string): number => {
    const hit = sharedIndex.get(text);
    if (hit !== undefined) return hit;
    const idx = sharedStrings.length;
    sharedStrings.push(text);
    sharedIndex.set(text, idx);
    return idx;
  };

  const rowXml = rows
    .map((cells, rIdx) => {
      const rNum = rIdx + 1;
      const cellXml = cells
        .map((cell, cIdx) => {
          const ref = `${colLetters(cIdx)}${rNum}`;
          const sIdx = getSharedIdx(String(cell ?? ''));
          return `<c r="${ref}" t="s"><v>${sIdx}</v></c>`;
        })
        .join('');
      return `<row r="${rNum}">${cellXml}</row>`;
    })
    .join('');

  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXml}</sheetData></worksheet>`;
  const sharedXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">${sharedStrings.map((s) => `<si><t>${escapeXml(s)}</t></si>`).join('')}</sst>`;

  const files: Array<{ name: string; data: Buffer }> = [
    { name: 'xl/sharedStrings.xml', data: Buffer.from(sharedXml, 'utf8') },
    { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(sheetXml, 'utf8') },
  ];

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const compressed = deflateRawSync(file.data);

    const localHeader = Buffer.alloc(30 + nameBuf.length);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(0, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(file.data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    nameBuf.copy(localHeader, 30);

    const centralHeader = Buffer.alloc(46 + nameBuf.length);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(0, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(file.data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    nameBuf.copy(centralHeader, 46);

    localParts.push(localHeader, compressed);
    centralParts.push(centralHeader);
    offset += localHeader.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectTsFiles(full));
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts')) {
      out.push(full);
    }
  }
  return out;
}

describeDb(
  'Phase 10 Content, Bulk Import, Bilingual Contracts & Notification Catalog (C1–C8)',
  () => {
    let app: INestApplication;
    let prisma: PrismaService;
    let tokens: TokenService;
    let s3: S3Service;
    let notifications: NotificationsService;

    let adminOps: TestUser;
    let adminFinanceOnly: TestUser;
    let retailerOwner: TestUser;
    let buyerUser: TestUser;
    let categorySlug: string;
    let categoryId: string;

    const createdProductSkus: string[] = [];
    const createdSupplierCodes: string[] = [];
    const createdStoreCodes: string[] = [];
    const createdOrderIds: string[] = [];

    async function createUser(roles: string[], adminGroups: string[] = []): Promise<TestUser> {
      const email = `${EMAIL_PREFIX}${randomUUID().slice(0, 8)}@cvc.vn`;
      const user = await prisma.user.create({
        data: {
          email,
          passwordHash: 'argon2id-test-hash',
          emailVerifiedAt: new Date(),
          status: 'ACTIVE',
        },
      });
      const combinedRoles = [...new Set([...roles, ...adminGroups])];
      await prisma.userRole.createMany({
        data: combinedRoles.map((role) => ({ userId: user.id, role })),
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

    const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.accessToken}` });
    const api = () => request(app.getHttpServer());

    beforeAll(async () => {
      const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
      app = mod.createNestApplication();
      app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
      await app.init();

      prisma = app.get(PrismaService);
      tokens = app.get(TokenService);
      s3 = app.get(S3Service);
      notifications = app.get(NotificationsService);

      await ensureSettings(prisma);
      await ensureContractTemplates(prisma);

      adminOps = await createUser(['admin'], ['admin_ops', 'admin_super']);
      adminFinanceOnly = await createUser(['admin'], ['admin_finance']);
      retailerOwner = await createUser(['retailer']);
      buyerUser = await createUser(['buyer']);

      categorySlug = `p10-cat-${TAG.toLowerCase()}`;
      const cat = await prisma.category.create({
        data: {
          name: `Danh mục P10 ${TAG}`,
          slug: categorySlug,
          sortIndex: 99,
        },
      });
      categoryId = cat.id;
    });

    afterAll(async () => {
      for (const orderId of createdOrderIds) {
        const contracts = await prisma.contract.findMany({
          where: { ownerType: 'sourcing_order', ownerId: orderId },
          select: { id: true },
        });
        for (const c of contracts) {
          await prisma.contractSignature.deleteMany({ where: { contractId: c.id } });
          await prisma.contractParty.deleteMany({ where: { contractId: c.id } });
          await prisma.contractVersion.deleteMany({ where: { contractId: c.id } });
          await prisma.contract.deleteMany({ where: { id: c.id } });
        }
        await prisma.orderCustomerInfo.deleteMany({ where: { orderId } });
        await prisma.order.deleteMany({ where: { id: orderId } });
      }
      if (createdProductSkus.length > 0) {
        const prods = await prisma.product.findMany({
          where: { sku: { in: createdProductSkus } },
          select: { id: true },
        });
        const pIds = prods.map((p) => p.id);
        await prisma.supplierProduct.deleteMany({ where: { productId: { in: pIds } } });
        await prisma.productImage.deleteMany({ where: { productId: { in: pIds } } });
        await prisma.searchDocument.deleteMany({
          where: { entityType: 'product', entityId: { in: pIds } },
        });
        await prisma.product.deleteMany({ where: { id: { in: pIds } } });
      }
      if (createdStoreCodes.length > 0) {
        await prisma.store.deleteMany({ where: { code: { in: createdStoreCodes } } });
      }
      if (createdSupplierCodes.length > 0) {
        const sups = await prisma.supplier.findMany({
          where: { businessRegNo: { in: createdSupplierCodes } },
          select: { id: true },
        });
        const sIds = sups.map((s) => s.id);
        await prisma.supplierAccount.deleteMany({ where: { supplierId: { in: sIds } } });
        await prisma.supplier.deleteMany({ where: { id: { in: sIds } } });
      }
      await prisma.partnerBanner.deleteMany({ where: { name: { contains: TAG } } });
      if (categoryId) {
        await prisma.category.deleteMany({ where: { id: categoryId } });
      }
      const testUsers = await prisma.user.findMany({
        where: { email: { startsWith: EMAIL_PREFIX } },
        select: { id: true },
      });
      const uIds = testUsers.map((u) => u.id);
      if (uIds.length > 0) {
        await prisma.fileObject.deleteMany({ where: { ownerId: { in: uIds } } });
        await prisma.emailDeliveryLog.deleteMany({ where: { userId: { in: uIds } } });
        await prisma.wallet.deleteMany({ where: { userId: { in: uIds } } });
        await prisma.supplierAccount.deleteMany({ where: { userId: { in: uIds } } });
        await prisma.user.deleteMany({ where: { id: { in: uIds } } });
      }
      await app.close();
    });

    it('C1: enforces admin_ops/admin_super RBAC and serves downloadable CSV templates + column guides', async () => {
      const forbidden = await api()
        .get('/api/v1/admin/imports/products/template')
        .set(auth(adminFinanceOnly));
      expect(forbidden.status).toBe(403);

      for (const entity of ['products', 'suppliers', 'stores'] as const) {
        const res = await api().get(`/api/v1/admin/imports/${entity}/template`).set(auth(adminOps));
        expect(res.status).toBe(200);
        expect(res.body.entity).toBe(entity);
        expect(res.body.columns.length).toBeGreaterThanOrEqual(4);
        expect(res.body.csvText).toContain(res.body.columns[0].name);
      }

      const rawCsv = await api()
        .get('/api/v1/admin/imports/products/template?download=1')
        .set(auth(adminOps));
      expect(rawCsv.status).toBe(200);
      expect(rawCsv.headers['content-type']).toContain('text/csv');
      expect(rawCsv.text).toContain('sku,name,categorySlug,moq');
    });

    it('C1: dryRun previews rows + Vietnamese validation errors without mutating DB, onError=abort rolls back, and CSV + XLSX imports upsert idempotently', async () => {
      const sku1 = `CVC-P10-${TAG.slice(-6)}-1`;
      const sku2 = `CVC-P10-${TAG.slice(-6)}-2`;
      const supCode = `SUP-P10-${TAG}`;
      const storeCode = `ST-P10-${TAG}`;
      createdProductSkus.push(sku1, sku2);
      createdSupplierCodes.push(supCode);
      createdStoreCodes.push(storeCode);

      // 1) Dry-run with invalid rows -> reports Vietnamese errors per rowNo + field and writes 0 rows
      const mixedCsv = [
        'sku,name,categorySlug,moq,leadTimeDays,priceRef,currency,status',
        `${sku1},Túi vải đay xuất khẩu,${categorySlug},300,15,18.5,CNY,PUBLISHED`,
        `BAD_SKU,,unknown-slug,-10,500,-5,USD,PUBLISHED`,
      ].join('\n');

      const dryRes = await api()
        .post('/api/v1/admin/imports/products')
        .set(auth(adminOps))
        .send({ fileName: 'products-mixed.csv', csvText: mixedCsv, dryRun: true });
      expect(dryRes.status).toBe(200);
      expect(dryRes.body.dryRun).toBe(true);
      expect(dryRes.body.totalRows).toBe(2);
      expect(dryRes.body.validRows).toBe(1);
      expect(dryRes.body.invalidRows).toBe(1);
      expect(
        dryRes.body.errors.some(
          (e: { rowNo: number; field: string }) => e.rowNo === 3 && e.field === 'sku',
        ),
      ).toBe(true);
      expect(
        dryRes.body.errors.some(
          (e: { rowNo: number; field: string }) => e.rowNo === 3 && e.field === 'categorySlug',
        ),
      ).toBe(true);
      expect(
        dryRes.body.errors.some(
          (e: { rowNo: number; field: string }) => e.rowNo === 3 && e.field === 'moq',
        ),
      ).toBe(true);

      expect(await prisma.product.findUnique({ where: { sku: sku1 } })).toBeNull();

      // 2) onError='abort' with invalid row rejects the entire batch without creating sku1
      const abortRes = await api().post('/api/v1/admin/imports/products').set(auth(adminOps)).send({
        fileName: 'products-mixed.csv',
        csvText: mixedCsv,
        dryRun: false,
        onError: 'abort',
      });
      expect(abortRes.status).toBe(400);
      expect(await prisma.product.findUnique({ where: { sku: sku1 } })).toBeNull();

      // 3) Import Suppliers via real .xlsx workbook -> creates 1, repeat updates 1 idempotently
      const supXlsx1 = buildMinimalXlsx([
        ['code', 'name', 'country', 'province', 'contactName', 'contactPhone', 'email'],
        [
          supCode,
          `Ningbo Eco Factory ${TAG}`,
          'CN',
          'Ninh Ba',
          'Chen Wei',
          '+8613800138999',
          'sales@ningbo-eco.example',
        ],
      ]);
      const supCreateRes = await api()
        .post('/api/v1/admin/imports/suppliers')
        .set(auth(adminOps))
        .send({
          fileName: 'suppliers.xlsx',
          contentBase64: supXlsx1.toString('base64'),
          dryRun: false,
        });
      expect(supCreateRes.status).toBe(200);
      expect(supCreateRes.body).toMatchObject({ created: 1, updated: 0, skipped: 0 });

      const supXlsx2 = buildMinimalXlsx([
        ['code', 'name', 'country', 'province', 'contactName', 'contactPhone', 'email'],
        [
          supCode,
          `Ningbo Eco Factory ${TAG} Updated`,
          'CN',
          'Chiết Giang',
          'Chen Wei',
          '+8613800138999',
          'sales@ningbo-eco.example',
        ],
      ]);
      const supUpdateRes = await api()
        .post('/api/v1/admin/imports/suppliers')
        .set(auth(adminOps))
        .send({
          fileName: 'suppliers-v2.xlsx',
          contentBase64: supXlsx2.toString('base64'),
          dryRun: false,
        });
      expect(supUpdateRes.status).toBe(200);
      expect(supUpdateRes.body).toMatchObject({ created: 0, updated: 1, skipped: 0 });

      // 4) Import Products via .xlsx linked to supplierCode + repeat CSV update + skip mode
      const prodXlsx = buildMinimalXlsx([
        [
          'sku',
          'name',
          'categorySlug',
          'moq',
          'leadTimeDays',
          'priceRef',
          'currency',
          'status',
          'supplierCode',
        ],
        [
          sku1,
          'Túi vải đay xuất khẩu',
          categorySlug,
          '300',
          '15',
          '18.5',
          'CNY',
          'PUBLISHED',
          supCode,
        ],
        [
          sku2,
          'Hộp giấy cứng nắp nam châm',
          categorySlug,
          '500',
          '20',
          '9.2',
          'CNY',
          'PUBLISHED',
          supCode,
        ],
      ]);
      const prodCreateRes = await api()
        .post('/api/v1/admin/imports/products')
        .set(auth(adminOps))
        .send({
          fileName: 'products.xlsx',
          contentBase64: prodXlsx.toString('base64'),
          dryRun: false,
        });
      expect(prodCreateRes.status).toBe(200);
      expect(prodCreateRes.body).toMatchObject({ created: 2, updated: 0, skipped: 0 });

      const prodRepeatSkipCsv = [
        'sku,name,categorySlug,moq,leadTimeDays,priceRef,currency,status',
        `${sku1},Túi vải đay xuất khẩu Cao Cấp,${categorySlug},250,14,19.0,CNY,PUBLISHED`,
        `INVALID-SKU,Dòng lỗi bỏ qua,${categorySlug},-1,10,5,CNY,DRAFT`,
      ].join('\n');
      const prodSkipRes = await api()
        .post('/api/v1/admin/imports/products')
        .set(auth(adminOps))
        .send({
          fileName: 'products-update.csv',
          csvText: prodRepeatSkipCsv,
          dryRun: false,
          onError: 'skip',
        });
      expect(prodSkipRes.status).toBe(200);
      expect(prodSkipRes.body).toMatchObject({ created: 0, updated: 1, skipped: 1 });

      const updatedProd = await prisma.product.findUniqueOrThrow({ where: { sku: sku1 } });
      expect(updatedProd.name).toBe('Túi vải đay xuất khẩu Cao Cấp');
      expect(updatedProd.moq).toBe(250);

      // 5) Import Stores via CSV + repeat idempotent update
      const storesCsv1 = [
        'code,name,province,district,address,phone,ownerEmail,isActive',
        `${storeCode},Điểm bán P10 ${TAG},TP. Hồ Chí Minh,Quận 7,100 Nguyễn Lương Bằng,0909111222,${retailerOwner.email},true`,
      ].join('\n');
      const storeRes1 = await api()
        .post('/api/v1/admin/imports/stores')
        .set(auth(adminOps))
        .send({ fileName: 'stores.csv', csvText: storesCsv1, dryRun: false });
      expect(storeRes1.status).toBe(200);
      expect(storeRes1.body).toMatchObject({ created: 1, updated: 0, skipped: 0 });

      const storeRes2 = await api()
        .post('/api/v1/admin/imports/stores')
        .set(auth(adminOps))
        .send({
          fileName: 'stores.csv',
          csvText: storesCsv1.replace('100 Nguyễn Lương Bằng', '200 Nguyễn Lương Bằng'),
          dryRun: false,
        });
      expect(storeRes2.status).toBe(200);
      expect(storeRes2.body).toMatchObject({ created: 0, updated: 1, skipped: 0 });

      const auditCount = await prisma.auditLog.count({
        where: { actorId: adminOps.id, action: 'admin.bulk_import' },
      });
      expect(auditCount).toBeGreaterThanOrEqual(5);
    });

    it('C2 & C3: stores image license provenance on ProductImage and written consent metadata on PartnerBanner', async () => {
      const sku = `CVC-C2-${TAG.slice(-6)}`;
      createdProductSkus.push(sku);
      const prod = await prisma.product.create({
        data: {
          sku,
          name: `Sản phẩm C2 ${TAG}`,
          categoryId,
          moq: 100,
          status: 'DRAFT',
        },
      });
      const fileObj = await prisma.fileObject.create({
        data: {
          ownerType: 'user',
          ownerId: adminOps.id,
          bucket: 'cvc-public',
          s3Key: `catalog/p10-${TAG}.jpg`,
          purpose: 'product_image',
          declaredMime: 'image/jpeg',
          detectedMime: 'image/jpeg',
          sizeBytes: 12_345,
          status: 'READY',
          scanStatus: 'CLEAN',
        },
      });

      const imgRes = await api()
        .post(`/api/v1/admin/products/${prod.id}/images`)
        .set(auth(adminOps))
        .send({
          fileObjectIds: [fileObj.id],
          sourceUrl: 'https://cvc.vn/assets/shoot-2026-12',
          licenseType: 'CVC_ORIGINAL',
          licenseHolder: 'Công ty TNHH CVC',
        });
      expect(imgRes.status).toBe(200);

      const savedImg = await prisma.productImage.findFirstOrThrow({
        where: { productId: prod.id, fileObjectId: fileObj.id },
      });
      expect(savedImg.licenseType).toBe('CVC_ORIGINAL');
      expect(savedImg.sourceUrl).toBe('https://cvc.vn/assets/shoot-2026-12');
      expect(savedImg.licenseHolder).toBe('Công ty TNHH CVC');
      expect(savedImg.licenseVerifiedAt).not.toBeNull();

      const bannerRes = await api()
        .post('/api/v1/admin/partner-banners')
        .set(auth(adminOps))
        .send({
          partnerType: 'SUPPLIER',
          name: `Partner Banner ${TAG}`,
          position: 'HOME_TOP',
          linkUrl: '/market?tab=stores',
          consentReference: `EMAIL-CONSENT-${TAG}`,
        });
      expect(bannerRes.status).toBe(201);
      expect(bannerRes.body.consentReference).toBe(`EMAIL-CONSENT-${TAG}`);
      expect(bannerRes.body.consentConfirmedAt).toBeTruthy();
    });

    it('C1 & C8: enforces production seed safety (no Dev@123456, no @cvc.dev) and provisions initial accounts with setup tokens', async () => {
      expect(isProductionSeedMode({ NODE_ENV: 'production' }, [])).toBe(true);
      expect(isProductionSeedMode({ SEED_MODE: 'production' }, [])).toBe(true);
      expect(isProductionSeedMode({ NODE_ENV: 'development' }, ['node', 'seed.ts', '--prod'])).toBe(
        true,
      );
      expect(isProductionSeedMode({ NODE_ENV: 'development' }, ['node', 'seed.ts'])).toBe(false);

      await expect(
        ensureProductionAdmin(prisma, { INITIAL_ADMIN_EMAIL: 'admin@cvc.dev' }),
      ).rejects.toThrow(/@cvc\.dev/);

      await expect(
        ensureProductionAdmin(prisma, {
          INITIAL_ADMIN_EMAIL: `${EMAIL_PREFIX}badpw@cvc.vn`,
          INITIAL_ADMIN_PASSWORD: 'Dev@123456',
        }),
      ).rejects.toThrow(/forbidden/i);

      const prodAdminEmail = `${EMAIL_PREFIX}prodadmin@cvc.vn`;
      const prodCountBefore = await prisma.product.count();
      const adminRes = await ensureProductionAdmin(prisma, {
        INITIAL_ADMIN_EMAIL: prodAdminEmail,
        INITIAL_ADMIN_NAME: 'Production Super Admin',
      });
      const prodCountAfter = await prisma.product.count();
      expect(prodCountAfter).toBe(prodCountBefore); // Zero sample products created!
      expect(adminRes?.created).toBe(true);
      expect(adminRes?.setupTokenIssued).toBe(true);
      expect(adminRes?.setupToken).toHaveLength(64);

      const savedProdAdmin = await prisma.user.findUniqueOrThrow({
        where: { email: prodAdminEmail },
      });
      expect(await verify(savedProdAdmin.passwordHash!, 'Dev@123456')).toBe(false);

      const pilotCode = `SUP-C8-${TAG}`;
      createdSupplierCodes.push(pilotCode);
      const provisioned = await provisionInitialAccounts(
        prisma,
        [
          {
            email: `${EMAIL_PREFIX}sales@cvc.vn`,
            displayName: 'Chuyên viên Kinh doanh C8',
            role: 'sales',
          },
          {
            email: `${EMAIL_PREFIX}inspector@cvc.vn`,
            displayName: 'Kiểm định viên C8',
            role: 'inspector',
          },
          {
            email: `${EMAIL_PREFIX}pilot@factory.cn`,
            displayName: 'Pilot Supplier C8',
            role: 'supplier',
            supplier: {
              code: pilotCode,
              name: `Pilot OEM ${TAG}`,
              country: 'CN',
              province: 'Thâm Quyến',
            },
          },
        ],
        { appUrl: 'https://cvc.vn' },
      );
      expect(provisioned).toHaveLength(3);
      expect(provisioned[0].totpRequired).toBe(true);
      expect(provisioned[0].setupUrl).toContain('https://cvc.vn/reset-password?token=');
      expect(provisioned[2].supplierId).toBeTruthy();

      // Idempotent second run does not recreate accounts
      const secondRun = await provisionInitialAccounts(prisma, [
        {
          email: `${EMAIL_PREFIX}sales@cvc.vn`,
          displayName: 'Chuyên viên Kinh doanh C8',
          role: 'sales',
        },
      ]);
      expect(secondRun[0].created).toBe(false);
    });

    it('C5: renders bilingual VI–EN Sourcing contract with valid %PDF- output for foreign suppliers', async () => {
      const supCode = `SUP-C5-${TAG}`;
      createdSupplierCodes.push(supCode);
      const foreignSupplier = await prisma.supplier.create({
        data: {
          businessRegNo: supCode,
          name: `Shenzhen Smart Manufacturing ${TAG}`,
          country: 'CN',
          province: 'Shenzhen',
          contactName: 'Li Ming',
          contactPhone: '+8613900001111',
          status: 'ACTIVE',
        },
      });

      const order = await prisma.order.create({
        data: {
          orderNo: `CVC-ORD-P10-${TAG}`,
          buyerId: buyerUser.id,
          supplierId: foreignSupplier.id,
          status: 'CONTRACT',
          stageIndex: 2,
          totalAmount: 250_000_000,
          depositAmount: 75_000_000,
          currency: 'VND',
        },
      });
      createdOrderIds.push(order.id);

      await prisma.orderCustomerInfo.create({
        data: {
          orderId: order.id,
          orgType: 'COMPANY',
          legalName: 'Công ty TNHH Thương Mại Minh Phát',
          taxId: '0312345678',
          representativeName: 'Nguyễn Minh Phát',
          address: '15 Lê Duẩn, Quận 1, TP. Hồ Chí Minh',
        },
      });

      const createRes = await api()
        .post('/api/v1/admin/contracts/from-owner')
        .set(auth(adminOps))
        .send({
          ownerType: 'sourcing_order',
          ownerId: order.id,
          autoRender: true,
        });
      expect(createRes.status).toBe(201);
      const contractId = createRes.body.id as string;
      expect(createRes.body.hasDocument).toBe(true);

      const latestVersion = await prisma.contractVersion.findFirstOrThrow({
        where: { contractId },
        orderBy: { version: 'desc' },
      });
      expect(latestVersion.content).toContain('SOURCING FACILITATION AND GOODS SALE CONTRACT');
      expect(latestVersion.content).toContain('Điều 1 / Article 1');
      expect(latestVersion.content).toContain('8-stage workflow');
      expect(latestVersion.content).toContain(foreignSupplier.name);
      expect(latestVersion.pdfFileKey).toBeTruthy();

      const pdfBuf = await s3.getObjectBuffer(s3.privateBucket, latestVersion.pdfFileKey!);
      expect(pdfBuf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(pdfBuf.length).toBeGreaterThan(1500);
    });

    it('C6: resolves every emitted notification key across shipments/suppliers/sourcing/deal-rooms/production without generic fallback', async () => {
      const srcRoot = join(process.cwd(), 'src');
      const dirsToAudit = [
        'shipments',
        'suppliers',
        'sourcing',
        'deal-rooms',
        'production',
        'samples',
        'withdrawals',
        'claims',
      ];
      const emittedKeys = new Set<string>();
      for (const sub of dirsToAudit) {
        for (const file of collectTsFiles(join(srcRoot, sub))) {
          const content = readFileSync(file, 'utf8');
          const re =
            /(?:notifications\.emit|notify\w+|emitToEmail)\s*\([^)]*?'([a-z_]+\.[a-z0-9_]+)'/g;
          let match: RegExpExecArray | null;
          while ((match = re.exec(content))) {
            emittedKeys.add(match[1]);
          }
        }
      }
      expect(emittedKeys.size).toBeGreaterThanOrEqual(25);
      for (const key of emittedKeys) {
        expect(NOTIFICATION_TEMPLATES[key]).toBeDefined();
      }

      const c6EmailRequired = [
        'shipment.created',
        'shipment.delivered',
        'order.receipt_confirmed',
        'shipping.stale',
        'supplier.bank_verification_needed',
        'sourcing.request_invited',
        'sourcing.quote_received',
        'sourcing.quote_selected',
        'sourcing.quote_rejected',
        'sourcing.room_opened',
        'sourcing.room_ready',
        'deal.offer_received',
        'deal.offer_accepted',
        'deal.offer_rejected',
        'deal.terms_confirm_needed',
        'deal.terms_locked',
        'order.status_changed',
        'sample.requested',
        'sample.sent',
        'sample.delivered',
        'sample.revision_requested',
        'sample.approved',
        'withdrawal.requested',
        'withdrawal.cancelled',
        'claim.topup_delivered',
        'support.ticket_replied',
        'report.export_ready',
      ];

      for (const key of c6EmailRequired) {
        const tpl = NOTIFICATION_TEMPLATES[key];
        expect(tpl).toBeDefined();
        expect(tpl.channels).toEqual(expect.arrayContaining(['in_app', 'email']));
        const rendered = tpl.render({
          orderNo: 'CVC-ORD-999',
          requestNo: 'CVC-RFQ-999',
          title: 'Áo khoác đồng phục',
          carrier: 'SF Express',
          trackingNo: 'SF123456789',
          supplierName: 'Xưởng Dệt Hải Châu',
          bankName: 'Bank of China',
          accountNoLast4: '8899',
          unitPrice: '95.000',
          totalAmount: '95.000.000',
          currency: 'VND',
          quantity: 1000,
          version: 2,
          from: 'PRODUCTION',
          to: 'QC',
          sampleNo: 'SMP-01',
          round: 1,
          withdrawalNo: 'WD-001',
          amount: '5.000.000',
          referenceCode: 'CVC-WD-001',
          claimNo: 'CLM-001',
          missingQuantity: 12,
          ticketNo: 'SUP-001',
          subject: 'Hỗ trợ chứng từ',
          reportType: 'REVENUE',
          format: 'xlsx',
        });
        expect(rendered.title).not.toBe('Thông báo từ CVC');
        expect(rendered.body).not.toContain('{"');
        expect(rendered.emailSubject).toBeTruthy();
        expect(rendered.emailHtml).toContain('<!DOCTYPE html>');
        expect(rendered.emailHtml).toContain('<table role="presentation"');
      }

      // Verify end-to-end DB emit for previously missing event (`shipment.created`)
      await notifications.emit('shipment.created', buyerUser.id, {
        orderNo: `CVC-ORD-${TAG}`,
        carrier: 'SF Express',
        trackingNo: 'SF99887766',
      });
      const savedNotif = await prisma.notification.findFirstOrThrow({
        where: { userId: buyerUser.id, event: 'shipment.created' },
        orderBy: { createdAt: 'desc' },
      });
      expect(savedNotif.title).toContain('mã vận đơn');
      expect(savedNotif.body).toContain('SF99887766');
    });
  },
);
