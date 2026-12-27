import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { hash } from '@node-rs/argon2';
import { Prisma, PrismaClient } from '@prisma/client';

import {
  ensureContractTemplates,
  ensureProductionAdmin,
  ensureSettings,
  isProductionSeedMode,
  runProductionSeed,
} from '../src/admin/admin-bootstrap.helpers';
import { ensureSupplierWarehouse } from '../src/suppliers/supplier-warehouse';

export {
  ensureContractTemplates,
  ensureProductionAdmin,
  ensureSettings,
  isProductionSeedMode,
  runProductionSeed,
};

// Full dev/staging seed (P3.12 + Phase 4–6B enrichment).
// - production: strictly bootstrap admin, roles, system settings, and FX rate ONLY.
// - dev/staging: idempotently seeds all 7 role accounts (`Dev@123456`), 18 suppliers,
//   9 categories, 30 products (+ search index & specs), 4 supplier storefronts,
//   partner banners, 20 retail stores, 3 campaigns, participations, allocations,
//   inventory lots/movements/balances, resale listings, POS sales, RFQs + quotes,
//   active Order + Deal Room + shipment stops, CRM contacts, field inspection,
//   QC checklist/report, showroom visit, support ticket, CVC receiving bank account,
//   and money conservation check.

const prisma = new PrismaClient();

const ARGON2_OPTIONS = { timeCost: 2, memoryCost: 19456, parallelism: 1 } as const;
const SEED_NOTE = 'SEED_DEV';

function encryptAesGcm(plaintext: string, secret: string): string {
  const key = createHash('sha256').update(secret, 'utf8').digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function searchNormalize(value: unknown): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------------------
// H3 — real Excel catalogue seed (`docs/demo sản phẩm mua hộ bán giùm.xlsx`).
// The extractor writes `prisma/seed-data/excel-catalog.json` + WebP images under
// `apps/web/public/seed/excel`. Seeding stays idempotent and only runs in
// dev/staging (production short-circuits before seedDevDataset()).
// ---------------------------------------------------------------------------

type ExcelSeedImage = {
  src: string;
  thumb: string;
  source: 'excel' | 'category' | 'placeholder';
  imageId?: number;
};

type ExcelSeedProduct = {
  sku: string;
  name: string;
  categorySlug: string;
  sheetName: string;
  rowIndex: number;
  costPriceCny: number | null;
  supplierName: string | null;
  moq: number;
  leadTimeDays: number;
  spec: string;
  description: string;
  specs: Array<{ label: string; value: string }>;
  options: Array<{ label: string; values: string[] }>;
  packagingInfo: string | null;
  deliveryInfo: string | null;
  certificationInfo: string | null;
  images: ExcelSeedImage[];
};

type ExcelSeedCategory = {
  sortIndex: number;
  name: string;
  slug: string;
  nameZh: string;
  nameEn: string;
  keywords: string[];
  cnTeamCode: string;
  productCount: number;
};

type ExcelSeedSupplier = { name: string; productCount: number; sampleSkus: string[] };

type ExcelCatalogSeed = {
  version: number;
  generatedAt: string;
  fx: { currency: 'CNY'; defaultRate: number };
  categories: ExcelSeedCategory[];
  suppliers: ExcelSeedSupplier[];
  products: ExcelSeedProduct[];
  stats: {
    categories: number;
    products: number;
    suppliers: number;
    embeddedImagesTotal: number;
    embeddedImagesProcessed: number;
    productsWithEmbeddedImage: number;
    productsUsingCategoryImage: number;
    productsUsingPlaceholder: number;
    failedImages: number;
  };
};

function loadExcelCatalog(): ExcelCatalogSeed | null {
  const candidates = [
    path.resolve(process.cwd(), 'prisma/seed-data/excel-catalog.json'),
    path.resolve(__dirname, 'seed-data/excel-catalog.json'),
    path.resolve(__dirname, '../../prisma/seed-data/excel-catalog.json'),
  ];
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    return JSON.parse(readFileSync(candidate, 'utf8')) as ExcelCatalogSeed;
  }
  console.warn(
    '[seed] excel-catalog.json not found; run `pnpm --filter api seed:extract:excel` first. Skipping Excel catalogue.',
  );
  return null;
}

// Legacy demo catalogue category -> one of the 40 Excel categories. This keeps
// the CVC-001..030 baseline products (and tests) intact while the public
// category rail shows exactly the 40 real sourcing categories.
const LEGACY_CATEGORY_TO_EXCEL: Record<string, string> = {
  'May mặc': 'det-may-phu-lieu',
  'Điện tử': 'dien-tu-linh-kien',
  'Mẹ & bé': 'me-be',
  'Gia dụng': 'gia-dung-do-dung-nha-bep',
  'Hàng tiêu dùng': 'gia-dung-do-dung-nha-bep',
  'Giày dép': 'thoi-trang-giay-dep-tui-xach',
  'Đồ chơi': 'do-choi-mo-hinh-suu-tam',
  'Bao bì': 'bao-bi-in-an-dong-goi',
  'Mỹ phẩm/phụ kiện': 'my-pham-cham-soc-ca-nhan',
};

function legacyCategorySlug(name: string): string {
  return searchNormalize(name).replace(/[^a-z0-9]+/g, '-');
}

async function getCnyVndRate(fallback: number): Promise<number> {
  const setting = await prisma.systemSetting.findUnique({
    where: { key: 'fx.cny_vnd.default' },
    select: { value: true },
  });
  const value = setting?.value as { rate?: unknown } | null;
  const rate = Number(value?.rate);
  return Number.isFinite(rate) && rate > 0 ? rate : fallback;
}

function toVnd(cny: number, rate: number): number {
  return Math.max(1000, Math.round((cny * rate) / 1000) * 1000);
}

function toVndRetail(costVnd: number, markup = 1.35): number {
  return Math.max(1000, Math.round((costVnd * markup) / 1000) * 1000);
}

const catalog: [string, string, number, number][] = [
  ['Áo mưa bộ phản quang', 'May mặc', 28, 500],
  ['Smart Glasses AI G2', 'Điện tử', 165, 100],
  ['Tã em bé AirSoft M60', 'Mẹ & bé', 32, 200],
  ['Bộ hộp thực phẩm 5 món', 'Gia dụng', 22, 200],
  ['Bình giữ nhiệt 600 ml', 'Hàng tiêu dùng', 35, 100],
  ['Tai nghe không dây T12', 'Điện tử', 58, 100],
  ['Áo polo cotton basic', 'May mặc', 38, 300],
  ['Giày thể thao Urban', 'Giày dép', 68, 120],
  ['Xe đồ chơi lắp ráp', 'Đồ chơi', 26, 240],
  ['Túi giấy kraft có quai', 'Bao bì', 2.8, 1000],
  ['Bộ cọ trang điểm 8 cây', 'Mỹ phẩm/phụ kiện', 19, 200],
  ['Khăn ướt em bé 80 tờ', 'Mẹ & bé', 8, 500],
  ['Đèn bàn LED học tập', 'Điện tử', 42, 150],
  ['Áo khoác gió 2 lớp', 'May mặc', 56, 300],
  ['Dép quai ngang EVA', 'Giày dép', 16, 360],
  ['Chảo chống dính 26 cm', 'Gia dụng', 44, 120],
  ['Gấu bông cotton 35 cm', 'Đồ chơi', 28, 200],
  ['Hộp carton đóng hàng', 'Bao bì', 3.5, 1000],
  ['Gương trang điểm để bàn', 'Mỹ phẩm/phụ kiện', 21, 200],
  ['Túi rác cuộn tự hủy', 'Hàng tiêu dùng', 5, 1000],
  ['Bình sữa PPSU 240 ml', 'Mẹ & bé', 36, 240],
  ['Pin dự phòng 10.000 mAh', 'Điện tử', 72, 100],
  ['Áo thun cổ tròn 220 gsm', 'May mặc', 24, 500],
  ['Giày trẻ em Flex', 'Giày dép', 39, 240],
  ['Kệ bếp 2 tầng', 'Gia dụng', 49, 100],
  ['Bộ xếp hình gỗ', 'Đồ chơi', 32, 200],
  ['Túi zip thực phẩm', 'Bao bì', 0.8, 3000],
  ['Dây buộc tóc lụa', 'Mỹ phẩm/phụ kiện', 4.5, 500],
  ['Khăn microfiber 30 × 30', 'Hàng tiêu dùng', 3.8, 1000],
  ['Bỉm quần AirSoft L48', 'Mẹ & bé', 34, 200],
];

const productSpecs = [
  'Vải polyester 210T • đường may ép nhiệt • S–XXL',
  'Bluetooth 5.3 • loa mở • pin 6 giờ • USB-C',
  '60 miếng/bịch • size M 6–11 kg • lõi SAP',
  'PP dùng cho thực phẩm • 5 dung tích • không BPA',
  'Inox 304 • nắp chống tràn • 600 ml',
  'Bluetooth 5.3 • hộp sạc USB-C • mic kép',
  'Cotton 95% • 5% spandex • S–3XL',
  'Đế EVA • upper mesh • size 36–44',
  'ABS • bộ 86 chi tiết • từ 6 tuổi',
  'Kraft 150 gsm • 26 × 32 cm • in logo',
  'Lông tổng hợp • cán nhôm • kèm túi',
  '80 tờ • không hương liệu • vải không dệt',
  '3 nhiệt độ màu • 5W • USB-C',
  'Polyester • cản gió • size S–XXL',
  'EVA nguyên khối • size 36–45',
  'Hợp kim nhôm • đáy từ • tay cầm cách nhiệt',
  'Vải nhung • bông PP • 35 cm',
  'Carton 3 lớp • 25 × 20 × 15 cm',
  'Khung ABS • xoay 180° • đường kính 16 cm',
  'PE pha tinh bột • 45 × 55 cm • 30 túi',
  'PPSU • núm silicone • 240 ml',
  'Li-ion • PD 20W • USB-C • 10.000 mAh',
  'Cotton • 220 gsm • 8 màu • in OEM',
  'Đế TPR • khóa dán • size 22–32',
  'Thép sơn tĩnh điện • 40 × 25 × 35 cm',
  'Gỗ sồi • 50 khối • từ 3 tuổi',
  'PE • 20 × 28 cm • zipper kép',
  'Satin • đường kính 10 cm • 6 màu',
  'Microfiber 300 gsm • 30 × 30 cm',
  '48 miếng/bịch • size L 9–14 kg • lõi SAP',
];

const supplierNames = [
  'Hải Châu Textile',
  'Shenzhen Vision Tech',
  'Phúc Kiến Baby Care',
  'Ningbo Homeware',
  'Zhejiang Daily Goods',
  'Dongguan Audio',
  'Quảng Châu Apparel',
  'Jinjiang Footwear',
  'Shantou Creative Toys',
  'Yiwu Packaging',
  'Guangzhou Beauty',
  'Quanzhou Family Care',
  'Foshan Lighting',
  'Suzhou Fabrics',
  'Wenzhou Footwear',
  'Yongkang Kitchen',
  'Chenghai Play',
  'Hangzhou Paper',
];

