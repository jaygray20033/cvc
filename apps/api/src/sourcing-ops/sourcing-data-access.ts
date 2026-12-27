import {
  type AnonymizedSupplierSummary,
  type CnTeamCode,
  FORBIDDEN_CUSTOMER_PII_KEYS_FOR_CN,
  FORBIDDEN_SUPPLIER_INTERNAL_KEYS_FOR_BUYER,
  isCnTeamCode,
} from '@cvc/shared';
import { UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { currentQuote } from './cn-revision';

// Even the uploader must not forward warehouse evidence into a customer conversation.
export async function hasWarehouseEvidence(db: Prisma.TransactionClient, ids: string[]) {
  if (!ids.length) return false;
  const supplier = await db.warehouseSupplier.findFirst({
    where: { OR: [{ businessCardFileId: { in: ids } }, { businessLicenseFileId: { in: ids } }] },
    select: { id: true },
  });
  return (
    !!supplier ||
    !!(await db.warehouseQuoteHistory.findFirst({
      where: {
        OR: ids.flatMap((id) => [
          { quoteAttachmentFileIds: { array_contains: [id] } },
          { companyFiles: { array_contains: [{ id }] } },
        ]),
      },
      select: { id: true },
    }))
  );
}

// A guest Deal Room can create an order-only company without any supplier account.
export const CN_SUPPLIER_LINK_SELECT = {
  firstSourceChannel: true,
  identityReviewRequired: true,
  legalVerificationStatus: true,
  supplier: {
    select: {
      status: true,
      deletedAt: true,
      _count: { select: { accounts: true } },
      accounts: {
        where: {
          status: 'ACTIVE',
          user: {
            status: 'ACTIVE',
            emailVerifiedAt: { not: null },
            userRoles: { some: { role: 'supplier' } },
          },
        },
        take: 1,
        select: { status: true },
      },
    },
  },
} satisfies Prisma.WarehouseSupplierSelect;

type SupplierLink = Prisma.WarehouseSupplierGetPayload<{ select: typeof CN_SUPPLIER_LINK_SELECT }>;

export function cnSupplierView<T extends SupplierLink>(row: T) {
  const { supplier, identityReviewRequired, ...fields } = row;
  const linked = Boolean(supplier?._count.accounts);
  return {
    ...fields,
    account: linked ? ('linked' as const) : ('external' as const),
    canUseInternal: Boolean(
      linked &&
      supplier?.status === 'ACTIVE' &&
      !supplier.deletedAt &&
      supplier.accounts.length &&
      !identityReviewRequired &&
      row.legalVerificationStatus !== 'FLAGGED',
    ),
  };
}

export function warehouseContact<
  T extends SupplierLink & {
    contactName: string | null;
    contactPhone: string | null;
    contactWechat: string | null;
  },
>(row: T) {
  const { contactName, contactPhone, contactWechat, ...fields } = cnSupplierView(row);
  return {
    ...fields,
    supplierContactName: contactName,
    supplierContactPhone: contactPhone,
    supplierContactWechat: contactWechat,
  };
}

// ---------------------------------------------------------------------------
// H5.1 — Strict Prisma `select` projections & data-separation guards
// ---------------------------------------------------------------------------
//
// Architectural rule 1 (CN_SOURCING):
//   Queries executed for `CN_SOURCING` / `CN_SOURCING_LEAD` MUST use
//   `CN_SOURCING_TASK_SELECT` (or `CN_SOURCING_INTAKE_SELECT`) so Prisma never
//   joins `users` (buyer), `sourcing_customer_contact_logs`, or any customer
//   PII column on `sourcing_requests` (`contactFullName`, `contactName`,
//   `companyName`, `contactPhone`, `contactZalo`, `contactEmail`,
//   `preferredReplyChannels`, `customerOriginalPayload`).
//
// Architectural rule 2 (BUYER):
//   Queries executed for `BUYER` on `SourcingOptionProposal` MUST use
//   `BUYER_OPTION_PROPOSAL_SELECT` so Prisma never joins `warehouse_suppliers`
//   (`legalNameZh`, `unifiedSocialCreditCode`, `source1688Url`, `websiteUrl`,
//   `contactName`, `contactPhone`, `contactWechat`, `businessCardFileId`,
//   `businessLicenseFileId`, `internalNotes`).

export const CN_SOURCING_INTAKE_SELECT = Prisma.validator<Prisma.SourcingIntakeSheetSelect>()({
  id: true,
  requestId: true,
  status: true,
  slaDueAt: true,
  slaPausedAt: true,
  proposalsPublishedAt: true,
  slaBreached: true,
  normalizedProductNameVi: true,
  normalizedProductNameZh: true,
  confirmedCategoryId: true,
  confirmedCategory: {
    select: {
      id: true,
      name: true,
      slug: true,
      nameZh: true,
      nameEn: true,
      cnTeamCode: true,
    },
  },
  targetCnTeamCode: true,
  normalizedSpecs: true,
  normalizedQuantity: true,
  normalizedUnit: true,
  internalNotesForCn: true,
  dispatchedToCnAt: true,
  createdAt: true,
  updatedAt: true,
  // Only non-PII technical metadata & spec/media attachments from SourcingRequest.
  request: {
    select: {
      id: true,
      requestNo: true,
      quantityUndetermined: true,
      quantityUnit: true,
      targetUnitPrice: true,
      targetPrice: true,
      targetCurrency: true,
      specFilesProvided: true,
      createdAt: true,
      attachments: {
        where: { kind: { in: ['SPEC_DOCUMENT', 'MEDIA'] } },
        orderBy: { sortIndex: 'asc' },
        select: {
          id: true,
          fileObjectId: true,
          kind: true,
          sortIndex: true,
          fileObject: { select: { id: true, declaredMime: true, sizeBytes: true } },
        },
      },
    },
  },
});

export const CN_SOURCING_TASK_SELECT = Prisma.validator<Prisma.CnSourcingTaskSelect>()({
  id: true,
  intakeSheetId: true,
  requestId: true,
  teamCode: true,
  taskKind: true,
  reQuoteContext: true,
  dispatchedAt: true,
  acceptedByCnUserId: true,
  acceptedAt: true,
  sourcingChannelsUsed: true,
  cnResultNotes: true,
  completedAt: true,
  createdAt: true,
  updatedAt: true,
  intakeSheet: { select: CN_SOURCING_INTAKE_SELECT },
  clarifications: {
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      authorSide: true,
      message: true,
      replyToId: true,
      resolvedAt: true,
      createdAt: true,
    },
  },
  quoteHistories: {
    where: currentQuote,
    orderBy: { quotedAt: 'desc' },
    select: {
      id: true,
      warehouseSupplierId: true,
      warehouseProductId: true,
      quotedAt: true,
      quantity: true,
      unit: true,
      unitPriceCny: true,
      tieredPrices: true,
      moq: true,
      incoterms: true,
      taxIncluded: true,
      leadTimeDays: true,
      warrantyTerms: true,
      specMatchStatus: true,
      specDiffNotes: true,
      quoteAttachmentFileIds: true,
      sourceChannel: true,
      validUntil: true,
      discoverySnapshot: true,
      offeredProduct: true,
      deliveryPlace: true,
      preliminaryPayment: true,
      fulfillment: true,
      manualReview: true,
      supplierModel: true,
      sourceNote: true,
      warehouseSupplier: {
        select: {
          id: true,
          legalNameZh: true,
          displayNameVi: true,
          unifiedSocialCreditCode: true,
          province: true,
          city: true,
          industrialCluster: true,
          ...CN_SUPPLIER_LINK_SELECT,
        },
      },
    },
  },
});

