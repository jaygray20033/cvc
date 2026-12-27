// H5.1 — Shared vocabulary, sub-roles, 9 CN industry teams, 5-item intake
// checklist, 48h SLA rules, and data-separation contracts for VN <-> CN
// sourcing coordination & the reusable supplier/quote warehouse.

// Fine-grained internal sourcing roles stored on SourcingStaffProfile and in
// `user_roles` (parallel to ADMIN_GROUPS, preserving the 7 platform Roles).
export const SOURCING_STAFF_ROLES = [
  'VN_INTAKE',
  'VN_INTAKE_LEAD',
  'CN_SOURCING',
  'CN_SOURCING_LEAD',
] as const;

export type SourcingStaffRoleCode = (typeof SOURCING_STAFF_ROLES)[number];

// Lowercase group slugs stored in `user_roles.role` for fast RolesGuard checks.
export const SOURCING_GROUPS = [
  'vn_intake',
  'vn_intake_lead',
  'cn_sourcing',
  'cn_sourcing_lead',
] as const;

export type SourcingGroup = (typeof SOURCING_GROUPS)[number];

export const VN_SOURCING_GROUPS: readonly SourcingGroup[] = ['vn_intake', 'vn_intake_lead'];
export const CN_SOURCING_GROUPS: readonly SourcingGroup[] = ['cn_sourcing', 'cn_sourcing_lead'];

export function toSourcingGroup(role: SourcingStaffRoleCode): SourcingGroup {
  return role.toLowerCase() as SourcingGroup;
}

export function isSourcingStaffRole(value: unknown): value is SourcingStaffRoleCode {
  return typeof value === 'string' && (SOURCING_STAFF_ROLES as readonly string[]).includes(value);
}

// 9 specialized Chinese sourcing teams mapped across the 40 standard categories.
export const CN_TEAM_CODES = [
  'CN01',
  'CN02',
  'CN03',
  'CN04',
  'CN05',
  'CN06',
  'CN07',
  'CN08',
  'CN09',
] as const;

export type CnTeamCode = `CN${number}`;

export interface CnSourcingTeamDefinition {
  code: CnTeamCode;
  nameVi: string;
  nameZh: string;
  nameEn: string;
  isActive?: boolean;
}

export const CN_SOURCING_TEAMS: readonly CnSourcingTeamDefinition[] = [
  {
    code: 'CN01',
    nameVi: 'Chiếu sáng, Linh kiện đèn & Thiết bị điện',
    nameZh: '照明与电气组',
    nameEn: 'Lighting & Electrical',
  },
  {
    code: 'CN02',
    nameVi: 'Pin/Năng lượng, Điện tử, Điện thoại/Máy tính, Âm thanh & Nhà thông minh',
    nameZh: '新能源与电子科技组',
    nameEn: 'New Energy & Electronics',
  },
  {
    code: 'CN03',
    nameVi: 'Điện gia dụng, Đồ dùng nhà bếp & Nội thất trang trí',
    nameZh: '家电家居与厨具组',
    nameEn: 'Home Appliances, Kitchenware & Furniture',
  },
  {
    code: 'CN04',
    nameVi: 'Vật liệu xây dựng, Cửa kính, Thiết bị vệ sinh, Bơm van, Điện lạnh & Kim khí',
    nameZh: '建材五金与暖通卫浴组',
    nameEn: 'Building Materials, Hardware & HVAC',
  },
  {
    code: 'CN05',
    nameVi: 'Máy móc công nghiệp, Tự động hóa & Thiết bị kho vận nâng hạ',
    nameZh: '工业机械与仓储物流设备组',
    nameEn: 'Industrial Machinery & Intralogistics',
  },
  {
    code: 'CN06',
    nameVi: 'Nguyên vật liệu sản xuất, Bao bì in ấn, Bảo hộ lao động/PCCC & Vệ sinh CN',
    nameZh: '原材料、包装与劳保环卫组',
    nameEn: 'Raw Materials, Packaging & PPE',
  },
  {
    code: 'CN07',
    nameVi: 'Ô tô/Xe máy/Xe điện, Nông nghiệp & Thực phẩm/Thiết bị Nhà hàng Khách sạn',
    nameZh: '汽摩农资与餐饮设备组',
    nameEn: 'Automotive, Agriculture & HORECA',
  },
  {
    code: 'CN08',
    nameVi: 'Dệt may phụ liệu, Thời trang giày túi & Mẹ và bé',
    nameZh: '纺织服装箱包与母婴组',
    nameEn: 'Textiles, Apparel, Bags & Baby Care',
  },
  {
    code: 'CN09',
    nameVi: 'Mỹ phẩm, Y tế, Đồ chơi, Văn phòng phẩm, Thể thao, Thú cưng, Quà tặng & Tổng hợp',
    nameZh: '美妆医疗文体礼品与综合组',
    nameEn: 'Beauty, Medical, Toys, Sports, Gifts & General',
  },
] as const;