const supplierProvinces = [
  'Quảng Châu',
  'Thâm Quyến',
  'Phúc Kiến',
  'Ninh Ba',
  'Chiết Giang',
  'Đông Quản',
];

const cities = [
  'TP. Hồ Chí Minh',
  'Hà Nội',
  'Đà Nẵng',
  'Cần Thơ',
  'Bình Dương',
  'Đồng Nai',
  'Hải Phòng',
  'Huế',
  'Nha Trang',
  'Vũng Tàu',
];

const storeNames = [
  'Mẹ & Bé An Nhiên',
  'Cửa hàng Minh Anh',
  'Gia dụng Bảo Ngọc',
  'Mẹ & Bé Bông',
  'Siêu thị mini Phúc Lộc',
  'Tạp hóa Hồng Hà',
  'An Khang Mart',
  'Mẹ & Bé Mặt Trời',
  'Hoa Mai Store',
  'Tiện lợi Hưng Thịnh',
];

async function ensureDevAdmin(): Promise<{ id: string; email: string }> {
  const email = 'admin@cvc.dev';
  const passwordHash = await hash('Dev@123456', ARGON2_OPTIONS);
  const admin = await prisma.user.upsert({
    where: { email },
    update: { passwordHash, status: 'ACTIVE', emailVerifiedAt: new Date() },
    create: {
      email,
      passwordHash,
      status: 'ACTIVE',
      emailVerifiedAt: new Date(),
      termsVersion: '2026.12.1',
      termsAcceptedAt: new Date(),
    },
  });
  for (const role of ['admin', 'admin_super', 'admin_ops', 'admin_finance', 'admin_support']) {
    await prisma.userRole.upsert({
      where: { userId_role: { userId: admin.id, role } },
      update: {},
      create: { userId: admin.id, role },
    });
  }
  return admin;
}

async function ensureRoleUser(opts: {
  email: string;
  displayName: string;
  roles: string[];
  passwordHash: string;
  adminId: string;
  encSecret: string;
  cccdPlain: string;
  bankAccountPlain: string;
  kycStatus?: 'APPROVED' | 'PENDING';
}): Promise<{ id: string; email: string }> {
  const user = await prisma.user.upsert({
    where: { email: opts.email },
    update: {
      passwordHash: opts.passwordHash,
      status: 'ACTIVE',
      emailVerifiedAt: new Date(),
      termsVersion: '2026.12.1',
      termsAcceptedAt: new Date(),
    },
    create: {
      email: opts.email,
      passwordHash: opts.passwordHash,
      status: 'ACTIVE',
      emailVerifiedAt: new Date(),
      termsVersion: '2026.12.1',
      termsAcceptedAt: new Date(),
    },
  });

  for (const role of opts.roles) {
    await prisma.userRole.upsert({
      where: { userId_role: { userId: user.id, role } },
      update: {},
      create: { userId: user.id, role },
    });
  }

  await prisma.profile.upsert({
    where: { userId: user.id },
    update: { displayName: opts.displayName },
    create: {
      userId: user.id,
      displayName: opts.displayName,
      orgType: 'COMPANY',
      representativeName: opts.displayName,
      address: '123 Nguyễn Huệ, Quận 1, TP. Hồ Chí Minh',
    },
  });

  await prisma.wallet.upsert({
    where: { userId: user.id },
    update: {},
    create: { userId: user.id, currency: 'VND', balance: 0, heldBalance: 0 },
  });

  const existingKyc = await prisma.kycSubmission.findFirst({ where: { userId: user.id } });
  const kycStatus = opts.kycStatus ?? 'APPROVED';
  if (!existingKyc) {
    await prisma.kycSubmission.create({
      data: {
        userId: user.id,
        status: kycStatus,
        reviewedById: kycStatus === 'APPROVED' ? opts.adminId : null,
        reviewedAt: kycStatus === 'APPROVED' ? new Date() : null,
        cccdNumberEnc: encryptAesGcm(opts.cccdPlain, opts.encSecret),
        cccdHash: sha256Hex(`kyc:${opts.cccdPlain}`),
        documentType: 'CCCD',
        cccdIssuedPlace: 'Cục Cảnh sát QLHC về TTXH',
        cccdIssuedAt: new Date('2022-06-15T00:00:00.000Z'),
      },
    });
  }

  const existingBank = await prisma.bankAccount.findFirst({ where: { userId: user.id } });
  if (!existingBank) {
    await prisma.bankAccount.create({
      data: {
        userId: user.id,
        bankName: 'Vietcombank',
        holderName: opts.displayName.toUpperCase(),
        accountNoEnc: encryptAesGcm(opts.bankAccountPlain, opts.encSecret),
        accountNoLast4: opts.bankAccountPlain.slice(-4),
        accountNoHash: sha256Hex(opts.bankAccountPlain),
        isDefault: true,
        verificationStatus: 'VERIFIED',
        verifiedAt: new Date(),
        verifiedById: opts.adminId,
      },
    });
  }

  return user;
}

async function ensureSupplier(name: string, index: number, encSecret: string, _adminId: string) {
  const found = await prisma.supplier.findFirst({ where: { name } });
  if (found) return found;
  const accNo = `6228480018${String(1000 + index)}`;
  return prisma.supplier.create({
    data: {
      name,
      province: supplierProvinces[index % supplierProvinces.length],
      country: 'CN',
      status: 'ACTIVE',
      contactName: `Manager ${name}`,
      contactPhone: `+861380013${String(8000 + index)}`,
      bankName: 'Bank of China',
      bankHolderName: name.toUpperCase(),
      bankAccountNoEnc: encryptAesGcm(accNo, encSecret),
      bankAccountNoLast4: accNo.slice(-4),
      bankCurrency: 'CNY',
      bankVerificationStatus: 'VERIFIED',
      bankVerifiedAt: new Date(),
      notes: `Ngành nghề ${4 + (index % 9)} năm • công suất ${20000 + index * 5000}/tháng • lead ${15 + (index % 5) * 3} ngày • thanh toán 30% cọc / 70% sau QC • OEM/ODM`,
    },
  });
}