export const BUYER_OPTION_PROPOSAL_SELECT = Prisma.validator<Prisma.SourcingOptionProposalSelect>()(
  {
    id: true,
    requestId: true,
    optionCode: true,
    optionLabel: true,
    displayUnitPriceCny: true,
    displayUnitPriceVnd: true,
    displayCurrency: true,
    moq: true,
    incoterms: true,
    taxIncluded: true,
    leadTimeDays: true,
    warrantyTerms: true,
    deliveryConditions: true,
    paymentTerms: true,
    specMatchStatus: true,
    specComparisonRows: true,
    anonymizedSupplierSummary: true,
    mediaFileIds: true,
    cvcAdvisorNotes: true,
    status: true,
    publishedAt: true,
    selectedAt: true,
    sortOrder: true,
  },
);

// Detects accidental VN customer contact leakage inside `internalNotesForCn`.
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_RE = /(?:\+?84|0)(?:[\s.-]*\d){8,10}\b/;
const ZALO_HANDLE_RE = /\bzalo\s*[:=-]?\s*[a-z0-9_.+-]{3,}/i;
const DIRECT_URL_RE = /https?:\/\/[^\s]+|(?:1688|alibaba|taobao)\.com/i;
const WECHAT_HANDLE_RE = /\b(?:wechat|weixin|wx|微信)\s*[:：=-]?\s*[a-z0-9_-]{3,}/i;