export function isCnTeamCode(value: unknown): value is CnTeamCode {
  return typeof value === 'string' && /^CN(?:0[1-9]|[1-9][0-9]{1,5})$/.test(value);
}

// 6 sourcing channels tracked by the CN team (PDF CN workflow).
export const CN_SOURCING_CHANNELS = [
  'INTERNAL_DB',
  '1688',
  'ALIBABA',
  'OTHER_B2B',
  'INDUSTRIAL_CLUSTER',
  'FAIR_WECHAT',
] as const;

export type CnSourcingChannel = (typeof CN_SOURCING_CHANNELS)[number];

// A direct follow-up is an outcome on a quote, never a seventh discovery channel.
export const CN_QUOTE_SOURCES = [...CN_SOURCING_CHANNELS, 'DIRECT_RECONTACT'] as const;
export type CnQuoteSource = (typeof CN_QUOTE_SOURCES)[number];

export function normalizeCnSourcingChannels(value: unknown): CnSourcingChannel[] {
  if (!Array.isArray(value)) return [];
  const valid = new Set<string>(CN_SOURCING_CHANNELS);
  return [
    ...new Set(
      value.filter(
        (item): item is CnSourcingChannel => typeof item === 'string' && valid.has(item),
      ),
    ),
  ];
}

// Mandatory 5-item VN intake checklist before a sheet can move to READY_FOR_CN / SENT_TO_CN.
export interface IntakeChecklistState {
  hasClearProductAndCategory: boolean;
  hasSufficientSpecsOrSample: boolean;
  hasConfirmedPurchaseDemand: boolean;
  hasReviewedFiles: boolean;
  hasProtectedCustomerData: boolean;
}

export const EMPTY_INTAKE_CHECKLIST: IntakeChecklistState = {
  hasClearProductAndCategory: false,
  hasSufficientSpecsOrSample: false,
  hasConfirmedPurchaseDemand: false,
  hasReviewedFiles: false,
  hasProtectedCustomerData: false,
};

export function normalizeIntakeChecklist(value: unknown): IntakeChecklistState {
  if (!value || typeof value !== 'object') return { ...EMPTY_INTAKE_CHECKLIST };
  const raw = value as Record<string, unknown>;
  return {
    hasClearProductAndCategory: raw.hasClearProductAndCategory === true,
    hasSufficientSpecsOrSample: raw.hasSufficientSpecsOrSample === true,
    hasConfirmedPurchaseDemand: raw.hasConfirmedPurchaseDemand === true,
    hasReviewedFiles: raw.hasReviewedFiles === true,
    hasProtectedCustomerData: raw.hasProtectedCustomerData === true,
  };
}

export function isIntakeChecklistComplete(value: unknown): boolean {
  const c = normalizeIntakeChecklist(value);
  return (
    c.hasClearProductAndCategory &&
    c.hasSufficientSpecsOrSample &&
    c.hasConfirmedPurchaseDemand &&
    c.hasReviewedFiles &&
    c.hasProtectedCustomerData
  );
}

// Bilingual normalized specification row on SourcingIntakeSheet.
export interface NormalizedBilingualSpec {
  key: string;
  labelVi: string;
  labelZh?: string;
  valueVi: string;
  valueZh?: string;
  unit?: string;
}

