import { createHash, randomBytes } from 'node:crypto';

import { hash } from '@node-rs/argon2';
import { Prisma, type PrismaClient } from '@prisma/client';
import { z } from 'zod';

import { type AuditEntry, AuditService } from '../common/audit/audit.service';
import { SETTING_DEFINITIONS } from '../settings/setting-schemas';
import { ensureSupplierWarehouse, lockSupplier } from '../suppliers/supplier-warehouse';

const ARGON2_OPTIONS = { timeCost: 2, memoryCost: 19456, parallelism: 1 } as const;
const SETUP_TOKEN_TTL_HOURS = 24;

const LEGACY_SYSTEM_SETTINGS: Array<{ key: string; value: unknown }> = [
  { key: 'fx.cny_vnd.default', value: { rate: 3600 } },
  { key: 'campaign.deposit_rate', value: { rate: 0.3 } },
  { key: 'campaign.return_after_days', value: { days: 45 } },
  { key: 'campaign.return_bonus_rate', value: { rate: 0.03 } },
  { key: 'sourcing.horizon_days', value: { days: 30 } },
  { key: 'sourcing.default_lead_days', value: { days: 25 } },
];

export const BILINGUAL_SOURCING_V2_CONTENT = [
  'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM / SOCIALIST REPUBLIC OF VIETNAM',
  'Độc lập - Tự do - Hạnh phúc / Independence - Freedom - Happiness',
  '',
  'HỢP ĐỒNG DỊCH VỤ TÌM NGUỒN VÀ MUA BÁN HÀNG HÓA (SONG NGỮ VI–EN)',
  'SOURCING FACILITATION AND GOODS SALE CONTRACT (BILINGUAL VI–EN)',
  'Số / Contract No.: {{contractNo}} — Ngày / Date: {{signedDate}}',
  '',
  'BÊN A (BÊN MUA / BUYER): {{buyerName}}',
  'Mã số thuế/CCCD / Tax ID or ID No.: {{buyerTaxId}}',
  'Địa chỉ / Address: {{buyerAddress}}',
  'Người đại diện / Representative: {{buyerRepresentative}}',
  '',
  'BÊN B (BÊN CUNG CẤP / SUPPLIER): {{supplierName}} ({{supplierCountry}})',
  'Địa chỉ / Address: {{supplierAddress}}',
  'Liên hệ / Contact: {{supplierContact}}',
  '',
  'BÊN C (ĐƠN VỊ ĐIỀU PHỐI / COORDINATOR - CVC): CÔNG TY TNHH CVC (CVC CO., LTD.)',
  '',
  'Điều 1 / Article 1. Đối tượng hợp đồng & Quy trình 8 giai đoạn / Subject Matter & 8-Stage Process',
  '1.1 (VI) Bên A đặt mua và Bên B sản xuất, cung cấp sản phẩm "{{productName}}" theo quy cách kỹ thuật đã khóa: {{productSpec}}. Số lượng: {{quantity}} đơn vị. Đơn giá: {{unitPrice}} {{currency}}/đơn vị. Tổng giá trị hợp đồng: {{totalAmount}} {{currency}}.',
  '1.1 (EN) Party A orders and Party B manufactures and supplies the product "{{productName}}" per the locked technical specifications: {{productSpec}}. Quantity: {{quantity}} units. Unit price: {{unitPrice}} {{currency}}/unit. Total contract value: {{totalAmount}} {{currency}}.',
  '1.2 (VI) Giao dịch vận hành qua 8 giai đoạn chuẩn trên nền tảng CVC: (1) Chốt điều khoản Deal Room, (2) Lấy mẫu & duyệt mẫu, (3) Ký hợp đồng, (4) Đặt cọc, (5) Sản xuất & kiểm định QC, (6) Thanh toán phần còn lại, (7) Vận chuyển quốc tế & nội địa, (8) Nhận hàng, đối soát & hoàn tất.',
  '1.2 (EN) The transaction follows CVC’s standardized 8-stage workflow: (1) Deal Room terms lock, (2) Sampling & sample approval, (3) Contract signing, (4) Deposit payment, (5) Production & QC inspection, (6) Balance payment, (7) Cross-border & domestic shipping, (8) Receipt confirmation, settlement & completion.',
  '',
  'Điều 2 / Article 2. Mẫu đối chứng & Kiểm định chất lượng (QC) / Reference Sample & Quality Control (QC)',
  '2.1 (VI) Hàng sản xuất hàng loạt phải khớp với mẫu thử đã được Bên A phê duyệt trên hệ thống và đạt biên bản kiểm định chất lượng (QC) trước khi xuất xưởng.',
  '2.1 (EN) Mass-production goods must conform to the reference sample approved by Party A on the platform and pass pre-shipment Quality Control (QC) inspection prior to dispatch.',
  '',
  'Điều 3 / Article 3. Đặt cọc, Thanh toán phần còn lại & Giao hàng / Deposit, Balance Payment & Delivery',
  '3.1 (VI) Điều kiện giao hàng: {{deliveryTerms}}. Điều khoản thanh toán: {{paymentTerms}}. Mọi khoản thanh toán chỉ được thực hiện qua tài khoản nhận tiền đã xác minh trên hệ thống CVC kèm mã tham chiếu và chứng từ chuyển khoản hợp lệ.',
  '3.1 (EN) Delivery terms: {{deliveryTerms}}. Payment terms: {{paymentTerms}}. All payments shall be remitted exclusively to verified receiving bank accounts designated on the CVC platform with the assigned reference code and valid transfer proof.',
  '',
  'Điều 4 / Article 4. Khiếu nại thiếu hụt, lỗi chất lượng & Xử lý / Claims & Remedies',
  '4.1 (VI) Khi phát hiện thiếu hụt số lượng hoặc sai khác chất lượng so với mẫu chuẩn, Bên A gửi khiếu nại kèm hình ảnh/video thực tế trong thời hạn quy định kể từ ngày nhận hàng. Các phương án giải quyết gồm: gửi bù hàng (top-up), khấu trừ/hoàn tiền một phần hoặc trả hàng hoàn tiền theo biên bản của CVC.',
  '4.1 (EN) In case of quantity shortage or quality non-conformity against the approved sample, Party A shall submit a claim with photo/video evidence within the stipulated claim window after delivery. Remedies include replacement/top-up shipment, partial refund, or return-and-refund as recorded by CVC.',
  '',
  'Điều 5 / Article 5. Cảnh báo rủi ro & Bất khả kháng / Risk Disclosure & Force Majeure',
  '5.1 (VI) {{riskWarning}}',
  '5.1 (EN) CVC acts as an independent trade facilitator, inspection coordinator, and escrow/reconciliation administrator; CVC is not the manufacturer and makes no guarantee of downstream resale profit. Neither party shall be liable for delays caused by verified Force Majeure events timely notified in writing.',
  '',
  'Điều 6 / Article 6. Luật áp dụng & Giải quyết tranh chấp / Governing Law & Dispute Resolution',
  '6.1 (VI) Hợp đồng được lập song ngữ Việt – Anh có giá trị pháp lý ngang nhau; trường hợp có cách hiểu khác nhau, bản tiếng Việt được ưu tiên đối chiếu cùng các điều khoản đã khóa (Locked Terms) trên hệ thống CVC. Mọi tranh chấp ưu tiên thương lượng thiện chí; nếu không thành trong 30 ngày, tranh chấp được giải quyết tại Tòa án hoặc Trọng tài thương mại có thẩm quyền tại Việt Nam.',
  '6.1 (EN) This Contract is executed in Vietnamese and English, both versions being equally authentic; in the event of divergence, the Vietnamese text read together with the Locked Terms on the CVC platform shall prevail. Disputes shall first be settled amicably; failing settlement within 30 days, they shall be referred to the competent Court or Commercial Arbitration in Vietnam.',
  '',
  'ĐẠI DIỆN CÁC BÊN / FOR AND ON BEHALF OF THE PARTIES',
].join('\n');

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function isProductionSeedMode(
  env: NodeJS.ProcessEnv = process.env,
  argv: string[] = process.argv,
): boolean {
  return env.NODE_ENV === 'production' || env.SEED_MODE === 'production' || argv.includes('--prod');
}