// Keep the buyer's original links intact. Only forward technical URLs after checking decoded text.
export function cnReferenceLinks(
  raw: unknown,
  customer?: {
    contactFullName?: string | null;
    contactName?: string | null;
    companyName?: string | null;
    contactEmail?: string | null;
    contactPhone?: string | null;
    contactZalo?: string | null;
  },
): string[] {
  if (!Array.isArray(raw)) return [];
  const privateValues = [
    customer?.contactFullName,
    customer?.contactName,
    customer?.companyName,
    customer?.contactEmail,
    customer?.contactPhone,
    customer?.contactZalo,
  ]
    .map((v) => v?.trim().toLowerCase())
    .filter((v): v is string => !!v);
  return raw.filter((value): value is string => {
    if (typeof value !== 'string') return false;
    try {
      if (!/^https?:\/\//i.test(value) || /[\\\s]/.test(value)) return false;
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false;
      const decoded = decodeURIComponent(value.replace(/\+/g, ' ')).toLowerCase();
      return (
        !/%[a-f0-9]{2}/i.test(decoded) &&
        !/\p{Cc}/u.test(decoded) &&
        !privateValues.some((v) => decoded.includes(v)) &&
        ![EMAIL_RE, PHONE_RE, ZALO_HANDLE_RE, WECHAT_HANDLE_RE].some((pattern) =>
          pattern.test(decoded),
        )
      );
    } catch {
      return false;
    }
  });
}

export function assertPiiFreeNotesForCn(notes: string | null | undefined): void {
  if (!notes) return;
  if (EMAIL_RE.test(notes) || PHONE_RE.test(notes) || ZALO_HANDLE_RE.test(notes)) {
    throw new UnprocessableEntityException({
      code: 'CN_NOTES_CONTAIN_CUSTOMER_PII',
      message:
        'Ghi chú kỹ thuật chuyển đội Trung Quốc không được chứa SĐT, Zalo hoặc email của khách hàng Việt Nam.',
    });
  }
}

// Only the public profile and buyer-facing text pass through this filter.
// Omit a contaminated field as a whole, including any repeated identifiers.
export function proposalText(
  value: string | null | undefined,
  secrets: (string | null | undefined)[] = [],
): string | null {
  if (!value?.trim()) return null;
  const text = value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u200b-\u200d\ufeff]/g, '');
  if (
    EMAIL_RE.test(text) ||
    DIRECT_URL_RE.test(text) ||
    WECHAT_HANDLE_RE.test(text) ||
    ZALO_HANDLE_RE.test(text) ||
    /(?:\+?\d[\d\s().-]{7,}\d)|(?:www\.|微信|weixin|wechat|giá vốn|giá gốc|成本价|出厂价)/iu.test(
      text,
    ) ||
    secrets.some(
      (secret) => secret?.trim() && text.includes(secret.trim().normalize('NFKC').toLowerCase()),
    )
  )
    return null;
  return value.trim();
}

export function buildAnonymizedSupplierSummary(
  supplier: {
    province?: string | null;
    industrialCluster?: string | null;
    establishedYear?: number | null;
    factoryScale?: string | null;
    certificationsSummary?: string | null;
    legalVerificationStatus?: string | null;
  },
  secrets: (string | null | undefined)[] = [],
): AnonymizedSupplierSummary {
  const cleanText = (val: string | null | undefined) => proposalText(val, secrets);

  return {
    province: cleanText(supplier.province),
    industrialCluster: cleanText(supplier.industrialCluster),
    establishedYear: typeof supplier.establishedYear === 'number' ? supplier.establishedYear : null,
    factoryScale: cleanText(supplier.factoryScale),
    certificationsSummary: cleanText(supplier.certificationsSummary),
    legalVerified: supplier.legalVerificationStatus === 'VERIFIED',
  };
}

function collectObjectKeysDeep(value: unknown, out = new Set<string>()): Set<string> {
  if (!value || typeof value !== 'object') return out;
  if (Array.isArray(value)) {
    for (const item of value) collectObjectKeysDeep(item, out);
    return out;
  }
  if (value instanceof Date || Prisma.Decimal.isDecimal(value)) return out;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    out.add(key);
    collectObjectKeysDeep(child, out);
  }
  return out;
}

// Defense-in-depth runtime assertions before returning data across trust boundaries.
export function assertNoCustomerPiiInCnPayload<T>(payload: T): T {
  const keys = collectObjectKeysDeep(payload);
  for (const forbidden of FORBIDDEN_CUSTOMER_PII_KEYS_FOR_CN) {
    if (keys.has(forbidden)) {
      throw new Error(
        `Security boundary violation: CN payload contains forbidden PII key "${forbidden}"`,
      );
    }
  }
  return payload;
}

export function assertNoSupplierSecretsInBuyerPayload<T>(payload: T): T {
  const keys = collectObjectKeysDeep(payload);
  for (const forbidden of FORBIDDEN_SUPPLIER_INTERNAL_KEYS_FOR_BUYER) {
    if (keys.has(forbidden)) {
      throw new Error(
        `Security boundary violation: Buyer proposal payload contains forbidden supplier key "${forbidden}"`,
      );
    }
  }
  return payload;
}

export function normalizeAssignedCnTeams(raw: unknown): CnTeamCode[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter(isCnTeamCode))];
}