// 48h SLA engine constants & calculation.
export const SOURCING_SLA_HOURS = 48;
export const SOURCING_SLA_WARNING_HOURS = 12;
export const SOURCING_SLA_MS = SOURCING_SLA_HOURS * 60 * 60 * 1000;

export interface SourcingSlaSnapshot {
  slaDueAt: Date;
  isPaused: boolean;
  remainingMs: number;
  isWarning: boolean;
  isBreached: boolean;
}

export function computeInitialSlaDueAt(createdAt: Date = new Date()): Date {
  return new Date(createdAt.getTime() + SOURCING_SLA_MS);
}

export function computeSourcingSlaState(
  input: {
    slaDueAt: Date;
    slaPausedAt?: Date | null;
    completedOrPublishedAt?: Date | null;
  },
  now: Date = new Date(),
): SourcingSlaSnapshot {
  const effectiveNow = input.completedOrPublishedAt ?? input.slaPausedAt ?? now;
  const remainingMs = input.slaDueAt.getTime() - effectiveNow.getTime();
  const isBreached = remainingMs < 0;
  const warningThresholdMs = SOURCING_SLA_WARNING_HOURS * 60 * 60 * 1000;
  return {
    slaDueAt: input.slaDueAt,
    isPaused: Boolean(input.slaPausedAt && !input.completedOrPublishedAt),
    remainingMs,
    isWarning: !isBreached && remainingMs <= warningThresholdMs,
    isBreached,
  };
}

// Warehouse & Option Proposal shared enums.
export const SOURCING_INCOTERMS = ['EXW', 'FOB', 'CIF', 'DDP', 'FCA', 'DAP'] as const;
export type SourcingIncotermsCode = (typeof SOURCING_INCOTERMS)[number];

export const WAREHOUSE_VERIFICATION_STATUSES = ['VERIFIED', 'PENDING', 'FLAGGED'] as const;
export type WarehouseVerificationStatusCode = (typeof WAREHOUSE_VERIFICATION_STATUSES)[number];

export const SPEC_MATCH_STATUSES = [
  'EXACT_MATCH',
  'MINOR_DIFF',
  'ALTERNATIVE',
  'NEEDS_REVIEW',
] as const;
export type SpecMatchStatusCode = (typeof SPEC_MATCH_STATUSES)[number];

export const SOURCING_PROPOSAL_STATUSES = ['DRAFT', 'PUBLISHED', 'SELECTED', 'SUPERSEDED'] as const;
export type SourcingProposalStatusCode = (typeof SOURCING_PROPOSAL_STATUSES)[number];

export const CN_TASK_KINDS = ['FULL_SOURCING', 'REQUOTE_FAST_TRACK'] as const;
export type CnTaskKindCode = (typeof CN_TASK_KINDS)[number];

export const SOURCING_TEAM_SIDES = ['VN', 'CN'] as const;
export type SourcingTeamSideCode = (typeof SOURCING_TEAM_SIDES)[number];

// WarehouseQuoteHistory.unitPriceCny is DECIMAL(18,4). Keep the decimal as text.
export function isCnQuotePrice(value: string): boolean {
  return /^\d{1,14}(?:\.\d{1,4})?$/.test(value) && /[1-9]/.test(value);
}

export interface TieredCnyPrice {
  minQty: number;
  maxQty?: number | null;
  unitPriceCny: string;
}

export interface AnonymizedSupplierSummary {
  province: string | null;
  industrialCluster: string | null;
  establishedYear: number | null;
  factoryScale: string | null;
  certificationsSummary: string | null;
  legalVerified: boolean;
}

// Explicit forbidden-field registries enforced by H5.1 data-separation guards
// and verified in unit/integration tests.
export const FORBIDDEN_CUSTOMER_PII_KEYS_FOR_CN = [
  'buyer',
  'buyerId',
  'contactFullName',
  'contactName',
  'companyName',
  'contactPhone',
  'contactZalo',
  'contactEmail',
  'preferredReplyChannels',
  'customerOriginalPayload',
  'contactLogs',
] as const;