export async function ensureProductionAdmin(
  db: PrismaClient,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{
  id: string;
  email: string;
  created: boolean;
  setupTokenIssued: boolean;
  setupToken: string | null;
} | null> {
  const email = env.INITIAL_ADMIN_EMAIL?.trim().toLowerCase();
  if (!email) {
    return null;
  }
  if (email.endsWith('@cvc.dev')) {
    throw new Error(
      'INITIAL_ADMIN_EMAIL must not use a @cvc.dev development address in production.',
    );
  }
  const explicitPassword = env.INITIAL_ADMIN_PASSWORD?.trim();
  if (explicitPassword === 'Dev@123456') {
    throw new Error('Hardcoded development password is forbidden in production.');
  }
  if (explicitPassword && explicitPassword.length < 12) {
    throw new Error('INITIAL_ADMIN_PASSWORD must be at least 12 characters when provided.');
  }

  const existing = await db.user.findUnique({ where: { email } });
  if (existing) {
    for (const role of ['admin', 'admin_super']) {
      await db.userRole.upsert({
        where: { userId_role: { userId: existing.id, role } },
        update: {},
        create: { userId: existing.id, role },
      });
    }
    return {
      id: existing.id,
      email: existing.email,
      created: false,
      setupTokenIssued: false,
      setupToken: null,
    };
  }

  let rawSetupToken: string | null = null;
  const secretToHash =
    explicitPassword && explicitPassword.length >= 12
      ? explicitPassword
      : randomBytes(32).toString('hex');
  if (!explicitPassword) {
    rawSetupToken = randomBytes(32).toString('hex');
  }
  const passwordHash = await hash(secretToHash, ARGON2_OPTIONS);
  const now = new Date();

  const user = await db.user.create({
    data: {
      email,
      passwordHash,
      status: 'ACTIVE',
      emailVerifiedAt: now,
      termsVersion: '2026.12.1',
      termsAcceptedAt: now,
    },
  });

  for (const role of ['admin', 'admin_super']) {
    await db.userRole.upsert({
      where: { userId_role: { userId: user.id, role } },
      update: {},
      create: { userId: user.id, role },
    });
  }

  await db.profile.upsert({
    where: { userId: user.id },
    update: {},
    create: {
      userId: user.id,
      displayName: env.INITIAL_ADMIN_NAME?.trim() || 'Quản trị viên CVC',
      orgType: 'COMPANY',
    },
  });

  await db.wallet.upsert({
    where: { userId: user.id },
    update: {},
    create: { userId: user.id, currency: 'VND', balance: 0, heldBalance: 0 },
  });

  if (rawSetupToken) {
    await db.verificationToken.create({
      data: {
        userId: user.id,
        type: 'PASSWORD_RESET',
        tokenHash: sha256Hex(rawSetupToken),
        expiresAt: new Date(Date.now() + 24 * 3600_000),
      },
    });
  }

  return {
    id: user.id,
    email: user.email,
    created: true,
    setupTokenIssued: Boolean(rawSetupToken),
    setupToken: rawSetupToken,
  };
}

export async function ensureSettings(db: PrismaClient): Promise<void> {
  for (const [key, def] of Object.entries(SETTING_DEFINITIONS)) {
    await db.systemSetting.upsert({
      where: { key },
      update: {},
      create: { key, value: def.defaultValue as Prisma.InputJsonValue },
    });
  }
  for (const setting of LEGACY_SYSTEM_SETTINGS) {
    await db.systemSetting.upsert({
      where: { key: setting.key },
      update: {},
      create: { key: setting.key, value: setting.value as Prisma.InputJsonValue },
    });
  }
  const existing = await db.exchangeRate.findFirst({
    where: { baseCode: 'CNY', quoteCode: 'VND' },
    orderBy: { effectiveAt: 'desc' },
  });
  if (!existing) {
    await db.exchangeRate.create({
      data: {
        baseCode: 'CNY',
        quoteCode: 'VND',
        rate: 3600,
        effectiveAt: new Date(),
        source: 'MANUAL',
      },
    });
  }
}

export async function ensureContractTemplates(db: PrismaClient): Promise<void> {
  const now = new Date();
  const v2Templates: Array<{
    type: 'SOURCING' | 'PARTICIPATION' | 'RETAIL';
    title: string;
    locale: string;
    content: string;
    bilingualContent?: string;
    signatureLayout: Prisma.InputJsonValue;
  }> = [
    {
      type: 'SOURCING',
      title: 'Hợp đồng dịch vụ tìm nguồn và mua bán hàng hóa',
      locale: 'vi-en',
      content:
        'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM\nĐộc lập - Tự do - Hạnh phúc\n\nHỢP ĐỒNG DỊCH VỤ TÌM NGUỒN VÀ MUA BÁN HÀNG HÓA\nSố: {{contractNo}} - Ngày {{signedDate}}\n\nBÊN A (BÊN MUA): {{buyerName}}\nMã số thuế/CCCD: {{buyerTaxId}}\nĐịa chỉ: {{buyerAddress}}\nNgười đại diện: {{buyerRepresentative}}\n\nBÊN B (BÊN CUNG CẤP): {{supplierName}}\nĐịa chỉ: {{supplierAddress}}\nLiên hệ: {{supplierContact}}\n\nBÊN C (CVC): CÔNG TY TNHH CVC - đơn vị hỗ trợ tìm nguồn, khảo sát và giám sát giao dịch.\n\nĐiều 1. Đối tượng hợp đồng\nBên A đặt mua và Bên B cung cấp sản phẩm "{{productName}}" với quy cách: {{productSpec}}. Số lượng: {{quantity}} đơn vị. Đơn giá: {{unitPrice}} {{currency}}/đơn vị. Tổng giá trị: {{totalAmount}} {{currency}}.\n\nĐiều 2. Điều kiện giao hàng và thanh toán\nThời hạn giao hàng: {{deliveryTerms}}.\nPhương thức thanh toán: {{paymentTerms}}.\nMọi khoản thanh toán được thực hiện theo đúng thông tin tài khoản do CVC hoặc các bên xác nhận bằng văn bản. Bên A chỉ coi là đã thanh toán khi có xác nhận đối chiếu của CVC.\n\nĐiều 3. Quyền và nghĩa vụ của các bên\n1. Bên A cung cấp thông tin pháp lý, yêu cầu kỹ thuật và thanh toán đúng hạn.\n2. Bên B bảo đảm chất lượng, số lượng, nguồn gốc hàng hóa và cung cấp chứng từ theo thỏa thuận.\n3. CVC thực hiện khảo sát, kết nối, theo dõi tiến độ và hỗ trợ đối chiếu; CVC không phải nhà sản xuất và không chịu trách nhiệm về khuyết tật vốn có của hàng hóa ngoài phạm vi đã cam kết.\n\nĐiều 4. Kiểm tra chất lượng và khiếu nại\nHàng hóa được kiểm tra theo mẫu đã duyệt và tiêu chuẩn công bố. Khiếu nại về số lượng/chất lượng phải gửi bằng văn bản trong thời hạn ghi trong biên bản giao nhận kèm hình ảnh, video và chứng từ liên quan.\n\nĐiều 5. Rủi ro và bất khả kháng\n{{riskWarning}}\nCác bên không chịu trách nhiệm khi vi phạm do sự kiện bất khả kháng đã được thông báo kịp thời và có xác nhận của cơ quan có thẩm quyền (nếu cần).\n\nĐiều 6. Giải quyết tranh chấp và hiệu lực\nHợp đồng có hiệu lực từ ngày ký. Tranh chấp được giải quyết bằng thương lượng; nếu không thành, một bên có quyền khởi kiện tại Tòa án có thẩm quyền tại Việt Nam. Hợp đồng được lập thành bản điện tử có giá trị như bản giấy khi các bên ký theo quy trình đã thống nhất.\n\nĐẠI DIỆN CÁC BÊN',
      bilingualContent: BILINGUAL_SOURCING_V2_CONTENT,
      signatureLayout: [
        {
          role: 'buyer',
          page: 1,
          x: 55,
          y: 90,
          width: 220,
          height: 110,
          label: 'BÊN A - BÊN MUA / BUYER',
        },
        {
          role: 'supplier',
          page: 1,
          x: 320,
          y: 90,
          width: 220,
          height: 110,
          label: 'BÊN B - BÊN CUNG CẤP / SUPPLIER',
        },
        {
          role: 'cvc',
          page: 1,
          x: 187,
          y: 330,
          width: 220,
          height: 110,
          label: 'BÊN C - CVC',
        },
      ],
    },
    {
      type: 'PARTICIPATION',
      title: 'Thỏa thuận tham gia lô mua hộ',
      locale: 'vi',
      content:
        'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM\nĐộc lập - Tự do - Hạnh phúc\n\nTHỎA THUẬN THAM GIA LÔ MUA HỘ\nSố: {{contractNo}} - Ngày {{signedDate}}\n\nBÊN A (CVC): CÔNG TY TNHH CVC\nBÊN B (BÊN THAM GIA): {{participantName}} - Mã người dùng {{participantId}}\nMã số thuế/CCCD: {{participantTaxId}}\n\nĐiều 1. Nội dung tham gia\nBên B tham gia lô "{{campaignName}}" (mã lô {{campaignId}}) với {{units}} đơn vị, đơn giá {{unitPrice}} {{currency}}/đơn vị. Tổng giá trị thanh toán: {{totalAmount}} {{currency}}.\n\nĐiều 2. Thanh toán\nBên B thanh toán bằng chuyển khoản vào tài khoản do Bên A thông báo và nộp ảnh minh chứng trong {{paymentDueDays}} ngày kể từ ngày ký. Khoản thanh toán chỉ được ghi nhận sau khi Bên A đối chiếu và duyệt. Quá hạn thanh toán, lượt tham gia có thể bị hủy và phần hạn mức được trả lại cho lô.\n\nĐiều 3. Điều kiện hoàn hàng 45 ngày và mức hưởng 3%\nSau khi nhận hàng, Bên B được quyền đề nghị hoàn hàng trong thời hạn {{returnAfterDays}} ngày theo quy định của chương trình. Hàng đủ điều kiện hoàn là hàng Bên B đang giữ hoặc hàng gửi bán còn trên kệ; hàng đã bán không được hoàn. Mức hỗ trợ hoàn hàng là {{returnBonusPercent}}% trên giá trị hàng được hoàn, chi trả theo quy trình đối soát của Bên A. Phí vận chuyển chiều hoàn (nếu có) được khấu trừ vào khoản hoàn của Bên B.\n\nĐiều 4. Cảnh báo rủi ro\n{{riskWarning}}\nBên B xác nhận đã đọc, hiểu và tự chịu trách nhiệm về quyết định tham gia. Bên A không cam kết lợi nhuận cố định và không bảo đảm hàng hóa luôn bán được với giá kỳ vọng.\n\nĐiều 5. Quyền và nghĩa vụ\n1. Bên A công bố thông tin lô, thực hiện mua hàng, quản lý hàng hóa và đối soát theo thỏa thuận.\n2. Bên B thanh toán đúng hạn, nhận hàng hoặc gửi bán đúng quy trình, cung cấp thông tin chính xác và phối hợp giải quyết tranh chấp.\n3. Các bên bảo mật thông tin giao dịch và dữ liệu cá nhân theo quy định pháp luật.\n\nĐiều 6. Giải quyết tranh chấp và hiệu lực\nHợp đồng có hiệu lực từ ngày ký. Tranh chấp được ưu tiên thương lượng; nếu không thành, một bên có quyền khởi kiện tại Tòa án có thẩm quyền tại Việt Nam. Hợp đồng điện tử này có giá trị như bản giấy khi được các bên ký theo quy trình đã thống nhất.\n\nĐẠI DIỆN CÁC BÊN',
      signatureLayout: [
        {
          role: 'buyer',
          page: 1,
          x: 55,
          y: 90,
          width: 220,
          height: 110,
          label: 'BÊN B - BÊN THAM GIA',
        },
        {
          role: 'cvc',
          page: 1,
          x: 320,
          y: 90,
          width: 220,
          height: 110,
          label: 'BÊN A - CVC',
        },
      ],
    },
    {
      type: 'RETAIL',
      title: 'Thỏa thuận hợp tác nhận bán hàng',
      locale: 'vi',
      content:
        'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM\nĐộc lập - Tự do - Hạnh phúc\n\nTHỎA THUẬN HỢP TÁC NHẬN BÁN HÀNG\nSố: {{contractNo}} - Ngày {{signedDate}}\n\nBÊN A (CVC): CÔNG TY TNHH CVC\nBÊN B (ĐIỂM BÁN): {{retailerName}} - Mã người dùng {{retailerId}}\nMã số thuế/CCCD: {{retailerTaxId}}\nĐiểm bán: {{storeName}}\n\nĐiều 1. Hàng hóa nhận bán\nBên B nhận bán {{quantity}} đơn vị "{{productName}}" (mã hàng {{productSku}}) tại điểm bán nêu trên. Giá bán niêm yết: {{salePrice}} {{currency}}/đơn vị.\n\nĐiều 2. Khoản được hưởng\nBên B được hưởng {{unitRetailerShare}} {{currency}}/đơn vị, tổng cộng {{totalRetailerShare}} {{currency}} cho số lượng nhận bán. Khoản được hưởng chỉ được ghi nhận trên hàng đã bán thực tế và đã được đối soát.\n\nĐiều 3. Nhận hàng và quản lý hàng hóa\nBên B nhận hàng theo biên bản giao nhận, chịu trách nhiệm bảo quản, trưng bày và bán đúng giá niêm yết. Hàng hư hỏng, mất mát do lỗi của Bên B được xử lý theo biên bản và quy định của chương trình.\n\nĐiều 4. Đối soát và thanh toán\nHai bên đối soát doanh số định kỳ {{reconciliationDays}} ngày/lần hoặc theo kỳ do Bên A thông báo. Bên B đối chiếu số bán, hàng tồn, hàng trả lại và khoản được hưởng; ký xác nhận kỳ đối soát trước khi Bên A chi trả. Chênh lệch phải được thông báo ngay trong kỳ đối soát.\n\nĐiều 5. Đặt cọc\n{{depositClause}}\n\nĐiều 6. Cảnh báo rủi ro\n{{riskWarning}}\nBên B xác nhận đã đọc, hiểu và tự chịu trách nhiệm về hoạt động bán hàng tại điểm bán của mình.\n\nĐiều 7. Giải quyết tranh chấp và hiệu lực\nHợp đồng có hiệu lực từ ngày ký. Tranh chấp được ưu tiên thương lượng; nếu không thành, một bên có quyền khởi kiện tại Tòa án có thẩm quyền tại Việt Nam. Hợp đồng điện tử này có giá trị như bản giấy khi được các bên ký theo quy trình đã thống nhất.\n\nĐẠI DIỆN CÁC BÊN',
      signatureLayout: [
        {
          role: 'retailer',
          page: 1,
          x: 55,
          y: 90,
          width: 220,
          height: 110,
          label: 'BÊN B - ĐIỂM BÁN',
        },
        {
          role: 'cvc',
          page: 1,
          x: 320,
          y: 90,
          width: 220,
          height: 110,
          label: 'BÊN A - CVC',
        },
      ],
    },
  ];

  for (const tpl of v2Templates) {
    await db.contractTemplate.updateMany({
      where: { type: tpl.type, version: { not: 2 }, isActive: true },
      data: { isActive: false },
    });
    await db.contractTemplate.upsert({
      where: { type_version: { type: tpl.type, version: 2 } },
      update: {
        locale: tpl.locale,
        ...(tpl.bilingualContent ? { bilingualContent: tpl.bilingualContent } : {}),
        legalApprovedBy: 'Phòng Pháp chế CVC',
        legalApprovedAt: now,
        legalApprovalNote: 'Đã rà soát pháp lý mẫu chuẩn v2 (C5).',
        isActive: true,
      },
      create: {
        type: tpl.type,
        version: 2,
        title: tpl.title,
        locale: tpl.locale,
        content: tpl.content,
        bilingualContent: tpl.bilingualContent ?? null,
        signatureLayout: tpl.signatureLayout,
        legalApprovedBy: 'Phòng Pháp chế CVC',
        legalApprovedAt: now,
        legalApprovalNote: 'Đã rà soát pháp lý mẫu chuẩn v2 (C5).',
        isActive: true,
      },
    });
  }
}

export async function runProductionSeed(db: PrismaClient, env: NodeJS.ProcessEnv = process.env) {
  const adminResult = await ensureProductionAdmin(db, env);
  await ensureSettings(db);
  await ensureContractTemplates(db);
  return { adminResult };
}

// ---- C8 Initial Account Provisioning ----

export const VALID_ADMIN_GROUPS = [
  'admin_super',
  'admin_ops',
  'admin_finance',
  'admin_support',
] as const;

export const provisionAccountSpecSchema = z
  .object({
    email: z
      .string()
      .trim()
      .email()
      .max(191)
      .transform((v) => v.toLowerCase()),
    displayName: z.string().trim().min(2).max(191),
    role: z.enum(['admin', 'sales', 'inspector', 'supplier']),
    adminGroups: z.array(z.enum(VALID_ADMIN_GROUPS)).optional(),
    supplier: z
      .object({
        code: z.string().trim().min(2).max(64).optional(),
        name: z.string().trim().min(2).max(191),
        country: z
          .string()
          .trim()
          .length(2)
          .default('CN')
          .transform((v) => v.toUpperCase()),
        province: z.string().trim().max(100).optional(),
        contactPhone: z.string().trim().max(32).optional(),
      })
      .optional(),
  })
  .superRefine((val, ctx) => {
    if (val.email.endsWith('@cvc.dev')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['email'],
        message: 'Không dùng email mẫu @cvc.dev khi cấp tài khoản vận hành thật (C8).',
      });
    }
    if (val.role === 'admin' && (!val.adminGroups || val.adminGroups.length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['adminGroups'],
        message: 'Tài khoản admin bắt buộc khai báo ít nhất 1 nhóm quyền (adminGroups).',
      });
    }
    if (val.role === 'supplier' && !val.supplier) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['supplier'],
        message: 'Tài khoản pilot supplier bắt buộc khai báo thông tin nhà cung cấp (supplier).',
      });
    }
  });