async function seedDevDataset(): Promise<void> {
  const encSecret = process.env.ENCRYPTION_KEY ?? 'dev-encryption-key-change-me-please-32';
  const admin = await ensureDevAdmin();
  const adminId = admin.id;
  const passwordHash = await hash('Dev@123456', ARGON2_OPTIONS);
  const excelCatalog = loadExcelCatalog();

  // 1) Dedicated test accounts for all 7 roles + multi-role + 1 pending KYC
  const buyerUser = await ensureRoleUser({
    email: 'buyer@cvc.dev',
    displayName: 'Minh Khôi (Buyer)',
    roles: ['buyer'],
    passwordHash,
    adminId,
    encSecret,
    cccdPlain: '079095001101',
    bankAccountPlain: '1012003001',
  });
  const participantUser = await ensureRoleUser({
    email: 'participant@cvc.dev',
    displayName: 'Thu Hà (Participant)',
    roles: ['participant'],
    passwordHash,
    adminId,
    encSecret,
    cccdPlain: '079095001102',
    bankAccountPlain: '1012003002',
  });
  const retailerUser = await ensureRoleUser({
    email: 'retailer@cvc.dev',
    displayName: 'An Nhiên Mart (Retailer)',
    roles: ['retailer'],
    passwordHash,
    adminId,
    encSecret,
    cccdPlain: '079095001103',
    bankAccountPlain: '1012003003',
  });
  const supplierUser = await ensureRoleUser({
    email: 'supplier@cvc.dev',
    displayName: 'Hải Châu Textile (Supplier)',
    roles: ['supplier'],
    passwordHash,
    adminId,
    encSecret,
    cccdPlain: '079095001104',
    bankAccountPlain: '1012003004',
  });
  const salesUser = await ensureRoleUser({
    email: 'sales@cvc.dev',
    displayName: 'Hoàng Nam (Sales / VN Intake CVC)',
    roles: ['sales', 'vn_intake'],
    passwordHash,
    adminId,
    encSecret,
    cccdPlain: '079095001105',
    bankAccountPlain: '1012003005',
  });
  const vnLeadUser = await ensureRoleUser({
    email: 'vn-lead@cvc.dev',
    displayName: 'Thanh Trúc (Trưởng nhóm Tiếp nhận VN)',
    roles: ['sales', 'vn_intake_lead'],
    passwordHash,
    adminId,
    encSecret,
    cccdPlain: '079095001115',
    bankAccountPlain: '1012003015',
  });
  const cnSourcingUser = await ensureRoleUser({
    email: 'cn-sourcing@cvc.dev',
    displayName: '林伟 Lin Wei (CN01/CN02 寻源专员)',
    roles: ['sales', 'cn_sourcing'],
    passwordHash,
    adminId,
    encSecret,
    cccdPlain: '079095001116',
    bankAccountPlain: '1012003016',
  });
  const cnLeadUser = await ensureRoleUser({
    email: 'cn-lead@cvc.dev',
    displayName: '陈静 Chen Jing (中国寻源主管)',
    roles: ['sales', 'cn_sourcing_lead'],
    passwordHash,
    adminId,
    encSecret,
    cccdPlain: '079095001117',
    bankAccountPlain: '1012003017',
  });
  await Promise.all([
    prisma.sourcingStaffProfile.upsert({
      where: { userId: salesUser.id },
      update: { sourcingRole: 'VN_INTAKE', isActive: true },
      create: { userId: salesUser.id, sourcingRole: 'VN_INTAKE', isActive: true },
    }),
    prisma.sourcingStaffProfile.upsert({
      where: { userId: vnLeadUser.id },
      update: { sourcingRole: 'VN_INTAKE_LEAD', isActive: true },
      create: { userId: vnLeadUser.id, sourcingRole: 'VN_INTAKE_LEAD', isActive: true },
    }),
    prisma.sourcingStaffProfile.upsert({
      where: { userId: cnSourcingUser.id },
      update: { sourcingRole: 'CN_SOURCING', cnTeamCodes: ['CN01', 'CN02'], isActive: true },
      create: {
        userId: cnSourcingUser.id,
        sourcingRole: 'CN_SOURCING',
        cnTeamCodes: ['CN01', 'CN02'],
        isActive: true,
      },
    }),
    prisma.sourcingStaffProfile.upsert({
      where: { userId: cnLeadUser.id },
      update: {
        sourcingRole: 'CN_SOURCING_LEAD',
        cnTeamCodes: ['CN01', 'CN02', 'CN03', 'CN04', 'CN05', 'CN06', 'CN07', 'CN08', 'CN09'],
        isActive: true,
      },
      create: {
        userId: cnLeadUser.id,
        sourcingRole: 'CN_SOURCING_LEAD',
        cnTeamCodes: ['CN01', 'CN02', 'CN03', 'CN04', 'CN05', 'CN06', 'CN07', 'CN08', 'CN09'],
        isActive: true,
      },
    }),
  ]);
  const inspectorUser = await ensureRoleUser({
    email: 'inspector@cvc.dev',
    displayName: 'Quốc Bảo (Inspector CVC)',
    roles: ['inspector'],
    passwordHash,
    adminId,
    encSecret,
    cccdPlain: '079095001106',
    bankAccountPlain: '1012003006',
  });
  const multiUser = await ensureRoleUser({
    email: 'multi@cvc.dev',
    displayName: 'Đối tác Đa vai trò',
    roles: ['buyer', 'participant', 'retailer', 'supplier'],
    passwordHash,
    adminId,
    encSecret,
    cccdPlain: '079095001107',
    bankAccountPlain: '1012003007',
  });
  await ensureRoleUser({
    email: 'pending-kyc@cvc.dev',
    displayName: 'Khách Chờ Duyệt KYC',
    roles: ['buyer'],
    passwordHash,
    adminId,
    encSecret,
    cccdPlain: '079095001108',
    bankAccountPlain: '1012003008',
    kycStatus: 'PENDING',
  });

  // Keep legacy dev emails with proper roles attached
  const legacyParticipants = [
    await ensureRoleUser({
      email: 'demo-participant-1@cvc.dev',
      displayName: 'Thành viên Mua hộ 1',
      roles: ['participant'],
      passwordHash,
      adminId,
      encSecret,
      cccdPlain: '079095002101',
      bankAccountPlain: '1012004001',
    }),
    await ensureRoleUser({
      email: 'demo-participant-2@cvc.dev',
      displayName: 'Thành viên Mua hộ 2',
      roles: ['participant'],
      passwordHash,
      adminId,
      encSecret,
      cccdPlain: '079095002102',
      bankAccountPlain: '1012004002',
    }),
  ];

  // 2) Official CVC Receiving Bank Account (for VietQR & manual payment proofs)
  const cvcBankNo = '1029384756';
  await prisma.receivingAccount.upsert({
    where: { accountNoHash: sha256Hex(cvcBankNo) },
    update: { isDefault: true, isActive: true },
    create: {
      bankName: 'Vietcombank',
      bankCode: 'VCB',
      bankBin: '970436',
      holderName: 'CONG TY TNHH CVC VIET NAM',
      accountNoEnc: encryptAesGcm(cvcBankNo, encSecret),
      accountNoLast4: cvcBankNo.slice(-4),
      accountNoHash: sha256Hex(cvcBankNo),
      purpose: 'DEPOSIT',
      branch: 'CN TP. Hồ Chí Minh',
      isDefault: true,
      isActive: true,
      createdById: adminId,
    },
  });

  // 3) Contract Templates (SOURCING, PARTICIPATION, RETAIL v1)
  const contractTemplates: Array<{
    type: 'SOURCING' | 'PARTICIPATION' | 'RETAIL';
    title: string;
    content: string;
  }> = [
    {
      type: 'SOURCING',
      title: 'Hợp đồng Đặt mua & Trung gian Tìm nguồn hàng CVC (v1)',
      content:
        'HỢP ĐỒNG TÌM NGUỒN HÀNG CVC — Đơn hàng {{orderNo}}, Tổng giá trị {{totalAmount}} {{currency}}. Hai bên cam kết thực hiện theo điều khoản đã chốt trong Deal Room.',
    },
    {
      type: 'PARTICIPATION',
      title: 'Thỏa thuận Tham gia Lô Mua Hộ CVC (v1)',
      content:
        'THỎA THUẬN MUA HỘ CVC — Số lượng {{units}} đơn vị hàng nguyên, Tổng nộp {{totalAmount}} VND. Điều kiện hoàn hàng sau {{returnAfterDays}} ngày (+{{returnBonusPercent}}% chỉ tính trên giá trị hàng hoàn). Lợi nhuận chỉ là dự kiến, không cam kết.',
    },
    {
      type: 'RETAIL',
      title: 'Thỏa thuận Hợp tác Nhận Bán Giùm CVC (v1)',
      content:
        'THỎA THUẬN BÁN GIÙM CVC — Điểm bán nhận phân phối sản phẩm theo giá niêm yết và đối soát định kỳ qua hệ thống POS CVC.',
    },
  ];
  for (const tpl of contractTemplates) {
    await prisma.contractTemplate.upsert({
      where: { type_version: { type: tpl.type, version: 1 } },
      update: { isActive: false },
      create: {
        type: tpl.type,
        version: 1,
        title: tpl.title,
        content: tpl.content,
        isActive: false,
        legalApprovedBy: 'Phòng Pháp chế CVC',
        legalApprovedAt: new Date(),
      },
    });
  }
  await ensureContractTemplates(prisma);

  // 4) Suppliers (18) + SupplierAccount for `supplier@cvc.dev`
  const suppliers: { id: string; name: string }[] = [];
  for (let i = 0; i < supplierNames.length; i++) {
    suppliers.push(await ensureSupplier(supplierNames[i], i, encSecret, adminId));
  }
  await prisma.supplierAccount.upsert({
    where: { userId: supplierUser.id },
    update: { supplierId: suppliers[0].id, isPrimary: true, status: 'ACTIVE' },
    create: {
      userId: supplierUser.id,
      supplierId: suppliers[0].id,
      isPrimary: true,
      status: 'ACTIVE',
    },
  });

  await prisma.$transaction((tx) => ensureSupplierWarehouse(tx, suppliers[0].id));

  // Only for this dev seed. Keep an existing company binding intact on reruns.
  const multiAccount = await prisma.supplierAccount.upsert({
    where: { userId: multiUser.id },
    update: {},
    create: {
      user: { connect: { id: multiUser.id } },
      supplier: { create: { name: 'QA multi private' } },
      isPrimary: true,
      status: 'ACTIVE',
    },
  });
  await prisma.$transaction((tx) => ensureSupplierWarehouse(tx, multiAccount.supplierId));

  // 4b) H3 — suppliers named in the Excel `Nhà cung cấp` column. Their
  // internal cost rows are created together with the products below.
  const excelSuppliers = new Map<string, { id: string; name: string }>();
  if (excelCatalog) {
    for (let i = 0; i < excelCatalog.suppliers.length; i += 1) {
      const supplierName = excelCatalog.suppliers[i].name;
      const supplier = await ensureSupplier(
        supplierName,
        supplierNames.length + i,
        encSecret,
        adminId,
      );
      excelSuppliers.set(supplierName, { id: supplier.id, name: supplier.name });
    }
  }

  // 5) Supplier Storefronts — 8 APPROVED live company profiles for the public
  // directory (3 legacy + 5 H3 Excel/industry profiles) + 1 PENDING_REVIEW for G10/G11/G12.
  type StorefrontSeed = {
    idx?: number;
    supplierName?: string;
    slug: string;
    tagline: string;
    industry: string;
    certs: string;
    scale: string;
    moq: string;
    lead: string;
    status: 'APPROVED' | 'PENDING_REVIEW';
    verified: boolean;
    sponsored: boolean;
    sponsoredOrder: number;
  };
  const storefrontSeeds: StorefrontSeed[] = [
    {
      idx: 0,
      slug: 'hai-chau-textile',
      tagline: 'Nhà máy dệt may & áo mưa xuất khẩu chuẩn ISO 9001',
      industry: 'Dệt may, Áo mưa & Trang phục bảo hộ thời tiết',
      certs: 'ISO 9001:2015 · OEKO-TEX Standard 100 · BSCI',
      scale: '350 công nhân • 12 chuyền may ép nhiệt',
      moq: 'Từ 300 sản phẩm / mẫu',
      lead: '12 – 18 ngày',
      status: 'APPROVED' as const,
      verified: true,
      sponsored: true,
      sponsoredOrder: 1,
    },
    {
      idx: 1,
      slug: 'shenzhen-vision-tech',
      tagline: 'OEM thiết bị điện tử thông minh & phụ kiện âm thanh',
      industry: 'Điện tử tiêu dùng, Thiết bị đeo & Phụ kiện âm thanh',
      certs: 'ISO 14001 · CE · FCC · RoHS',
      scale: '500 công nhân • 6 dây chuyền SMT tự động',
      moq: 'Từ 100 sản phẩm',
      lead: '15 – 20 ngày',
      status: 'APPROVED' as const,
      verified: true,
      sponsored: false,
      sponsoredOrder: 0,
    },
    {
      idx: 2,
      slug: 'phuc-kien-baby-care',
      tagline: 'Chuyên sản xuất tã bỉm, khăn ướt & bình sữa PPSU an toàn',
      industry: 'Chăm sóc Mẹ & Bé, Bình sữa PPSU & Khăn ướt y tế',
      certs: 'GMP · FDA Registration · CE · SGS BPA-Free',
      scale: 'Phòng sạch cấp 100.000 • CE / FDA',
      moq: 'Từ 200 thùng',
      lead: '14 – 21 ngày',
      status: 'APPROVED' as const,
      verified: true,
      sponsored: false,
      sponsoredOrder: 0,
    },
    {
      idx: 3,
      slug: 'ningbo-homeware-oem',
      tagline: 'Gia dụng nhà bếp inox 304 & hộp bảo quản thực phẩm',
      industry: 'Gia dụng nhà bếp Inox 304 & Nhựa thực phẩm PP/Tritan',
      certs: 'LFGB · FDA Food Grade · ISO 9001',
      scale: '220 công nhân • khuôn ép nhựa chính xác',
      moq: 'Từ 200 bộ',
      lead: '15 ngày',
      status: 'PENDING_REVIEW' as const,
      verified: false,
      sponsored: false,
      sponsoredOrder: 0,
    },
    {
      idx: 9,
      slug: 'yiwu-packaging',
      tagline: 'Bao bì kraft, túi zip & giải pháp đóng gói xuất khẩu',
      industry: 'Bao bì giấy, màng ghép & in ấn theo yêu cầu',
      certs: 'ISO 9001 · FSC · FDA Food Contact',
      scale: '180 công nhân • 8 dây chuyền in flexo',
      moq: 'Từ 1.000 sản phẩm',
      lead: '10 – 15 ngày',
      status: 'APPROVED' as const,
      verified: true,
      sponsored: false,
      sponsoredOrder: 0,
    },
    {
      idx: 12,
      slug: 'foshan-lighting',
      tagline: 'Đèn pha, đèn đường & đèn năng lượng mặt trời OEM',
      industry: 'Chiếu sáng LED, đèn năng lượng mặt trời & linh kiện',
      certs: 'CE · RoHS · IP66 · IEC 62133',
      scale: '420 công nhân • 5 dây chuyền SMT',
      moq: 'Từ 100 bộ',
      lead: '12 – 18 ngày',
      status: 'APPROVED' as const,
      verified: true,
      sponsored: true,
      sponsoredOrder: 2,
    },
    {
      idx: 15,
      slug: 'yongkang-kitchen',
      tagline: 'Nồi chảo chống dính, bình giữ nhiệt & gia dụng nhà bếp',
      industry: 'Gia dụng nhà bếp, nồi chảo & bình giữ nhiệt',
      certs: 'LFGB · FDA · ISO 9001 · SGS',
      scale: '260 công nhân • 3 dây chuyền dập kim loại',
      moq: 'Từ 200 bộ',
      lead: '14 – 20 ngày',
      status: 'APPROVED' as const,
      verified: true,
      sponsored: false,
      sponsoredOrder: 0,
    },
    {
      supplierName: 'Công ty TNHH Công nghệ Năng lượng mới Kiến Quốc',
      slug: 'kien-quoc-energy',
      tagline: 'Pin lithium, ắc quy & trạm điện lưu trữ cho nhà nhập khẩu',
      industry: 'Pin Lithium, Ắc quy & Hệ thống lưu trữ năng lượng',
      certs: 'UN38.3 · IEC 62133 · CE · MSDS',
      scale: '600 công nhân • 4 dây chuyền đóng gói cell',
      moq: 'Từ 50 bộ',
      lead: '18 – 25 ngày',
      status: 'APPROVED' as const,
      verified: true,
      sponsored: true,
      sponsoredOrder: 3,
    },
    {
      supplierName: 'Công ty TNHH Công nghệ Năng lượng xanh Quốc Hoằng Chiết Giang',
      slug: 'quoc-hoang-energy',
      tagline: 'Cell pin, BMS & giải pháp năng lượng xanh xuất khẩu',
      industry: 'Cell pin Lithium, BMS & Năng lượng tái tạo',
      certs: 'ISO 14001 · UN38.3 · CE · RoHS',
      scale: '750 công nhân • 6 dây chuyền cell & BMS',
      moq: 'Từ 100 bộ',
      lead: '20 – 28 ngày',
      status: 'APPROVED' as const,
      verified: true,
      sponsored: false,
      sponsoredOrder: 0,
    },
  ];
  for (let sfIndex = 0; sfIndex < storefrontSeeds.length; sfIndex += 1) {
    const sf = storefrontSeeds[sfIndex];
    const sup =
      sf.supplierName != null ? excelSuppliers.get(sf.supplierName) : suppliers[sf.idx ?? sfIndex];
    if (!sup) {
      console.warn(`[seed] storefront ${sf.slug} skipped: supplier not found.`);
      continue;
    }
    const now = new Date();
    const profileIndex = sf.idx ?? sfIndex;
    // H2 — demo company profile (capabilities + dynamic sections, one custom section).
    const profile = {
      capabilities:
        profileIndex % 2 === 0
          ? ['SAMPLE_MAKING', 'PRIVATE_LABEL', 'OEM']
          : ['SAMPLE_MAKING', 'CUSTOM_DRAWING', 'ODM'],
      profileGroups: [
        {
          key: 'intro',
          title: 'Giới thiệu công ty',
          fields: [
            {
              key: 'workingLanguages',
              label: 'Ngôn ngữ làm việc',
              value: 'Tiếng Trung, Tiếng Anh',
            },
          ],
          attachmentFileIds: [],
        },
        {
          key: 'capacity',
          title: 'Năng lực sản xuất',
          fields: [
            {
              key: 'monthlyOutput',
              label: 'Công suất',
              value: `${(profileIndex + 2) * 50000} sản phẩm/tháng`,
            },
            { key: 'productionTime', label: 'Thời gian sản xuất', value: sf.lead },
          ],
          attachmentFileIds: [],
        },
        {
          key: 'certification',
          title: 'Chứng nhận',
          fields: [
            { key: 'certificateScope', label: 'Tên và phạm vi chứng nhận', value: sf.certs },
          ],
          attachmentFileIds: [],
        },
        {
          title: 'Phòng thí nghiệm nội bộ',
          fields: [{ label: 'Thiết bị kiểm tra', value: 'Máy đo độ bền kéo, tủ thử lão hóa' }],
          attachmentFileIds: [],
        },
      ],
    };
    const savedStore = await prisma.supplierStore.upsert({
      where: { supplierId: sup.id },
      update: {
        status: sf.status,
        verifiedBadge: sf.verified,
        publishedAt: sf.status === 'APPROVED' ? now : null,
        approvedAt: sf.status === 'APPROVED' ? now : null,
        approvedById: sf.status === 'APPROVED' ? adminId : null,
        industrySummary: sf.industry,
        certificatesSummary: sf.certs,
        capabilities: profile.capabilities,
        profileGroups: profile.profileGroups,
        termsVersion: '2026.12.1',
        termsAcceptedAt: now,
        isSponsored: sf.sponsored,
        sponsoredLabel: sf.sponsored ? 'Đối tác tài trợ' : null,
        sponsoredOrder: sf.sponsoredOrder,
      },
      create: {
        supplierId: sup.id,
        slug: sf.slug,
        name: sup.name,
        tagline: sf.tagline,
        description: `${sup.name} cung cấp giải pháp sản xuất OEM/ODM trọn gói qua trung gian đảm bảo chất lượng (QC), hợp đồng và thanh toán của CVC.`,
        province: supplierProvinces[profileIndex % supplierProvinces.length],
        country: 'CN',
        establishedYear: 2015 + profileIndex,
        factoryScale: sf.scale,
        industrySummary: sf.industry,
        certificatesSummary: sf.certs,
        capabilities: profile.capabilities,
        profileGroups: profile.profileGroups,
        moqSummary: sf.moq,
        leadTimeSummary: sf.lead,
        status: sf.status,
        submittedAt: now,
        approvedAt: sf.status === 'APPROVED' ? now : null,
        publishedAt: sf.status === 'APPROVED' ? now : null,
        approvedById: sf.status === 'APPROVED' ? adminId : null,
        verifiedBadge: sf.verified,
        termsVersion: '2026.12.1',
        termsAcceptedAt: now,
        isSponsored: sf.sponsored,
        sponsoredLabel: sf.sponsored ? 'Đối tác tài trợ' : null,
        sponsoredOrder: sf.sponsoredOrder,
        viewCount: 120 + profileIndex * 45,
        rfqCount: 8 + profileIndex * 3,
      },
    });

    const storeSearchText = searchNormalize(
      [savedStore.name, sf.tagline, sf.industry, savedStore.province ?? ''].join(' '),
    ).slice(0, 500);
    await prisma.searchDocument.upsert({
      where: { entityType_entityId: { entityType: 'store', entityId: savedStore.id } },
      update: {
        title: savedStore.name,
        searchText: storeSearchText,
        status: sf.status === 'APPROVED' ? 'published' : 'unpublished',
      },
      create: {
        entityType: 'store',
        entityId: savedStore.id,
        title: savedStore.name,
        searchText: storeSearchText,
        status: sf.status === 'APPROVED' ? 'published' : 'unpublished',
      },
    });
  }

  // 6) Categories: the real 40 Excel industries + legacy CVC-001..030 products
  // mapped onto them. The 9 old demo categories are soft-deleted below, so the
  // public rail lists exactly the 40 Excel categories.
  const excelCategories = new Map<string, { id: string; slug: string; name: string }>();
  if (excelCatalog) {
    for (const categorySeed of excelCatalog.categories) {
      const category = await prisma.category.upsert({
        where: { slug: categorySeed.slug },
        update: {
          name: categorySeed.name,
          sortIndex: categorySeed.sortIndex,
          nameZh: categorySeed.nameZh,
          nameEn: categorySeed.nameEn,
          keywords: categorySeed.keywords,
          cnTeamCode: categorySeed.cnTeamCode,
          deletedAt: null,
        },
        create: {
          name: categorySeed.name,
          slug: categorySeed.slug,
          sortIndex: categorySeed.sortIndex,
          nameZh: categorySeed.nameZh,
          nameEn: categorySeed.nameEn,
          keywords: categorySeed.keywords,
          cnTeamCode: categorySeed.cnTeamCode,
        },
      });
      excelCategories.set(categorySeed.slug, {
        id: category.id,
        slug: category.slug,
        name: category.name,
      });
    }
  }

  const categoryNames = [...new Set(catalog.map((p) => p[1]))];
  const categories = new Map<string, { id: string; slug: string }>();
  for (let i = 0; i < categoryNames.length; i++) {
    const name = categoryNames[i];
    const excelSlug = LEGACY_CATEGORY_TO_EXCEL[name];
    const mapped = excelSlug ? excelCategories.get(excelSlug) : undefined;
    if (mapped) {
      categories.set(name, { id: mapped.id, slug: mapped.slug });
      continue;
    }
    const slug = legacyCategorySlug(name);
    const category = await prisma.category.upsert({
      where: { slug },
      update: { name, sortIndex: 100 + i, deletedAt: null },
      create: { name, slug, sortIndex: 100 + i },
    });
    categories.set(name, { id: category.id, slug: category.slug });
  }

  const products: { id: string; sku: string; name: string }[] = [];
  for (let i = 0; i < catalog.length; i++) {
    const [name, categoryName, price, moq] = catalog[i];
    const sku = `CVC-${String(i + 1).padStart(3, '0')}`;
    const cat = categories.get(categoryName)!;
    const product = await prisma.product.upsert({
      where: { sku },
      update: { status: 'PUBLISHED', categoryId: cat.id },
      create: {
        categoryId: cat.id,
        sku,
        name,
        spec: productSpecs[i],
        moq,
        leadTimeDays: 15 + (i % 5) * 3,
        priceRef: price,
        currency: 'CNY',
        status: 'PUBLISHED',
        publishedAt: new Date(Date.now() - i * 3600_000),
      },
    });
    products.push(product);

    const existingSpec = await prisma.productSpec.findFirst({ where: { productId: product.id } });
    if (!existingSpec) {
      const parts = productSpecs[i].split('•').map((s) => s.trim());
      for (let sIdx = 0; sIdx < parts.length; sIdx++) {
        await prisma.productSpec.create({
          data: {
            productId: product.id,
            key: `Thông số ${sIdx + 1}`,
            value: parts[sIdx],
            sortIndex: sIdx,
          },
        });
      }
    }

    // Index in SearchDocument so accent-insensitive search ("ao mua") works out of the box!
    const normalized = searchNormalize(`${name} ${categoryName} ${sku} ${productSpecs[i]}`).slice(
      0,
      500,
    );
    await prisma.searchDocument.upsert({
      where: { entityType_entityId: { entityType: 'product', entityId: product.id } },
      update: { title: name, searchText: normalized, status: 'published' },
      create: {
        entityType: 'product',
        entityId: product.id,
        title: name,
        searchText: normalized,
        data: { sku, categorySlug: cat.slug },
        status: 'published',
      },
    });

    const supplier = suppliers[i % suppliers.length];
    await prisma.supplierProduct.upsert({
      where: { supplierId_productId: { supplierId: supplier.id, productId: product.id } },
      update: { approvedAt: new Date(), storeVisible: true },
      create: {
        supplierId: supplier.id,
        productId: product.id,
        costPrice: price,
        currency: 'CNY',
        moq,
        approvedAt: new Date(),
        storeVisible: true,
      },
    });
  }

  // 6b) H3 — real Excel products: published in Tìm nguồn hàng with WebP images,
  // specs/options, internal CNY cost + SupplierProduct history. Costs never reach
  // the public mapper (strict whitelist).
  const excelProducts: Array<{
    id: string;
    sku: string;
    name: string;
    categorySlug: string;
    categoryName: string;
    costPriceCny: number;
    supplierId: string;
  }> = [];
  if (excelCatalog) {
    for (let i = 0; i < excelCatalog.products.length; i += 1) {
      const seed = excelCatalog.products[i];
      const category = excelCategories.get(seed.categorySlug);
      if (!category) continue;

      const cost =
        seed.costPriceCny != null && Number.isFinite(seed.costPriceCny)
          ? new Prisma.Decimal(seed.costPriceCny.toFixed(2))
          : null;
      const product = await prisma.product.upsert({
        where: { sku: seed.sku },
        update: {
          categoryId: category.id,
          name: seed.name,
          spec: seed.spec?.slice(0, 500) || null,
          moq: seed.moq,
          leadTimeDays: seed.leadTimeDays,
          description: seed.description || null,
          options: seed.options.length ? seed.options : undefined,
          packagingInfo: seed.packagingInfo,
          deliveryInfo: seed.deliveryInfo,
          certificationInfo: seed.certificationInfo,
          priceRef: cost,
          costPriceCny: cost,
          sourceSheet: seed.sheetName,
          sourceRow: seed.rowIndex,
          currency: 'CNY',
          status: 'PUBLISHED',
          publishedAt: new Date(Date.now() - i * 60_000),
          deletedAt: null,
        },
        create: {
          categoryId: category.id,
          sku: seed.sku,
          name: seed.name,
          spec: seed.spec?.slice(0, 500) || null,
          moq: seed.moq,
          leadTimeDays: seed.leadTimeDays,
          description: seed.description || null,
          options: seed.options.length ? seed.options : undefined,
          packagingInfo: seed.packagingInfo,
          deliveryInfo: seed.deliveryInfo,
          certificationInfo: seed.certificationInfo,
          priceRef: cost,
          costPriceCny: cost,
          sourceSheet: seed.sheetName,
          sourceRow: seed.rowIndex,
          currency: 'CNY',
          status: 'PUBLISHED',
          publishedAt: new Date(Date.now() - i * 60_000),
        },
      });

      await prisma.productSpec.deleteMany({ where: { productId: product.id } });
      if (seed.specs.length) {
        await prisma.productSpec.createMany({
          data: seed.specs.slice(0, 40).map((spec, specIndex) => ({
            productId: product.id,
            key: spec.label.slice(0, 100),
            value: spec.value.slice(0, 255),
            sortIndex: specIndex,
          })),
        });
      }

      await prisma.productImage.deleteMany({ where: { productId: product.id } });
      if (seed.images.length) {
        await prisma.productImage.createMany({
          data: seed.images.slice(0, 8).map((image, imageIndex) => ({
            productId: product.id,
            sourceUrl: image.src,
            alt: seed.name.slice(0, 200),
            licenseType: 'EXCEL_DEMO',
            licenseHolder: 'CVC demo workbook',
            sortIndex: imageIndex,
          })),
        });
      }

      // Rows without a supplier name belong to the Excel workbook, not to a
      // legacy demo supplier. Fall back to an Excel supplier (deterministically)
      // so their storefront card does not point at an unrelated industry.
      const excelSupplierList = [...excelSuppliers.values()];
      const supplier =
        (seed.supplierName ? excelSuppliers.get(seed.supplierName) : undefined) ??
        (excelSupplierList.length
          ? excelSupplierList[i % excelSupplierList.length]
          : suppliers[i % suppliers.length]);
      if (cost) {
        await prisma.supplierProduct.upsert({
          where: {
            supplierId_productId: { supplierId: supplier.id, productId: product.id },
          },
          update: {
            costPrice: cost,
            currency: 'CNY',
            moq: seed.moq,
            leadTimeDays: seed.leadTimeDays,
            listingStatus: 'APPROVED',
            approvedAt: new Date(),
            storeVisible: true,
          },
          create: {
            supplierId: supplier.id,
            productId: product.id,
            supplierSku: seed.sku,
            costPrice: cost,
            currency: 'CNY',
            moq: seed.moq,
            leadTimeDays: seed.leadTimeDays,
            listingStatus: 'APPROVED',
            approvedAt: new Date(),
            storeVisible: true,
          },
        });
      }

      const searchText = searchNormalize(
        [
          seed.name,
          category.name,
          category.name,
          seed.sku,
          seed.spec,
          ...seed.specs.map((spec) => `${spec.label} ${spec.value}`),
        ].join(' '),
      ).slice(0, 500);
      await prisma.searchDocument.upsert({
        where: { entityType_entityId: { entityType: 'product', entityId: product.id } },
        update: { title: seed.name, searchText, status: 'published' },
        create: {
          entityType: 'product',
          entityId: product.id,
          title: seed.name,
          searchText,
          data: { sku: seed.sku, categorySlug: seed.categorySlug, source: 'excel' },
          status: 'published',
        },
      });

      if (cost) {
        // H5.1 / H3.2 — seed the internal sourcing warehouse & CNY quote history
        // from the Excel catalogue (never exposed on public or buyer APIs).
        const whSupplier = await prisma.warehouseSupplier.upsert({
          where: { supplierId: supplier.id },
          update: {
            displayNameVi: supplier.name,
            province: 'Guangdong',
            legalVerificationStatus: 'VERIFIED',
            legalVerifiedById: cnLeadUser.id,
            legalVerifiedAt: new Date(),
          },
          create: {
            supplierId: supplier.id,
            legalNameZh: `${supplier.name} (中国制造工厂)`,
            displayNameVi: supplier.name,
            province: 'Guangdong',
            industrialCluster: '珠三角产业带',
            contactName: '张经理',
            contactPhone: '+86-13800138000',
            contactWechat: `wx_${supplier.id.slice(-8)}`,
            source1688Url: `https://detail.1688.com/offer/${seed.sku.toLowerCase()}.html`,
            legalVerificationStatus: 'VERIFIED',
            legalVerifiedById: cnLeadUser.id,
            legalVerifiedAt: new Date(),
          },
        });

        let whProduct = await prisma.warehouseProductSpec.findFirst({
          where: { catalogProductId: product.id },
          select: { id: true },
        });
        if (!whProduct) {
          whProduct = await prisma.warehouseProductSpec.create({
            data: {
              catalogProductId: product.id,
              categoryId: category.id,
              nameVi: product.name,
              canonicalSpecs: seed.specs as unknown as Prisma.InputJsonValue,
              searchKeywords: searchText,
            },
            select: { id: true },
          });
        }

        const existingQuotes = await prisma.warehouseQuoteHistory.count({
          where: {
            warehouseSupplierId: whSupplier.id,
            warehouseProductId: whProduct.id,
          },
        });
        if (existingQuotes === 0) {
          await prisma.warehouseQuoteHistory.create({
            data: {
              warehouseSupplierId: whSupplier.id,
              warehouseProductId: whProduct.id,
              quotedByUserId: cnSourcingUser.id,
              quantity: seed.moq,
              unit: 'Cái',
              unitPriceCny: cost,
              moq: seed.moq,
              incoterms: 'EXW',
              taxIncluded: false,
              leadTimeDays: seed.leadTimeDays,
              specMatchStatus: 'EXACT_MATCH',
              exchangeRateVnd: new Prisma.Decimal(excelCatalog.fx.defaultRate),
              sourceNote: `Excel seed (${seed.sheetName} #${seed.rowIndex})`,
            },
          });
        }

        excelProducts.push({
          id: product.id,
          sku: product.sku,
          name: product.name,
          categorySlug: seed.categorySlug,
          categoryName: category.name,
          costPriceCny: seed.costPriceCny as number,
          supplierId: supplier.id,
        });
      }
    }
  }

  // Soft-delete every category that is not one of the 40 Excel industries so
  // the public rail shows exactly 40 (legacy demo categories and leftover test
  // categories are hidden, not physically removed).
  if (excelCatalog && excelCategories.size > 0) {
    await prisma.category.updateMany({
      where: { deletedAt: null, slug: { notIn: [...excelCategories.keys()] } },
      data: { deletedAt: new Date() },
    });
  }

  // 7) Partner Banners
  const existingBannerCount = await prisma.partnerBanner.count();
  if (existingBannerCount === 0) {
    await prisma.partnerBanner.createMany({
      data: [
        {
          partnerType: 'SUPPLIER',
          name: 'Hải Châu Textile — Đối tác Dệt may Chiến lược',
          position: 'HOME_TOP',
          linkUrl: '/market?tab=stores',
          sortIndex: 1,
          isActive: true,
        },
        {
          partnerType: 'SHIPPING',
          name: 'CVC Cross-Border Logistics — Tuyến Chính Ngạch Quảng Châu → TP.HCM',
          position: 'CATEGORY_SIDEBAR',
          linkUrl: '/services',
          sortIndex: 2,
          isActive: true,
        },
      ],
    });
  }

  // 8) Stores (20), assigning ST01..ST04 directly to `retailer@cvc.dev` so Retailer POS & Store pages have rich data immediately
  const stores: { id: string; name: string; code: string }[] = [];
  for (let i = 0; i < 20; i++) {
    const name = storeNames[i % 10] + (i > 9 ? ' 2' : '');
    const code = `ST${String(i + 1).padStart(2, '0')}`;
    const store = await prisma.store.upsert({
      where: { code },
      update: { ownerId: retailerUser.id },
      create: {
        ownerId: retailerUser.id,
        name,
        code,
        province: cities[i % 10],
        district: `Quận ${(i % 7) + 1}`,
        address: `${12 + i * 7} Nguyễn Văn Linh`,
        phone: `090000${String(1000 + i)}`,
        isActive: i < 16,
      },
    });
    stores.push({ id: store.id, name: store.name, code: store.code ?? code });
  }

  // 9) Campaigns (3): CP01 OPEN for registration in the future, CP02 & CP03 in DISTRIBUTION
  const campaignSeeds = [
    {
      name: 'Container tã em bé AirSoft size M/L/XL',
      productIndex: 2,
      capacity: 7200,
      stage: 'REGISTRATION' as const,
      status: 'ACTIVE' as const,
      retail: 169000,
      cost: 112000,
      participantShare: 0.4,
      retailerShare: 0.4,
      cvcFee: 0.2,
      logistics: 2000,
      storage: 500,
      deadline: new Date(Date.now() + 45 * 86_400_000),
    },
    {
      name: 'Container bộ hộp thực phẩm 5 món',
      productIndex: 3,
      capacity: 3000,
      stage: 'DISTRIBUTION' as const,
      status: 'CLOSED' as const,
      retail: 129000,
      cost: 82000,
      participantShare: 0.4,
      retailerShare: 0.4,
      cvcFee: 0.2,
      logistics: 1500,
      storage: 400,
      deadline: new Date(Date.now() - 25 * 86_400_000),
    },
    {
      name: 'Container bình giữ nhiệt 600 ml',
      productIndex: 4,
      capacity: 2000,
      stage: 'DISTRIBUTION' as const,
      status: 'CLOSED' as const,
      retail: 189000,
      cost: 125000,
      participantShare: 0.4,
      retailerShare: 0.4,
      cvcFee: 0.2,
      logistics: 2000,
      storage: 500,
      deadline: new Date(Date.now() - 40 * 86_400_000),
    },
  ];

  const campaigns: { id: string; productIndex: number; cost: number; retail: number }[] = [];
  for (const seed of campaignSeeds) {
    const found = await prisma.campaign.findFirst({ where: { name: seed.name } });
    const campaign = found
      ? await prisma.campaign.update({
          where: { id: found.id },
          data: {
            deadline: seed.deadline,
            participantShareRate: seed.participantShare,
            retailerShareRate: seed.retailerShare,
            cvcFeeRate: seed.cvcFee,
          },
        })
      : await prisma.campaign.create({
          data: {
            name: seed.name,
            capacity: seed.capacity,
            stage: seed.stage,
            status: seed.status,
            deadline: seed.deadline,
            supplierId: suppliers[seed.productIndex % suppliers.length].id,
            createdById: salesUser.id,
            costPrice: seed.cost,
            retailPrice: seed.retail,
            currency: 'VND',
            participantShareRate: seed.participantShare,
            retailerShareRate: seed.retailerShare,
            cvcFeeRate: seed.cvcFee,
            logisticsCost: seed.logistics,
            storageCost: seed.storage,
            otherCost: 0,
            depositRate: 0.3,
            returnAfterDays: 45,
            returnBonusRate: 0.03,
          },
        });
    campaigns.push({
      id: campaign.id,
      productIndex: seed.productIndex,
      cost: seed.cost,
      retail: seed.retail,
    });

    await prisma.campaignLine.upsert({
      where: {
        campaignId_productId: {
          campaignId: campaign.id,
          productId: products[seed.productIndex].id,
        },
      },
      update: {},
      create: {
        campaignId: campaign.id,
        productId: products[seed.productIndex].id,
        plannedQty: seed.capacity,
        unitPrice: seed.retail,
      },
    });

    const riskCount = await prisma.campaignRisk.count({ where: { campaignId: campaign.id } });
    if (riskCount === 0) {
      await prisma.campaignRisk.create({
        data: {
          campaignId: campaign.id,
          kind: 'LOGISTICS',
          level: 'MEDIUM',
          note: 'Biến động thông quan biên giới & sức mua theo mùa',
          mitigation:
            'Khai báo hải quan chính ngạch trước 7 ngày; áp dụng quyền hoàn hàng sau 45 ngày theo thỏa thuận.',
          recordedById: adminId,
        },
      });
    }
  }

  // 9b) H3 — Mua hộ campaigns & Bán giùm listings built from real Excel items.
  // CNY cost is converted with the system FX setting (default 3600), never the
  // stale Excel 3980 rate. Terms stay 45-day return + 3%; the UI already labels
  // expected profit as “Lợi nhuận dự kiến / Không cam kết lợi nhuận”.
  if (excelCatalog && excelProducts.length) {
    const fxRate = await getCnyVndRate(excelCatalog.fx.defaultRate ?? 3600);
    const preferredCategories = ['den-thanh-pham', 'pin-ac-quy-nang-luong', 'do-dien'];
    const chosen: typeof excelProducts = [];
    for (const slug of preferredCategories) {
      const found = excelProducts.find(
        (row) => row.categorySlug === slug && !chosen.some((pick) => pick.id === row.id),
      );
      if (found) chosen.push(found);
    }
    for (const row of excelProducts) {
      if (chosen.length >= 3) break;
      if (!chosen.some((pick) => pick.id === row.id)) chosen.push(row);
    }

    const campaignProductIds = new Set<string>();
    for (let idx = 0; idx < chosen.length; idx += 1) {
      const product = chosen[idx];
      campaignProductIds.add(product.id);
      const costVnd = toVnd(product.costPriceCny, fxRate);
      const retailVnd = toVndRetail(costVnd, idx === 0 ? 1.32 : 1.38);
      const capacity = 600 + idx * 250;
      const isOpen = idx === 0;
      const deadline = new Date(Date.now() + (isOpen ? 60 : -(20 + idx * 15)) * 86_400_000);
      const name = `Lô Excel — ${product.name}`.slice(0, 200);
      const existing = await prisma.campaign.findFirst({ where: { name } });
      const campaignData = {
        name,
        capacity,
        stage: (isOpen ? 'REGISTRATION' : 'DISTRIBUTION') as 'REGISTRATION' | 'DISTRIBUTION',
        status: (isOpen ? 'ACTIVE' : 'CLOSED') as 'ACTIVE' | 'CLOSED',
        deadline,
        supplierId: product.supplierId,
        createdById: salesUser.id,
        costPrice: costVnd,
        retailPrice: retailVnd,
        currency: 'VND',
        participantShareRate: 0.4,
        retailerShareRate: 0.4,
        cvcFeeRate: 0.2,
        logisticsCost: 2000,
        storageCost: 500,
        otherCost: 0,
        depositRate: 0.3,
        returnAfterDays: 45,
        returnBonusRate: 0.03,
      };
      const campaign = existing
        ? await prisma.campaign.update({ where: { id: existing.id }, data: campaignData })
        : await prisma.campaign.create({ data: campaignData });

      await prisma.campaignLine.upsert({
        where: {
          campaignId_productId: { campaignId: campaign.id, productId: product.id },
        },
        update: { plannedQty: capacity, unitPrice: retailVnd },
        create: {
          campaignId: campaign.id,
          productId: product.id,
          plannedQty: capacity,
          unitPrice: retailVnd,
        },
      });

      const riskCount = await prisma.campaignRisk.count({ where: { campaignId: campaign.id } });
      if (riskCount === 0) {
        await prisma.campaignRisk.create({
          data: {
            campaignId: campaign.id,
            kind: 'FX',
            level: 'MEDIUM',
            note: 'Lợi nhuận dự kiến — không cam kết lợi nhuận. Tỷ giá CNY/VND có thể biến động.',
            mitigation:
              'Chốt tỷ giá theo cấu hình hệ thống trước khi mở bán; hoàn hàng sau 45 ngày + 3% theo thỏa thuận.',
            recordedById: adminId,
          },
        });
      }

      const listingStores = [stores[idx % stores.length], stores[(idx + 2) % stores.length]];
      for (const store of listingStores) {
        const existingListing = await prisma.resaleListing.findFirst({
          where: { campaignId: campaign.id, productId: product.id, storeId: store.id },
        });
        const listingData = {
          campaignId: campaign.id,
          productId: product.id,
          storeId: store.id,
          title: `Nhận bán giùm ${product.name} (${store.code})`.slice(0, 200),
          salePrice: retailVnd,
          retailerShareAmount: Math.round(retailVnd * 0.12),
          currency: 'VND',
          quantityRemaining: 120 + idx * 40,
          isActive: true,
        };
        if (existingListing) {
          await prisma.resaleListing.update({
            where: { id: existingListing.id },
            data: listingData,
          });
        } else {
          await prisma.resaleListing.create({ data: listingData });
        }
      }
    }

    // Every other real item is also consigned to a store so Bán giùm has a
    // full, image-backed shelf (not just the 3 campaign hero SKUs).
    const bulk = excelProducts.filter((row) => !campaignProductIds.has(row.id));
    for (let i = 0; i < bulk.length; i += 1) {
      const product = bulk[i];
      const store = stores[i % stores.length];
      const salePrice = toVndRetail(toVnd(product.costPriceCny, fxRate));
      const existingListing = await prisma.resaleListing.findFirst({
        where: { campaignId: null, productId: product.id, storeId: store.id },
      });
      const listingData = {
        productId: product.id,
        storeId: store.id,
        title: `Nhận bán giùm ${product.name} (${store.code})`.slice(0, 200),
        salePrice,
        retailerShareAmount: Math.round(salePrice * 0.12),
        currency: 'VND',
        quantityRemaining: 60 + (i % 5) * 20,
        isActive: true,
      };
      if (existingListing) {
        await prisma.resaleListing.update({
          where: { id: existingListing.id },
          data: listingData,
        });
      } else {
        await prisma.resaleListing.create({ data: listingData });
      }
    }

    console.log(
      `[seed] H3 Excel catalogue: ${excelCatalog.categories.length} categories, ${
        excelCatalog.products.length
      } products, ${excelProducts.length} with internal CNY cost, ${excelSuppliers.size} Excel suppliers, 3 Mua hộ campaigns @ FX ${fxRate}.`,
    );
  }

  // 10) Participations (for `participant@cvc.dev` + legacy participants)
  const participationSeeds = [
    { campaignIndex: 1, userId: participantUser.id, qty: 1200 },
    { campaignIndex: 1, userId: legacyParticipants[0].id, qty: 1800 },
    { campaignIndex: 2, userId: participantUser.id, qty: 800 },
    { campaignIndex: 2, userId: legacyParticipants[1].id, qty: 1200 },
  ];
  for (const seed of participationSeeds) {
    const campaign = campaigns[seed.campaignIndex];
    const part = await prisma.participation.upsert({
      where: { campaignId_userId: { campaignId: campaign.id, userId: seed.userId } },
      update: {},
      create: {
        campaignId: campaign.id,
        userId: seed.userId,
        amountPaid: seed.qty * campaign.cost,
        unitsBought: seed.qty,
        status: 'ACTIVE',
      },
    });
    const prodId = products[campaign.productIndex].id;
    await prisma.participationLine.upsert({
      where: {
        participationId_productId: { participationId: part.id, productId: prodId },
      },
      update: {},
      create: {
        participationId: part.id,
        productId: prodId,
        unitsBought: seed.qty,
        unitPrice: campaign.cost,
      },
    });
  }

  // 11) Allocations, Inventory Lots/Movements/Balances, Sales & Resale Listings
  const allocationSeeds = [
    { campaignIndex: 1, storeIndex: 0, qty: 600, days: 28 },
    { campaignIndex: 1, storeIndex: 1, qty: 700, days: 28 },
    { campaignIndex: 2, storeIndex: 0, qty: 350, days: 10 },
    { campaignIndex: 2, storeIndex: 1, qty: 300, days: 10 },
  ];
  const lotsByProduct = new Map<number, string>();
  for (const seed of allocationSeeds) {
    const campaign = campaigns[seed.campaignIndex];
    const store = stores[seed.storeIndex];
    const productId = products[campaign.productIndex].id;

    let lotId = lotsByProduct.get(campaign.productIndex);
    if (!lotId) {
      const existingLot = await prisma.inventoryLot.findFirst({
        where: { campaignId: campaign.id, productId },
      });
      const lot =
        existingLot ??
        (await prisma.inventoryLot.create({
          data: { productId, campaignId: campaign.id, lotNo: `LOT-${campaign.productIndex + 1}` },
        }));
      lotId = lot.id;
      lotsByProduct.set(campaign.productIndex, lotId);
    }

    const existing = await prisma.allocation.findFirst({
      where: { campaignId: campaign.id, storeId: store.id, note: SEED_NOTE },
    });
    if (!existing) {
      const allocation = await prisma.allocation.create({
        data: {
          campaignId: campaign.id,
          storeId: store.id,
          allocatedById: adminId,
          status: 'RECEIVED',
          allocatedAt: new Date(Date.now() - seed.days * 86_400_000),
          receivedAt: new Date(Date.now() - (seed.days - 1) * 86_400_000),
          note: SEED_NOTE,
        },
      });
      await prisma.allocationLine.create({
        data: { allocationId: allocation.id, productId, quantity: seed.qty },
      });
      await prisma.inventoryMovement.create({
        data: {
          lotId,
          storeId: store.id,
          type: 'RECEIVE',
          quantity: seed.qty,
          referenceType: 'allocation',
          referenceId: allocation.id,
          note: SEED_NOTE,
          createdById: adminId,
        },
      });
      await prisma.inventoryBalance.upsert({
        where: { lotId_storeId: { lotId, storeId: store.id } },
        update: { quantity: { increment: seed.qty } },
        create: { lotId, storeId: store.id, quantity: seed.qty },
      });
    }

    const existingListing = await prisma.resaleListing.findFirst({
      where: { storeId: store.id, campaignId: campaign.id },
    });
    if (!existingListing) {
      await prisma.resaleListing.create({
        data: {
          campaignId: campaign.id,
          productId,
          storeId: store.id,
          title: `Nhận bán giùm ${catalog[campaign.productIndex][0]} (${store.code})`,
          salePrice: campaign.retail,
          retailerShareAmount: Math.round(campaign.retail * 0.12),
          quantityRemaining: seed.qty,
        },
      });
    }
  }

  const saleSeeds = [
    { campaignIndex: 2, storeIndex: 0, qty: 45, price: 189000, daysAgo: 5 },
    { campaignIndex: 2, storeIndex: 1, qty: 80, price: 189000, daysAgo: 4 },
    { campaignIndex: 1, storeIndex: 0, qty: 110, price: 129000, daysAgo: 3 },
    { campaignIndex: 1, storeIndex: 1, qty: 95, price: 129000, daysAgo: 1 },
  ];
  for (const seed of saleSeeds) {
    const campaign = campaigns[seed.campaignIndex];
    const store = stores[seed.storeIndex];
    const productId = products[campaign.productIndex].id;
    const soldAt = new Date(Date.now() - seed.daysAgo * 86_400_000);
    const existingSale = await prisma.sale.findFirst({
      where: { storeId: store.id, campaignId: campaign.id, note: SEED_NOTE },
    });
    if (existingSale) continue;
    const sale = await prisma.sale.create({
      data: {
        storeId: store.id,
        campaignId: campaign.id,
        soldById: retailerUser.id,
        soldAt,
        totalAmount: seed.qty * seed.price,
        note: SEED_NOTE,
      },
    });
    await prisma.saleLine.create({
      data: { saleId: sale.id, productId, quantity: seed.qty, unitPrice: seed.price },
    });
    const lotId = lotsByProduct.get(campaign.productIndex);
    if (lotId) {
      await prisma.inventoryMovement.create({
        data: {
          lotId,
          storeId: store.id,
          type: 'ISSUE',
          quantity: -seed.qty,
          referenceType: 'sale',
          referenceId: sale.id,
          note: SEED_NOTE,
          createdById: retailerUser.id,
        },
      });
      await prisma.inventoryBalance.upsert({
        where: { lotId_storeId: { lotId, storeId: store.id } },
        update: { quantity: { decrement: seed.qty } },
        create: { lotId, storeId: store.id, quantity: -seed.qty },
      });
    }
  }

  // 12) Buyer RFQs + Supplier Quotes + Active Order + Deal Room + Shipment
  const rfqOpen = await prisma.sourcingRequest.upsert({
    where: { requestNo: 'CVC-RFQ-2026-001' },
    update: { assignedToId: salesUser.id },
    create: {
      requestNo: 'CVC-RFQ-2026-001',
      buyerId: buyerUser.id,
      title: 'Áo mưa bộ phản quang 2 lớp in logo doanh nghiệp',
      content:
        'Cần đặt 1.500 bộ áo mưa vải dù 210T ép seam chống thấm tuyệt đối, đóng túi khóa kéo.',
      quantity: 1500,
      market: 'Việt Nam',
      targetPrice: 95000,
      currency: 'VND',
      categoryId: categories.get('May mặc')?.id ?? null,
      referenceProductId: products[0].id,
      status: 'QUOTED',
      assignedToId: salesUser.id,
      expiresAt: new Date(Date.now() + 20 * 86_400_000),
      slaDueAt: new Date(Date.now() + 2 * 86_400_000),
    },
  });

  for (const [sIdx, cnyPrice, lead] of [
    [0, 26.5, 14],
    [6, 28.0, 12],
  ] as const) {
    const sup = suppliers[sIdx];
    const existingQuote = await prisma.quote.findFirst({
      where: { requestId: rfqOpen.id, supplierId: sup.id },
    });
    if (!existingQuote) {
      await prisma.quote.create({
        data: {
          requestId: rfqOpen.id,
          supplierId: sup.id,
          unitPrice: Math.round(cnyPrice * 3600),
          currency: 'VND',
          moq: 500,
          leadTimeDays: lead,
          deliveryTerms: 'DDP Kho TP. Hồ Chí Minh',
          validUntil: new Date(Date.now() + 15 * 86_400_000),
          note: 'Bao gồm in lụa logo 2 vị trí trước ngực và sau lưng.',
          status: 'SUBMITTED',
        },
      });
    }
  }

  const rfqConverted = await prisma.sourcingRequest.upsert({
    where: { requestNo: 'CVC-RFQ-2026-002' },
    update: { assignedToId: salesUser.id },
    create: {
      requestNo: 'CVC-RFQ-2026-002',
      buyerId: buyerUser.id,
      title: 'Áo khoác gió đồng phục 2 lớp chống tia UV',
      content: 'Đơn hàng 800 áo khoác gió cho chuỗi giao nhận nội thành.',
      quantity: 800,
      market: 'Việt Nam',
      targetPrice: 185000,
      currency: 'VND',
      categoryId: categories.get('May mặc')?.id ?? null,
      referenceProductId: products[13].id,
      status: 'CONVERTED',
      assignedToId: salesUser.id,
    },
  });

  const order = await prisma.order.upsert({
    where: { orderNo: 'CVC-ORD-2026-001' },
    update: {},
    create: {
      orderNo: 'CVC-ORD-2026-001',
      buyerId: buyerUser.id,
      supplierId: suppliers[0].id,
      sourcingRequestId: rfqConverted.id,
      status: 'SHIPPING',
      stageIndex: 6,
      totalAmount: 148_000_000,
      depositAmount: 44_400_000,
      currency: 'VND',
      note: 'Đơn hàng áo khoác gió 800 chiếc — đang vận chuyển chính ngạch về kho TP.HCM',
    },
  });

  const room = await prisma.dealRoom.upsert({
    where: { orderId: order.id },
    update: {},
    create: {
      orderId: order.id,
      sourcingRequestId: rfqConverted.id,
      title: 'Deal Room • CVC-ORD-2026-001 (Áo khoác gió 2 lớp)',
      status: 'OPEN',
    },
  });

  for (const [uId, role] of [
    [buyerUser.id, 'buyer'],
    [supplierUser.id, 'supplier'],
    [salesUser.id, 'sales'],
    [adminId, 'admin'],
  ] as const) {
    await prisma.dealRoomMember.upsert({
      where: { roomId_userId: { roomId: room.id, userId: uId } },
      update: {},
      create: { roomId: room.id, userId: uId, role },
    });
  }

  const msgCount = await prisma.message.count({ where: { roomId: room.id } });
  if (msgCount === 0) {
    await prisma.message.createMany({
      data: [
        {
          roomId: room.id,
          senderId: salesUser.id,
          type: 'SYSTEM',
          body: 'Chào mừng hai bên vào Deal Room CVC-ORD-2026-001. Mọi trao đổi điều khoản và tiến độ đều được lưu vết minh bạch.',
        },
        {
          roomId: room.id,
          senderId: supplierUser.id,
          type: 'TEXT',
          body: 'Xưởng Hải Châu đã hoàn tất kiểm hàng đóng kiện 800 áo khoác và bàn giao cho đơn vị vận chuyển.',
        },
        {
          roomId: room.id,
          senderId: buyerUser.id,
          type: 'TEXT',
          body: 'Cảm ơn xưởng và CVC, bên mình đã chuẩn bị kho Quận 7 để tiếp nhận lô hàng.',
        },
      ],
    });
  }

  const existingShipment = await prisma.shipment.findFirst({ where: { orderId: order.id } });
  if (!existingShipment) {
    const shp = await prisma.shipment.create({
      data: {
        orderId: order.id,
        carrier: 'SF Express Cross-Border',
        trackingNo: 'SF889920261205VN',
        trackingUrl: 'https://www.sf-express.com',
        status: 'IN_TRANSIT',
        createdById: supplierUser.id,
        shippedAt: new Date(Date.now() - 2 * 86_400_000),
        expectedAt: new Date(Date.now() + 3 * 86_400_000),
      },
    });
    await prisma.shipmentStop.createMany({
      data: [
        {
          shipmentId: shp.id,
          type: 'FACTORY_DISPATCHED',
          location: 'Nhà máy Quảng Châu',
          description: 'Hàng đã rời nhà máy',
          occurredAt: new Date(Date.now() - 2 * 86_400_000),
          enteredById: supplierUser.id,
        },
        {
          shipmentId: shp.id,
          type: 'INTERNATIONAL_TRANSIT',
          location: 'Cửa khẩu Hữu Nghị',
          description: 'Đang làm thủ tục thông quan chính ngạch',
          occurredAt: new Date(Date.now() - 86_400_000),
          enteredById: salesUser.id,
        },
      ],
    });
  }

  // 13) QC Checklist, QC Report, Field Inspection, CRM Contacts & Support Ticket
  let qcTemplate = await prisma.qcChecklistTemplate.findFirst();
  if (!qcTemplate) {
    qcTemplate = await prisma.qcChecklistTemplate.create({
      data: {
        name: 'Checklist Kiểm định Xuất xưởng & Nhập kho CVC',
        description: 'Áp dụng cho hàng may mặc, gia dụng và tiêu dùng',
        isActive: true,
        items: [
          { key: 'packaging', label: 'Thùng carton nguyên vẹn, đủ tem mã lô', required: true },
          { key: 'quantity', label: 'Đếm ngẫu nhiên đúng quy cách đóng gói', required: true },
          { key: 'finish', label: 'Đường may / bề mặt không lỗi ngoại quan', required: true },
        ],
      },
    });
  }

  const existingQcReport = await prisma.qcReport.findFirst({ where: { orderId: order.id } });
  if (!existingQcReport) {
    await prisma.qcReport.create({
      data: {
        orderId: order.id,
        templateId: qcTemplate.id,
        passed: true,
        checkedById: inspectorUser.id,
        note: 'Đạt tiêu chuẩn AQL 2.5 trước khi xuất xưởng.',
        items: [
          { key: 'packaging', passed: true },
          { key: 'quantity', passed: true },
          { key: 'finish', passed: true },
        ],
      },
    });
  }

  const firstLotId = lotsByProduct.get(3);
  const existingInspection = await prisma.inspection.findFirst({
    where: { storeId: stores[0].id, inspectedById: inspectorUser.id },
  });
  if (!existingInspection && firstLotId) {
    const bal = await prisma.inventoryBalance.findUnique({
      where: { lotId_storeId: { lotId: firstLotId, storeId: stores[0].id } },
    });
    const sysQty = bal?.quantity ?? 490;
    const insp = await prisma.inspection.create({
      data: {
        storeId: stores[0].id,
        lotId: firstLotId,
        status: 'COUNTED',
        inspectedById: inspectorUser.id,
        note: 'Kiểm kê định kỳ cửa hàng ST01 — khớp tồn thực tế',
        totalSystem: sysQty,
        totalCounted: sysQty,
        totalDifference: 0,
        totalAbsoluteDifference: 0,
      },
    });
    await prisma.inspectionCount.create({
      data: {
        inspectionId: insp.id,
        lotId: firstLotId,
        productId: products[3].id,
        systemQuantity: sysQty,
        countedQuantity: sysQty,
        difference: 0,
      },
    });
  }

  const crmCount = await prisma.crmContact.count({ where: { assignedToId: salesUser.id } });
  if (crmCount === 0) {
    await prisma.crmContact.createMany({
      data: [
        {
          name: 'Công ty TNHH Thời Trang Nam Việt',
          phone: '0908112233',
          email: 'procurement@namviet.vn',
          type: 'buyer',
          userId: buyerUser.id,
          assignedToId: salesUser.id,
          stage: 'NEGOTIATION',
          nextFollowUpAt: new Date(Date.now() + 86_400_000),
          reminderNote: 'Gọi xác nhận lịch nhận lô áo khoác gió CVC-ORD-2026-001',
        },
        {
          name: 'Hệ thống Mẹ & Bé An Nhiên',
          phone: '0909445566',
          email: 'retailer@cvc.dev',
          type: 'retailer',
          userId: retailerUser.id,
          storeId: stores[0].id,
          assignedToId: salesUser.id,
          stage: 'WON',
          reminderNote: 'Đối tác điểm bán tiêu biểu khu vực TP.HCM',
        },
      ],
    });
  }

  await prisma.supportTicket.upsert({
    where: { ticketNo: 'CVC-SUP-2026-001' },
    update: {},
    create: {
      ticketNo: 'CVC-SUP-2026-001',
      userId: buyerUser.id,
      subject: 'Tư vấn thủ tục xuất hóa đơn VAT cho phí dịch vụ tìm nguồn',
      category: 'PAYMENT',
      status: 'OPEN',
      priority: 'NORMAL',
      assignedToId: adminId,
      messages: {
        create: [
          {
            authorId: buyerUser.id,
            fromStaff: false,
            body: 'Nhờ đội ngũ CVC hướng dẫn cung cấp thông tin MST công ty để nhận hóa đơn phí dịch vụ.',
          },
          {
            authorId: adminId,
            fromStaff: true,
            body: 'Chào anh Minh Khôi, kế toán CVC sẽ xuất hóa đơn điện tử ngay sau khi đơn hoàn tất đối soát và gửi PDF qua email của anh.',
          },
        ],
      },
    },
  });

  const roleSupportSeeds = [
    {
      ticketNo: 'CVC-SUP-2026-002',
      userId: participantUser.id,
      subject: 'Xác nhận lịch nhận hàng nguyên lô áo mưa tại kho TP.HCM',
      category: 'SHIPPING',
      body: 'Cho tôi hỏi khung giờ mở cửa kho nhận hàng lô mua hộ cuối tuần này.',
      reply: 'Kho CVC Quận 7 mở cửa từ 08:00 đến 17:30 cả Thứ Bảy anh/chị nhé.',
    },
    {
      ticketNo: 'CVC-SUP-2026-003',
      userId: retailerUser.id,
      subject: 'Đối chiếu biên bản điều phối điểm bán ST01',
      category: 'ORDER',
      body: 'Điểm bán ST01 đã ký nhận đủ 120 sản phẩm đợt đầu, nhờ CVC cập nhật trạng thái.',
      reply: 'Bộ phận vận hành kho CVC đã ghi nhận biên bản nhận hàng của điểm bán ST01.',
    },
    {
      ticketNo: 'CVC-SUP-2026-004',
      userId: supplierUser.id,
      subject: 'Hỗ trợ duyệt bổ sung chứng chỉ ISO 9001 trên Gian hàng',
      category: 'ACCOUNT',
      body: 'Nhà máy vừa cập nhật bản PDF chứng chỉ ISO 9001 mới, nhờ CVC kiểm duyệt.',
      reply:
        'Đội ngũ kiểm duyệt Catalog CVC đã duyệt hiển thị chứng chỉ trên gian hàng của quý đối tác.',
    },
  ];
  for (const rs of roleSupportSeeds) {
    await prisma.supportTicket.upsert({
      where: { ticketNo: rs.ticketNo },
      update: {},
      create: {
        ticketNo: rs.ticketNo,
        userId: rs.userId,
        subject: rs.subject,
        category: rs.category,
        status: 'PENDING',
        priority: 'NORMAL',
        assignedToId: adminId,
        messages: {
          create: [
            { authorId: rs.userId, fromStaff: false, body: rs.body },
            { authorId: adminId, fromStaff: true, body: rs.reply },
          ],
        },
      },
    });
  }

  // Seed representative notifications across all 7 role accounts (F62)
  const roleNotifSeeds = [
    {
      userId: buyerUser.id,
      event: 'order.status_changed',
      title: 'Đơn hàng CVC-ORD-2026-001 đang vận chuyển quốc tế',
      body: 'Lô hàng đã rời nhà máy Quảng Châu và đang làm thủ tục thông quan tại cửa khẩu Hữu Nghị.',
      data: { orderId: order.id, orderNo: order.orderNo },
    },
    {
      userId: participantUser.id,
      event: 'campaign.stage_advanced',
      title: 'Lô hàng tham gia đã chuyển bước Kiểm định QC',
      body: 'Đội kiểm định CVC đã cập nhật biên bản kiểm tra chất lượng trước xuất xưởng.',
      data: {},
    },
    {
      userId: retailerUser.id,
      event: 'retail.allocation_ready',
      title: 'Có đợt phân bổ hàng bán giùm mới về điểm bán ST01',
      body: 'Vui lòng kiểm đếm thực nhận và xác nhận trên màn Nhận hàng điều phối.',
      data: {},
    },
    {
      userId: supplierUser.id,
      event: 'supplier.store_approved',
      title: 'Gian hàng của bạn đã được duyệt hiển thị công khai',
      body: 'Gian hàng đã xuất bản tại /gian-hang/hai-chau-textile và sẵn sàng nhận yêu cầu báo giá.',
      data: { slug: 'hai-chau-textile' },
    },
    {
      userId: salesUser.id,
      event: 'sourcing.request_created',
      title: 'Yêu cầu tìm nguồn mới cần tiếp nhận',
      body: 'Khách hàng vừa gửi yêu cầu báo giá mới trên hệ thống, vui lòng kiểm tra SLA.',
      data: {},
    },
    {
      userId: inspectorUser.id,
      event: 'inspection.assigned',
      title: 'Lịch kiểm kê thực địa điểm bán ST01',
      body: 'Phiếu kiểm kê định kỳ cửa hàng ST01 đã sẵn sàng để đối chiếu tồn thực tế.',
      data: {},
    },
    {
      userId: adminId,
      event: 'supplier.store_submitted',
      title: 'Gian hàng Ningbo Homeware OEM đang chờ duyệt',
      body: 'Có 1 hồ sơ gian hàng nhà cung cấp mới trong hàng đợi Admin Catalog.',
      data: {},
    },
  ];
  for (const rn of roleNotifSeeds) {
    const exists = await prisma.notification.findFirst({
      where: { userId: rn.userId, event: rn.event },
    });
    if (!exists) {
      await prisma.notification.create({
        data: {
          userId: rn.userId,
          event: rn.event,
          title: rn.title,
          body: rn.body,
          data: rn.data,
        },
      });
    }
  }

  // 14) Record clean MoneyConservationRun (OK) so Admin Dashboard & Finance Ledger show healthy status
  const consCount = await prisma.moneyConservationRun.count();
  if (consCount === 0) {
    await prisma.moneyConservationRun.create({
      data: {
        source: 'SEED_BOOTSTRAP',
        status: 'OK',
        ledgerBalanced: true,
        debitTotal: 0,
        creditTotal: 0,
        walletsChecked: 10,
        walletMismatches: 0,
      },
    });
  }

  console.log(
    'Full dev seed completed: 7 role accounts (Dev@123456), 18 legacy suppliers + Excel suppliers, 8 approved storefronts (+1 pending), 30 legacy products + 116 Excel products with sharp WebP images, 20 stores, 3 legacy + 3 Excel campaigns, retail listings, RFQs/quotes, active Order + Deal Room, POS sales, CRM, QC & conservation OK.',
  );
}

async function main(): Promise<void> {
  if (isProductionSeedMode()) {
    const { adminResult } = await runProductionSeed(prisma, process.env);
    const appUrl = (process.env.APP_URL ?? 'https://cvc.vn').replace(/\/+$/, '');
    if (adminResult?.setupToken) {
      console.log(
        JSON.stringify({
          mode: 'production',
          adminEmail: adminResult.email,
          created: adminResult.created,
          setupUrl: `${appUrl}/reset-password?token=${adminResult.setupToken}`,
        }),
      );
    }
    console.log(
      'Production seed done: system settings + FX rate + v2 contract templates (zero sample catalog/accounts, no default passwords).',
    );
    return;
  }

  await ensureSettings(prisma);
  await ensureContractTemplates(prisma);
  await seedDevDataset();
}

if (require.main === module) {
  main()
    .catch((error) => {
      console.error(error);
      process.exit(1);
    })
    .finally(() => {
      void prisma.$disconnect();
    });
}