export const FORBIDDEN_SUPPLIER_INTERNAL_KEYS_FOR_BUYER = [
  'legalNameZh',
  'unifiedSocialCreditCode',
  'source1688Url',
  'sourceChannel',
  'discoverySnapshot',
  'offeredProduct',
  'sourceNote',
  'sourcingChannelsUsed',
  'quotedByUserId',
  'quoteAttachmentFileIds',
  'websiteUrl',
  'contactName',
  'contactPhone',
  'contactWechat',
  'businessCardFileId',
  'businessLicenseFileId',
  'companyFiles',
  'internalNotes',
  'warehouseSupplier',
] as const;

export const SUPPLEMENT_GROUPS = ['product', 'specs', 'files', 'notes'] as const;
export type SupplementGroup = (typeof SUPPLEMENT_GROUPS)[number];
export function hasSupplementDetail(body: string) {
  const content = body.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '');
  return [...content].length >= 2 && /\p{L}/u.test(content);
}

export const CN_COMPANY_TYPES = ['MANUFACTURER', 'TRADING', 'DEALER'] as const;
export const CN_COMPANY_GROUPS = ['license', 'card', 'profile', 'factory'] as const;
export type CnCompanyGroup = (typeof CN_COMPANY_GROUPS)[number];
export type CnCompanyFile = { group: CnCompanyGroup; id: string; name: string };
export const cnCompanyMime = (group: CnCompanyGroup) => [
  ...(group === 'profile' ? [] : ['image/jpeg', 'image/png', 'image/webp']),
  ...(group === 'factory' ? [] : ['application/pdf']),
];
export const normalizeCnCode = (value: string) =>
  value.normalize('NFKC').trim().replace(/\s/g, '').toUpperCase();
export const validCnCode = (value: string) => /^[A-Z0-9]{18}$/.test(normalizeCnCode(value));

export const CN_PRODUCT_GROUPS = ['photo', 'catalog', 'video'] as const;
export type CnProductGroup = (typeof CN_PRODUCT_GROUPS)[number];
export const cnProductMime = (group: CnProductGroup) =>
  group === 'photo'
    ? ['image/png', 'image/jpeg', 'image/webp']
    : group === 'video'
      ? ['video/mp4', 'video/webm']
      : ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
export function cnProductLimit(mime: string) {
  return (mime.startsWith('video/') ? 15 : mime === 'application/pdf' ? 10 : 5) * 1024 * 1024;
}
export interface CnProduct {
  details?: string;
  brand: string;
  values: string[];
  alternative: string;
  link: string;
  confirmed: boolean;
  files: { id: string; name: string; group: CnProductGroup }[];
}
export const emptyCnProduct = (): CnProduct => ({
  brand: '',
  values: [],
  alternative: '',
  link: '',
  confirmed: false,
  files: [],
});
export function knownCnValue(raw: string) {
  const v = raw.normalize('NFKC').trim();
  return (
    !!v &&
    !/^(?:chưa cung cấp|chưa có thông tin|không có thông tin|chờ xác nhận|chưa rõ|chưa biết|chưa xác nhận|không rõ|không biết|chưa có|chưa xác định|未提供|暂无|尚未提供|待定|待确认|未知|不详|不确定|不清楚|未确认|未确定|not provided|pending|unknown|unsure|tbd|n\/?a|[?—–.\s-]+)$/iu.test(
      v,
    )
  );
}
// The shared package targets ES2022 without DOM or Node ambient types.
declare const URL: new (input: string) => { hostname: string; username: string; password: string };
export function validCnProductLink(raw: string) {
  if (!raw.trim()) return true;
  const link = raw.trim();
  if (link.length > 2048 || !/^https?:\/\/[^/@\s\\?#]+(?:[/?#][^\s\\]*)?$/iu.test(link))
    return false;
  try {
    const url = new URL(link);
    return !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
}
export function cnProductComparison(rows: NormalizedBilingualSpec[], values: string[]) {
  const states = rows.map((row, i) => {
    const actual = (values[i] ?? '').trim();
    if (!knownCnValue(actual) || !knownCnValue(row.valueVi)) return 'missing';
    return [row.valueVi, row.valueZh].some((v) => v?.trim() === actual) ? 'same' : 'different';
  });
  const complete = rows.length === values.length && !states.includes('missing');
  return { states, complete, exact: complete && rows.length > 0 && !states.includes('different') };
}