export type ProvisionAccountSpec = z.infer<typeof provisionAccountSpecSchema>;

export interface ProvisionedAccountResult {
  userId: string;
  email: string;
  displayName: string;
  roles: string[];
  created: boolean;
  totpRequired: boolean;
  supplierId?: string;
  setupTokenIssued: boolean;
  setupUrl: string | null;
  expiresAt: string | null;
}

async function appendHashChainedAudit(db: PrismaClient, entry: AuditEntry): Promise<void> {
  const last = await db.auditLog.findFirst({
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { hash: true },
  });
  const prevHash = last?.hash ?? 'GENESIS';
  const rowHash = AuditService.rowHash(prevHash, entry);
  await db.auditLog.create({
    data: {
      actorId: entry.actorId ?? 'cli:provision-initial-accounts',
      actorRole: entry.actorRole ?? 'system',
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      before: entry.before === undefined ? undefined : (entry.before as object),
      after: entry.after === undefined ? undefined : (entry.after as object),
      prevHash,
      hash: rowHash,
    },
  });
}

export async function provisionInitialAccounts(
  db: PrismaClient,
  rawAccounts: unknown[],
  options: { appUrl?: string; reissueToken?: boolean; actorId?: string } = {},
): Promise<ProvisionedAccountResult[]> {
  const parsed = z.array(provisionAccountSpecSchema).min(1).parse(rawAccounts);
  const appUrl = (options.appUrl ?? process.env.APP_URL ?? 'https://cvc.vn').replace(/\/+$/, '');
  const results: ProvisionedAccountResult[] = [];

  for (const spec of parsed) {
    const existing = await db.user.findUnique({
      where: { email: spec.email },
      include: { userRoles: { select: { role: true } } },
    });

    const now = new Date();
    const rolesToAssign =
      spec.role === 'admin' ? [...new Set(['admin', ...(spec.adminGroups ?? [])])] : [spec.role];

    let userId: string;
    let created = false;

    if (!existing) {
      const randomLockedSecret = randomBytes(32).toString('hex');
      const passwordHash = await hash(randomLockedSecret, ARGON2_OPTIONS);
      const user = await db.user.create({
        data: {
          email: spec.email,
          passwordHash,
          status: 'ACTIVE',
          emailVerifiedAt: now,
          termsVersion: '2026.12.1',
          termsAcceptedAt: now,
        },
      });
      userId = user.id;
      created = true;
    } else {
      userId = existing.id;
    }

    for (const role of rolesToAssign) {
      await db.userRole.upsert({
        where: { userId_role: { userId, role } },
        update: {},
        create: { userId, role },
      });
    }

    await db.profile.upsert({
      where: { userId },
      update: { displayName: spec.displayName },
      create: {
        userId,
        displayName: spec.displayName,
        orgType: 'COMPANY',
        representativeName: spec.displayName,
      },
    });

    await db.wallet.upsert({
      where: { userId },
      update: {},
      create: { userId, currency: 'VND', balance: 0, heldBalance: 0 },
    });

    let supplierId: string | undefined;
    let warehouse: Awaited<ReturnType<typeof ensureSupplierWarehouse>> = null;
    if (spec.role === 'supplier' && spec.supplier) {
      const code = spec.supplier.code?.trim().toUpperCase();
      const current = await db.supplierAccount.findUnique({ where: { userId } });
      const matches = await db.supplier.findMany({
        where: {
          deletedAt: null,
          country: spec.supplier.country,
          ...(code
            ? { OR: [{ businessRegNo: code }, { taxId: code }] }
            : current
              ? { id: current.supplierId }
              : { name: spec.supplier.name }),
        },
        take: 2,
      });
      const foundSupplier = matches[0];
      if (
        matches.length > 1 ||
        (current && current.supplierId !== foundSupplier?.id) ||
        (!code && !current && foundSupplier)
      ) {
        throw new Error('Cần đối chiếu pháp nhân trước khi cấp tài khoản NCC.');
      }
      const savedSupplier = foundSupplier
        ? await db.supplier.update({
            where: { id: foundSupplier.id },
            data: {
              name: spec.supplier.name,
              country: spec.supplier.country,
              ...(spec.supplier.province ? { province: spec.supplier.province } : {}),
              ...(spec.supplier.contactPhone ? { contactPhone: spec.supplier.contactPhone } : {}),
              ...(code && !foundSupplier.businessRegNo ? { businessRegNo: code } : {}),
            },
          })
        : await db.supplier.create({
            data: {
              name: spec.supplier.name,
              country: spec.supplier.country,
              province: spec.supplier.province ?? null,
              contactName: spec.displayName,
              contactPhone: spec.supplier.contactPhone ?? null,
              businessRegNo: code ?? null,
              status: 'ACTIVE',
            },
          });
      supplierId = savedSupplier.id;

      warehouse = await db.$transaction(async (tx) => {
        await lockSupplier(tx, savedSupplier.id);
        await tx.supplierAccount.upsert({
          where: { userId },
          update: { supplierId: savedSupplier.id, status: 'ACTIVE' },
          create: {
            userId,
            supplierId: savedSupplier.id,
            isPrimary: true,
            status: 'ACTIVE',
          },
        });
        return ensureSupplierWarehouse(tx, savedSupplier.id);
      });
    }

    const shouldIssueToken =
      created || Boolean(options.reissueToken) || existing?.lastLoginAt === null;
    let setupUrl: string | null = null;
    let expiresAt: string | null = null;

    if (shouldIssueToken) {
      await db.verificationToken.updateMany({
        where: { userId, type: 'PASSWORD_RESET', usedAt: null },
        data: { usedAt: now },
      });
      const rawToken = randomBytes(32).toString('hex');
      const exp = new Date(now.getTime() + SETUP_TOKEN_TTL_HOURS * 3600_000);
      await db.verificationToken.create({
        data: {
          userId,
          type: 'PASSWORD_RESET',
          tokenHash: sha256Hex(rawToken),
          expiresAt: exp,
        },
      });
      setupUrl = `${appUrl}/reset-password?token=${rawToken}`;
      expiresAt = exp.toISOString();
    }

    const totpRequired = ['admin', 'sales', 'inspector'].includes(spec.role);

    await appendHashChainedAudit(db, {
      actorId: options.actorId ?? 'cli:provision-initial-accounts',
      actorRole: 'system',
      action: 'account.provisioned',
      entityType: 'user',
      entityId: userId,
      before: existing
        ? { email: existing.email, roles: existing.userRoles.map((r) => r.role) }
        : null,
      after: {
        email: spec.email,
        roles: rolesToAssign,
        created,
        supplierId: supplierId ?? null,
        warehouse,
        setupTokenIssued: shouldIssueToken,
        totpRequired,
      },
    });

    results.push({
      userId,
      email: spec.email,
      displayName: spec.displayName,
      roles: rolesToAssign,
      created,
      totpRequired,
      ...(supplierId ? { supplierId } : {}),
      setupTokenIssued: shouldIssueToken,
      setupUrl,
      expiresAt,
    });
  }

  return results;
}
