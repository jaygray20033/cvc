import { isDeepStrictEqual } from 'node:util';

import { buildFastReQuoteTemplate, isCnTeamCode, type NormalizedBilingualSpec } from '@cvc/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { ErrorCode } from '../common/errors/error-codes';
import { PrismaService } from '../prisma/prisma.service';
import { assertNoCustomerPiiInCnPayload } from './sourcing-data-access';
import {
  SourcingDataSeparationService,
  type StaffSourcingContext,
} from './sourcing-data-separation.service';
import type {
  LinkSupplierInput,
  SourcingWarehouseRequoteInput,
  SourcingWarehouseSearchInput,
  SupplierContactInput,
  SupplierDirectoryInput,
} from './sourcing-warehouse.dto';
import { lockActiveTeam } from './team-registry';
import { warehouseRights } from './warehouse-access';
import { warehouseWorkbook } from './warehouse-excel';
import { type ReportQuery, warehouseReport } from './warehouse-report';

const accountCounts = { select: { _count: { select: { accounts: true } } } } as const;

// A Deal Room may have created an order-only supplier. Never replace an actual account.
async function linkCandidate(db: Prisma.TransactionClient, id: string) {
  const row = await db.warehouseSupplier.findUnique({
    where: { id },
    select: {
      identityReviewRequired: true,
      legalVerificationStatus: true,
      unifiedSocialCreditCode: true,
      supplierId: true,
      supplier: accountCounts,
    },
  });
  const code = row?.unifiedSocialCreditCode?.trim().toUpperCase();
  if (
    !row ||
    !code ||
    row.identityReviewRequired ||
    row.legalVerificationStatus === 'FLAGGED' ||
    row.supplier?._count.accounts
  )
    return null;
  if (row.supplierId) {
    const guestOrder = await db.sourcingOptionProposal.findFirst({
      where: {
        warehouseSupplierId: id,
        status: 'SELECTED',
        request: { dealRoom: { order: { supplierId: row.supplierId } } },
      },
      select: { id: true },
    });
    if (!guestOrder) return null;
  }
  const companies = await db.supplier.findMany({
    where: {
      deletedAt: null,
      status: 'ACTIVE',
      country: 'CN',
      warehouseSupplier: null,
      OR: [{ businessRegNo: code }, { taxId: code }],
      accounts: {
        some: {
          status: 'ACTIVE',
          user: {
            status: 'ACTIVE',
            emailVerifiedAt: { not: null },
            userRoles: { some: { role: 'supplier' } },
          },
        },
      },
    },
    select: { id: true, name: true, businessRegNo: true, taxId: true },
    take: 2,
  });
  const company = companies[0];
  if (
    companies.length !== 1 ||
    !company ||
    ![company.businessRegNo, company.taxId].some((v) => v?.trim().toUpperCase() === code)
  )
    return null;
  return {
    previousId: row.supplierId,
    companyId: company.id,
    name: company.name,
    creditCode: code,
  };
}

interface WarehouseSupplierView {
  firstSourceChannel: string | null;
  identityReviewRequired: boolean;
  id: string;
  legalNameZh: string;
  displayNameVi: string | null;
  unifiedSocialCreditCode: string | null;
  province: string | null;
  city: string | null;
  industrialCluster: string | null;
  source1688Url: string | null;
  websiteUrl: string | null;
  supplierContactName: string | null;
  supplierContactPhone: string | null;
  supplierContactWechat: string | null;
  legalVerificationStatus: string;
}

interface WarehouseQuoteView {
  validUntil: string | null;
  currency: string;
  id: string;
  quotedAt: Date;
  quantity: number;
  unit: string;
  unitPriceCny: string;
  tieredPrices: unknown;
  moq: number;
  incoterms: string;
  taxIncluded: boolean;
  leadTimeDays: number | null;
  warrantyTerms: string | null;
  specMatchStatus: string;
  specDiffNotes: string | null;
  quoteAttachmentFileIds: string[];
  sourceChannel: string | null;
  sourceNote: string | null;
}

const PRODUCT_DETAIL_SELECT = Prisma.validator<Prisma.WarehouseProductSpecSelect>()({
  id: true,
  categoryId: true,
  nameVi: true,
  nameZh: true,
  canonicalSpecs: true,
  imageFileIds: true,
  searchKeywords: true,
  defaultUnit: true,
  createdAt: true,
  updatedAt: true,
  category: {
    select: {
      id: true,
      name: true,
      slug: true,
      nameZh: true,
      nameEn: true,
      cnTeamCode: true,
    },
  },
  quoteHistories: {
    orderBy: [{ quotedAt: 'desc' }, { id: 'desc' }],
    select: {
      id: true,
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
      currency: true,
      validUntil: true,
      sourceNote: true,
      warehouseSupplier: {
        select: {
          firstSourceChannel: true,
          identityReviewRequired: true,
          id: true,
          legalNameZh: true,
          displayNameVi: true,
          unifiedSocialCreditCode: true,
          province: true,
          city: true,
          industrialCluster: true,
          source1688Url: true,
          websiteUrl: true,
          contactName: true,
          contactPhone: true,
          contactWechat: true,
          legalVerificationStatus: true,
        },
      },
    },
  },
});

function parseStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [
    ...new Set(raw.filter((item): item is string => typeof item === 'string' && !!item.trim())),
  ];
}

function parseNormalizedSpecs(raw: unknown): NormalizedBilingualSpec[] {
  if (!Array.isArray(raw)) return [];
  const rows: NormalizedBilingualSpec[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const labelVi = typeof obj.labelVi === 'string' ? obj.labelVi.trim() : '';
    const valueVi = typeof obj.valueVi === 'string' ? obj.valueVi.trim() : '';
    if (!labelVi || !valueVi) continue;
    rows.push({
      key:
        typeof obj.key === 'string' && obj.key.trim() ? obj.key.trim() : `spec_${rows.length + 1}`,
      labelVi,
      labelZh:
        typeof obj.labelZh === 'string' && obj.labelZh.trim() ? obj.labelZh.trim() : undefined,
      valueVi,
      valueZh:
        typeof obj.valueZh === 'string' && obj.valueZh.trim() ? obj.valueZh.trim() : undefined,
      unit: typeof obj.unit === 'string' && obj.unit.trim() ? obj.unit.trim() : undefined,
    });
  }
  return rows;
}

function mapSupplier(raw: {
  firstSourceChannel: string | null;
  identityReviewRequired: boolean;
  id: string;
  legalNameZh: string;
  displayNameVi: string | null;
  unifiedSocialCreditCode: string | null;
  province: string | null;
  city: string | null;
  industrialCluster: string | null;
  source1688Url: string | null;
  websiteUrl: string | null;
  contactName: string | null;
  contactPhone: string | null;
  contactWechat: string | null;
  legalVerificationStatus: string;
}): WarehouseSupplierView {
  // Rename supplier contact columns so CN staff payloads never collide with the
  // customer-PII key registry (`contactName`/`contactPhone`).
  return {
    id: raw.id,
    legalNameZh: raw.legalNameZh,
    firstSourceChannel: raw.firstSourceChannel,
    identityReviewRequired: raw.identityReviewRequired,
    displayNameVi: raw.displayNameVi,
    unifiedSocialCreditCode: raw.unifiedSocialCreditCode,
    province: raw.province,
    city: raw.city,
    industrialCluster: raw.industrialCluster,
    source1688Url: raw.source1688Url,
    websiteUrl: raw.websiteUrl,
    supplierContactName: raw.contactName,
    supplierContactPhone: raw.contactPhone,
    supplierContactWechat: raw.contactWechat,
    legalVerificationStatus: raw.legalVerificationStatus,
  };
}

function mapQuote(raw: {
  currency: string;
  validUntil: Date | null;
  id: string;
  quotedAt: Date;
  quantity: number;
  unit: string;
  unitPriceCny: Prisma.Decimal;
  tieredPrices: unknown;
  moq: number;
  incoterms: string;
  taxIncluded: boolean;
  leadTimeDays: number | null;
  warrantyTerms: string | null;
  specMatchStatus: string;
  specDiffNotes: string | null;
  quoteAttachmentFileIds: unknown;
  sourceChannel: string | null;
  sourceNote: string | null;
}): WarehouseQuoteView {
  return {
    id: raw.id,
    quotedAt: raw.quotedAt,
    currency: raw.currency,
    validUntil: raw.validUntil?.toISOString().slice(0, 10) ?? null,
    quantity: raw.quantity,
    unit: raw.unit,
    unitPriceCny: raw.unitPriceCny.toString(),
    tieredPrices: raw.tieredPrices,
    moq: raw.moq,
    incoterms: raw.incoterms,
    taxIncluded: raw.taxIncluded,
    leadTimeDays: raw.leadTimeDays,
    warrantyTerms: raw.warrantyTerms,
    specMatchStatus: raw.specMatchStatus,
    specDiffNotes: raw.specDiffNotes,
    quoteAttachmentFileIds: parseStringArray(raw.quoteAttachmentFileIds),
    sourceChannel: raw.sourceChannel ?? null,
    sourceNote: raw.sourceNote,
  };
}

// H5.4 — Sourcing Warehouse accumulation + 1-click time-based re-quote:
// - Every CN submission / Deal Room final price appends an immutable quote point.
// - Product detail returns all historical suppliers + time/quantity price series.
// - Re-quote reuses 100% of Chinese specs & sample images and only asks for
//   today's CNY price + current lead time (optionally dispatched as
//   `REQUOTE_FAST_TRACK` to the matching CN team).
@Injectable()
export class SourcingWarehouseService {
  private readonly logger = new Logger(SourcingWarehouseService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly dataSeparation: SourcingDataSeparationService,
    private readonly audit: AuditService,
  ) {}

  private async requireWarehouseActor(actor: AccessPayload): Promise<StaffSourcingContext> {
    const ctx = await this.dataSeparation.resolveStaffContext(actor);
    if (actor.role === 'admin' || ctx.isVnSide || ctx.isCnSide) return ctx;
    throw new ForbiddenException({
      code: ErrorCode.Forbidden,
      message:
        'Kho dữ liệu nguồn hàng chỉ dành cho nhân sự VN/TQ hoặc Admin. / 数据仓仅限越南/中国团队或管理员访问。',
    });
  }

  async exportReport(actor: AccessPayload, query: ReportQuery) {
    await this.requireWarehouseActor(actor);
    const rights = await warehouseRights(this.prisma, actor);
    if (!rights.exportExcel) throw new ForbiddenException();
    const report = await warehouseReport(this.prisma, query, rights.costs);
    const bytes = await warehouseWorkbook(report, rights.costs);
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'warehouse.report.export',
      entityType: 'WarehouseReport',
      after: { ...query, costs: rights.costs, groups: report.groups.length },
    });
    return bytes;
  }

  async report(actor: AccessPayload, query: ReportQuery) {
    await this.requireWarehouseActor(actor);
    const rights = await warehouseRights(this.prisma, actor);
    const result = await warehouseReport(this.prisma, query, rights.costs);
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'warehouse.report.view',
      entityType: 'WarehouseReport',
      after: { ...query, costs: rights.costs },
    });
    return result;
  }

  async searchSuppliers(actor: AccessPayload, q: SupplierDirectoryInput) {
    await this.requireWarehouseActor(actor);
    const where: Prisma.WarehouseSupplierWhereInput = { firstSourceChannel: q.source };
    if (q.review === 'true') where.identityReviewRequired = true;
    if (q.account === 'linked') where.supplier = { accounts: { some: {} } };
    if (q.account === 'external') where.NOT = { supplier: { is: { accounts: { some: {} } } } };
    if (q.q)
      where.OR = [
        { legalNameZh: { contains: q.q } },
        { displayNameVi: { contains: q.q } },
        { unifiedSocialCreditCode: q.q },
      ];
    if (q.location)
      where.AND = [
        {
          OR: [
            { province: { contains: q.location } },
            { city: { contains: q.location } },
            { industrialCluster: { contains: q.location } },
          ],
        },
      ];
    const product: Prisma.WarehouseProductSpecWhereInput = {};
    if (q.categoryId) product.categoryId = q.categoryId;
    if (q.category)
      product.category = {
        OR: [
          { name: { contains: q.category } },
          { nameZh: { contains: q.category } },
          { nameEn: { contains: q.category } },
        ],
      };
    if (q.product)
      product.OR = [{ nameVi: { contains: q.product } }, { nameZh: { contains: q.product } }];
    if (q.spec) {
      const pattern = '%' + q.spec.replace(/[!%_]/g, '!$&') + '%';
      const matches = await this.prisma.$queryRaw<
        { id: string }[]
      >`SELECT id FROM warehouse_product_specs WHERE JSON_SEARCH(canonicalSpecs,'one',${pattern},'!') IS NOT NULL`;
      product.id = { in: matches.map((row) => row.id) };
    }
    // Use the same quote predicate for eligibility, count and the latest matching quote.
    const quote: Prisma.WarehouseQuoteHistoryWhereInput = {};
    if (Object.keys(product).length) quote.warehouseProduct = product;
    if (q.author) quote.quotedByUser = { profile: { displayName: { contains: q.author } } };
    if (q.minPrice || q.maxPrice) quote.unitPriceCny = { gte: q.minPrice, lte: q.maxPrice };
    if (q.maxMoq) quote.moq = { lte: q.maxMoq };
    if (q.from || q.to)
      quote.quotedAt = {
        gte: q.from ? new Date(q.from) : undefined,
        lte: q.to ? new Date(q.to + 'T23:59:59.999Z') : undefined,
      };
    if (Object.keys(quote).length) where.quoteHistories = { some: quote };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.warehouseSupplier.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.limit,
        take: q.limit,
        select: {
          id: true,
          legalNameZh: true,
          displayNameVi: true,
          province: true,
          city: true,
          industrialCluster: true,
          firstSourceChannel: true,
          supplier: accountCounts,
          identityReviewRequired: true,
          legalVerificationStatus: true,
          _count: { select: { quoteHistories: { where: quote } } },
          quoteHistories: {
            where: quote,
            orderBy: [{ quotedAt: 'desc' }, { id: 'desc' }],
            take: 1,
            select: {
              quotedAt: true,
              unitPriceCny: true,
              unit: true,
              moq: true,
              warehouseProduct: { select: { id: true, nameVi: true, nameZh: true } },
            },
          },
        },
      }),
      this.prisma.warehouseSupplier.count({ where }),
    ]);
    return {
      page: q.page,
      limit: q.limit,
      total,
      items: rows.map(({ supplier: company, _count, quoteHistories, ...supplier }) => {
        const latest = quoteHistories[0];
        return {
          ...supplier,
          account: company?._count.accounts ? 'linked' : 'external',
          quoteCount: _count.quoteHistories,
          latestQuote: latest ? { ...latest, unitPriceCny: latest.unitPriceCny.toString() } : null,
        };
      }),
    };
  }

  private async requireSupplier(actor: AccessPayload, id: string) {
    await this.requireWarehouseActor(actor);
    const supplier = await this.prisma.warehouseSupplier.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!supplier)
      throw new NotFoundException({
        code: ErrorCode.NotFound,
        message: 'Không tìm thấy nhà cung cấp.',
      });
  }

  async recordContact(actor: AccessPayload, supplierId: string, input: SupplierContactInput) {
    await this.requireSupplier(actor, supplierId);
    return this.prisma.warehouseContact.create({
      data: { supplierId, authorId: actor.sub, channel: input.channel, summary: input.summary },
      select: { id: true },
    });
  }

  async cooperation(
    actor: AccessPayload,
    id: string,
    { page, limit }: { page: number; limit: number },
  ) {
    await this.requireSupplier(actor, id);
    // The selected proposal survives a guest factory linking its registered company.
    const selected: Prisma.SourcingOptionProposalWhereInput = {
      warehouseSupplierId: id,
      status: 'SELECTED',
    };
    const where: Prisma.OrderWhereInput = {
      dealRoom: { sourcingRequest: { optionProposals: { some: selected } } },
    };
    const [orders, completed, cancelled, total] = await this.prisma.$transaction([
      this.prisma.order.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        select: {
          orderNo: true,
          createdAt: true,
          status: true,
          dealRoom: {
            select: {
              guestInvite: { select: { firstJoinedAt: true } },
              sourcingRequest: {
                select: {
                  optionProposals: {
                    where: selected,
                    take: 1,
                    select: {
                      quoteHistory: {
                        select: { warehouseProduct: { select: { nameVi: true, nameZh: true } } },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      }),
      this.prisma.order.count({ where: { ...where, status: 'COMPLETED' } }),
      this.prisma.order.count({ where: { ...where, status: 'CANCELLED' } }),
      this.prisma.order.count({ where }),
    ]);
    return {
      completed,
      cancelled,
      active: total - completed - cancelled,
      total,
      items: orders.map(({ orderNo, createdAt, status, dealRoom }) => ({
        orderNo,
        createdAt,
        status,
        guestJoinedAt: dealRoom?.guestInvite?.firstJoinedAt ?? null,
        product:
          dealRoom?.sourcingRequest?.optionProposals[0]?.quoteHistory?.warehouseProduct ?? null,
      })),
    };
  }

  async contacts(
    actor: AccessPayload,
    supplierId: string,
    { page, limit }: { page: number; limit: number },
  ) {
    await this.requireSupplier(actor, supplierId);
    const rows = await this.prisma.warehouseContact.findMany({
      where: { supplierId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit,
      take: limit + 1,
      select: {
        id: true,
        createdAt: true,
        channel: true,
        summary: true,
        authorId: true,
        author: { select: { profile: { select: { displayName: true } } } },
      },
    });
    return {
      hasNext: rows.length > limit,
      items: rows.slice(0, limit).map(({ author, authorId, ...entry }) => ({
        ...entry,
        staff: author.profile?.displayName || authorId,
      })),
    };
  }

  async supplierDocument(actor: AccessPayload, id: string, kind: 'license' | 'card') {
    await this.requireWarehouseActor(actor);
    const row = await this.prisma.warehouseSupplier.findUnique({
      where: { id },
      select: {
        businessLicenseFileId: true,
        businessCardFileId: true,
      },
    });
    const fileId = kind === 'license' ? row?.businessLicenseFileId : row?.businessCardFileId;
    if (!fileId)
      throw new NotFoundException({
        code: ErrorCode.NotFound,
        message: 'Không tìm thấy tài liệu.',
      });
    return fileId;
  }

  async linkAccount(actor: AccessPayload, id: string, input: LinkSupplierInput) {
    await this.requireSupplier(actor, id);
    const conflict = () =>
      new ConflictException({
        code: 'SUPPLIER_LINK_CONFLICT',
        message: 'Hồ sơ chưa đủ điều kiện hoặc liên kết đã thay đổi.',
      });
    const result = await this.prisma
      .$transaction(
        async (tx) => {
          const candidate = await linkCandidate(tx, id);
          if (
            !candidate ||
            candidate.companyId !== input.companyId ||
            candidate.creditCode !== input.creditCode
          )
            throw conflict();
          const linked = await tx.warehouseSupplier.updateMany({
            where: { id, supplierId: candidate.previousId },
            data: { supplierId: candidate.companyId },
          });
          if (linked.count !== 1) throw conflict();
          return candidate;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      )
      .catch((error: unknown) => {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          ['P2002', 'P2034'].includes(error.code)
        )
          throw conflict();
        throw error;
      });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'sourcing.warehouse.supplier.link',
      entityType: 'WarehouseSupplier',
      entityId: id,
      before: { supplierId: result.previousId },
      after: { supplierId: result.companyId },
    });
    return { account: 'linked' };
  }

  async supplierProfile(
    actor: AccessPayload,
    id: string,
    { page, limit }: { page: number; limit: number },
  ) {
    await this.requireWarehouseActor(actor);
    const fields = PRODUCT_DETAIL_SELECT.quoteHistories.select;
    const row = await this.prisma.warehouseSupplier.findUnique({
      where: { id },
      select: {
        ...fields.warehouseSupplier.select,
        supplier: accountCounts,
        establishedYear: true,
        factoryScale: true,
        certificationsSummary: true,
        businessLicenseFileId: true,
        businessCardFileId: true,
        _count: { select: { quoteHistories: true } },
        quoteHistories: {
          orderBy: [{ quotedAt: 'desc' }, { id: 'desc' }],
          take: limit,
          skip: (page - 1) * limit,
          select: {
            id: true,
            quotedAt: true,
            quantity: true,
            unit: true,
            unitPriceCny: true,
            moq: true,
            validUntil: true,
            sourceChannel: true,
            leadTimeDays: true,
            warehouseProduct: { select: { id: true, nameVi: true, nameZh: true } },
          },
        },
      },
    });
    if (!row)
      throw new NotFoundException({
        code: ErrorCode.NotFound,
        message: 'Không tìm thấy nhà cung cấp.',
      });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'sourcing.warehouse.supplier.view',
      entityType: 'WarehouseSupplier',
      entityId: id,
    });
    const linked = !!row.supplier?._count.accounts;
    const canLink =
      !linked &&
      actor.role === 'admin' &&
      !!(await this.prisma.userRole.findUnique({
        where: { userId_role: { userId: actor.sub, role: 'admin_super' } },
        select: { id: true },
      }));
    const candidate = canLink ? await linkCandidate(this.prisma, id) : null;
    return assertNoCustomerPiiInCnPayload({
      ...mapSupplier(row),
      account: linked ? 'linked' : 'external',
      canLink,
      candidate: candidate
        ? { companyId: candidate.companyId, name: candidate.name, creditCode: candidate.creditCode }
        : null,
      establishedYear: row.establishedYear,
      factoryScale: row.factoryScale,
      certificationsSummary: row.certificationsSummary,
      hasLicense: !!row.businessLicenseFileId,
      hasCard: !!row.businessCardFileId,
      page,
      limit,
      quoteCount: row._count.quoteHistories,
      quotes: row.quoteHistories.map((q) => ({
        ...q,
        unitPriceCny: q.unitPriceCny.toString(),
        validUntil: q.validUntil?.toISOString().slice(0, 10) ?? null,
      })),
    });
  }

  async searchProducts(actor: AccessPayload, query: SourcingWarehouseSearchInput) {
    await this.requireWarehouseActor(actor);

    const where: Prisma.WarehouseProductSpecWhereInput = {};
    if (query.review === 'true')
      where.quoteHistories = { some: { warehouseSupplier: { identityReviewRequired: true } } };
    if (query.categoryId) where.categoryId = query.categoryId;
    if (query.q) {
      const q = query.q;
      where.OR = [
        { nameVi: { contains: q } },
        { nameZh: { contains: q } },
        { searchKeywords: { contains: q } },
      ];
    }

    const [rows, total] = await Promise.all([
      this.prisma.warehouseProductSpec.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          categoryId: true,
          nameVi: true,
          nameZh: true,
          defaultUnit: true,
          imageFileIds: true,
          createdAt: true,
          updatedAt: true,
          category: {
            select: {
              id: true,
              name: true,
              slug: true,
              nameZh: true,
              nameEn: true,
              cnTeamCode: true,
            },
          },
          quoteHistories: {
            orderBy: { quotedAt: 'desc' as const },
            select: {
              id: true,
              warehouseSupplierId: true,
              quotedAt: true,
              quantity: true,
              unit: true,
              unitPriceCny: true,
              leadTimeDays: true,
              warehouseSupplier: {
                select: { id: true, legalNameZh: true, displayNameVi: true },
              },
            },
          },
        },
      }),
      this.prisma.warehouseProductSpec.count({ where }),
    ]);

    const items = rows.map((row) => {
      const supplierIds = new Set(row.quoteHistories.map((quote) => quote.warehouseSupplierId));
      const latest = row.quoteHistories[0] ?? null;
      return {
        id: row.id,
        categoryId: row.categoryId,
        nameVi: row.nameVi,
        nameZh: row.nameZh,
        defaultUnit: row.defaultUnit,
        category: row.category,
        imageCount: parseStringArray(row.imageFileIds).length,
        supplierCount: supplierIds.size,
        quoteCount: row.quoteHistories.length,
        latestQuote: latest
          ? {
              id: latest.id,
              quotedAt: latest.quotedAt,
              quantity: latest.quantity,
              unit: latest.unit,
              unitPriceCny: latest.unitPriceCny.toString(),
              leadTimeDays: latest.leadTimeDays,
              supplierId: latest.warehouseSupplier.id,
              supplierNameZh: latest.warehouseSupplier.legalNameZh,
              supplierNameVi: latest.warehouseSupplier.displayNameVi,
            }
          : null,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      };
    });

    return assertNoCustomerPiiInCnPayload({
      items,
      total,
      page: query.page,
      limit: query.limit,
    });
  }

  async getProductDetail(actor: AccessPayload, productId: string) {
    const ctx = await this.requireWarehouseActor(actor);
    const product = await this.loadProduct(productId);

    const quotesAscending = [...product.quoteHistories].reverse();
    const suppliersById = new Map<
      string,
      {
        supplier: WarehouseSupplierView;
        quoteCount: number;
        latestQuote: WarehouseQuoteView;
        quotes: WarehouseQuoteView[];
      }
    >();

    for (const raw of quotesAscending) {
      const supplier = mapSupplier(raw.warehouseSupplier);
      const quote = mapQuote(raw);
      const existing = suppliersById.get(supplier.id);
      if (existing) {
        existing.quoteCount += 1;
        existing.quotes.push(quote);
        existing.latestQuote = quote;
      } else {
        suppliersById.set(supplier.id, {
          supplier,
          quoteCount: 1,
          latestQuote: quote,
          quotes: [quote],
        });
      }
    }

    const suppliers = [...suppliersById.values()]
      .map((entry) => ({
        ...entry.supplier,
        quoteCount: entry.quoteCount,
        latestQuote: entry.latestQuote,
        quotes: [...entry.quotes].reverse(),
      }))
      .sort((a, b) => b.latestQuote.quotedAt.getTime() - a.latestQuote.quotedAt.getTime());

    const priceHistory = quotesAscending.map((raw) => {
      const quote = mapQuote(raw);
      return {
        quoteId: quote.id,
        supplierId: raw.warehouseSupplier.id,
        supplierNameZh: raw.warehouseSupplier.legalNameZh,
        supplierNameVi: raw.warehouseSupplier.displayNameVi,
        quotedAt: quote.quotedAt,
        quantity: quote.quantity,
        unit: quote.unit,
        unitPriceCny: quote.unitPriceCny,
        leadTimeDays: quote.leadTimeDays,
        incoterms: quote.incoterms,
        taxIncluded: quote.taxIncluded,
        tieredPrices: quote.tieredPrices,
        sourceChannel: quote.sourceChannel,
        validUntil: quote.validUntil,
        currency: quote.currency,
        sourceNote: quote.sourceNote,
      };
    });

    return assertNoCustomerPiiInCnPayload({
      viewer: {
        userId: ctx.userId,
        canDispatchToCn: ctx.isVnSide || ctx.isCnSide || ctx.platformRole === 'admin',
      },
      product: {
        id: product.id,
        categoryId: product.categoryId,
        nameVi: product.nameVi,
        nameZh: product.nameZh,
        category: product.category,
        defaultUnit: product.defaultUnit,
        specifications: parseNormalizedSpecs(product.canonicalSpecs),
        imageFileIds: parseStringArray(product.imageFileIds),
        searchKeywords: product.searchKeywords,
        createdAt: product.createdAt,
        updatedAt: product.updatedAt,
      },
      summary: {
        supplierCount: suppliers.length,
        quoteCount: priceHistory.length,
        unitPriceRangeCny:
          priceHistory.length > 0
            ? {
                min: priceHistory.reduce(
                  (min, row) =>
                    new Prisma.Decimal(row.unitPriceCny).lt(min) ? row.unitPriceCny : min,
                  priceHistory[0].unitPriceCny,
                ),
                max: priceHistory.reduce(
                  (max, row) =>
                    new Prisma.Decimal(row.unitPriceCny).gt(max) ? row.unitPriceCny : max,
                  priceHistory[0].unitPriceCny,
                ),
              }
            : null,
        latestQuotedAt:
          priceHistory.length > 0 ? priceHistory[priceHistory.length - 1].quotedAt : null,
      },
      suppliers,
      priceHistory,
    });
  }

  async buildAndDispatchReQuote(actor: AccessPayload, input: SourcingWarehouseRequoteInput) {
    const ctx = await this.requireWarehouseActor(actor);
    const product = await this.loadProduct(input.productId);

    const quotesAscending = [...product.quoteHistories].reverse();
    const latestBySupplier = new Map<
      string,
      {
        supplier: WarehouseSupplierView;
        quote: WarehouseQuoteView;
      }
    >();
    for (const raw of quotesAscending) {
      latestBySupplier.set(raw.warehouseSupplier.id, {
        supplier: mapSupplier(raw.warehouseSupplier),
        quote: mapQuote(raw),
      });
    }

    const selected = [...new Set(input.supplierIds)].map((supplierId) => {
      const entry = latestBySupplier.get(supplierId);
      if (!entry) {
        throw new BadRequestException({
          code: 'WAREHOUSE_SUPPLIER_NOT_QUOTED',
          message:
            'Nhà cung cấp được chọn chưa từng báo giá cho sản phẩm này. / 所选供应商未对该产品报过价。',
        });
      }
      return entry;
    });

    const specs = parseNormalizedSpecs(product.canonicalSpecs);
    const imageFileIds = parseStringArray(product.imageFileIds);
    const unit = input.unit ?? product.defaultUnit;
    const generatedAt = new Date();

    const targets = selected.map(({ supplier, quote }) => {
      const message = buildFastReQuoteTemplate({
        productNameZh: product.nameZh,
        productNameVi: product.nameVi,
        supplierNameZh: supplier.legalNameZh,
        quantity: input.quantity,
        unit,
        specs,
        imageCount: imageFileIds.length,
        lastQuote: {
          quotedAt: quote.quotedAt,
          quantity: quote.quantity,
          unit: quote.unit,
          unitPriceCny: quote.unitPriceCny,
          leadTimeDays: quote.leadTimeDays,
        },
      });
      return {
        supplier,
        lastQuote: quote,
        messageZh: message.zh,
        messageVi: message.vi,
      };
    });

    let dispatchedTaskId: string | null = null;
    let dispatchedTeamCode: string | null = null;
    if (input.dispatchToCn) {
      const requestId = input.requestId;
      if (!requestId) {
        throw new BadRequestException({
          code: 'WAREHOUSE_RFQ_REQUIRED',
          message: 'Cần mã RFQ để đẩy tác vụ hỏi lại giá cho đội TQ. / 派单需提供需求单号。',
        });
      }
      const sheet = await this.prisma.sourcingIntakeSheet.findFirst({
        where: { OR: [{ requestId }, { request: { requestNo: requestId } }] },
        select: {
          id: true,
          requestId: true,
          status: true,
          claimedByVnUserId: true,
          normalizedProductNameVi: true,
          normalizedProductNameZh: true,
          normalizedSpecs: true,
          normalizedUnit: true,
          confirmedCategoryId: true,
          targetCnTeamCode: true,
          confirmedCategory: { select: { cnTeamCode: true } },
        },
      });
      if (!sheet) {
        throw new BadRequestException({
          code: 'WAREHOUSE_RFQ_INTAKE_NOT_FOUND',
          message: 'Không tìm thấy phiếu tiếp nhận cho RFQ này. / 未找到该需求单的越南接单表。',
        });
      }
      const teamCode = sheet.targetCnTeamCode ?? sheet.confirmedCategory?.cnTeamCode;
      if (!isCnTeamCode(teamCode))
        throw new BadRequestException({
          code: 'CN_TEAM_REQUIRED',
          message: 'Vui lòng chọn đội tìm nguồn.',
        });
      if (ctx.isCnOnly && !ctx.isCnLead && !ctx.cnTeamCodes.includes(teamCode))
        throw new ForbiddenException('Phiếu nằm ngoài đội phụ trách. / 该任务不属于您的团队。');
      if (!ctx.isCnOnly && !ctx.isVnLead && sheet.claimedByVnUserId !== actor.sub)
        throw new ForbiddenException('Chỉ người phụ trách hoặc trưởng nhóm được chuyển phiếu.');
      if (!['SENT_TO_CN', 'CN_ACCEPTED', 'CN_QUOTED'].includes(sheet.status))
        throw new ConflictException('Phiếu chưa chuyển TQ hoặc đã qua bước nhận báo giá.');
      // A category match alone is not enough to reuse specifications and prices.
      const nameMatches =
        product.nameVi === sheet.normalizedProductNameVi ||
        (product.nameZh && product.nameZh === sheet.normalizedProductNameZh);
      if (
        !nameMatches ||
        sheet.confirmedCategoryId !== product.categoryId ||
        (sheet.normalizedUnit && sheet.normalizedUnit !== product.defaultUnit) ||
        !isDeepStrictEqual(sheet.normalizedSpecs ?? [], product.canonicalSpecs)
      ) {
        throw new BadRequestException({
          code: 'WAREHOUSE_RFQ_PRODUCT_MISMATCH',
          message: 'Sản phẩm hoặc thông số khác phiếu RFQ. / 产品或规格与需求单不符。',
        });
      }
      const task = await this.prisma.$transaction(async (tx) => {
        await lockActiveTeam(tx, teamCode);
        return tx.cnSourcingTask.create({
          data: {
            intakeSheetId: sheet.id,
            requestId: sheet.requestId,
            teamCode,
            taskKind: 'REQUOTE_FAST_TRACK',
            reQuoteContext: {
              productId: product.id,
              quantity: input.quantity,
              unit,
              supplierIds: selected.map(({ supplier }) => supplier.id),
            },
            dispatchedByVnUserId: actor.sub,
            cnResultNotes: input.note ?? null,
          },
          select: { id: true, teamCode: true },
        });
      });
      dispatchedTaskId = task.id;
      dispatchedTeamCode = task.teamCode;
    }

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'sourcing.warehouse.requote',
      entityType: 'WarehouseProductSpec',
      entityId: product.id,
      after: {
        quantity: input.quantity,
        unit,
        supplierIds: selected.map((entry) => entry.supplier.id),
        dispatchedTaskId,
        dispatchedTeamCode,
        generatedAt: generatedAt.toISOString(),
      },
    });

    return {
      productId: product.id,
      productNameZh: product.nameZh,
      productNameVi: product.nameVi,
      quantity: input.quantity,
      unit,
      imageFileIds,
      specificationCount: specs.length,
      dispatchedTaskId,
      dispatchedTeamCode,
      generatedAt,
      targets: targets.map((target) => ({
        supplierId: target.supplier.id,
        supplierNameZh: target.supplier.legalNameZh,
        supplierNameVi: target.supplier.displayNameVi,
        contactWechat: target.supplier.supplierContactWechat,
        source1688Url: target.supplier.source1688Url,
        lastQuote: target.lastQuote,
        messageZh: target.messageZh,
        messageVi: target.messageVi,
      })),
    };
  }

  /**
   * Called (defensively) when a Deal Room offer is accepted for an RFQ-linked
   * room. Appends the finalized price as a new immutable history point; existing
   * rows are never updated or deleted.
   */
  async recordDealRoomFinalPrice(input: {
    roomId: string;
    orderId: string | null;
    requestId: string | null;
    supplierEntityId: string | null;
    supplierName: string | null;
    offerId: string;
    unitPrice: string;
    currency: string;
    quantity: number;
    actorUserId: string | null;
  }): Promise<{ recorded: boolean; quoteHistoryId?: string; reason?: string }> {
    if (!input.requestId) return { recorded: false, reason: 'RFQ_REQUIRED' };

    let unitPriceCny: Prisma.Decimal | null = null;
    let exchangeRateVnd: Prisma.Decimal | null = null;
    if (input.currency === 'CNY') {
      unitPriceCny = new Prisma.Decimal(input.unitPrice);
    } else if (input.currency === 'VND') {
      const rate = await this.prisma.exchangeRate.findFirst({
        where: { baseCode: 'CNY', quoteCode: 'VND', status: 'APPROVED' },
        orderBy: { effectiveAt: 'desc' },
        select: { rate: true },
      });
      if (rate && !rate.rate.equals(0)) {
        exchangeRateVnd = rate.rate;
        unitPriceCny = new Prisma.Decimal(input.unitPrice).div(rate.rate);
      }
    }
    if (!unitPriceCny || unitPriceCny.lessThanOrEqualTo(0)) {
      return { recorded: false, reason: 'NO_CNY_RATE' };
    }

    let warehouseSupplierId: string | null = null;
    if (input.supplierEntityId) {
      const linked = await this.prisma.warehouseSupplier.findUnique({
        where: { supplierId: input.supplierEntityId },
        select: { id: true },
      });
      warehouseSupplierId = linked?.id ?? null;
      if (!warehouseSupplierId) {
        const supplier = await this.prisma.supplier.findUnique({
          where: { id: input.supplierEntityId },
          select: {
            id: true,
            name: true,
            province: true,
            contactName: true,
            contactPhone: true,
            contactWechat: true,
            taxId: true,
          },
        });
        if (supplier) {
          const byCode = supplier.taxId
            ? await this.prisma.warehouseSupplier.findUnique({
                where: { unifiedSocialCreditCode: supplier.taxId },
                select: { id: true },
              })
            : null;
          warehouseSupplierId =
            byCode?.id ??
            (
              await this.prisma.warehouseSupplier.create({
                data: {
                  supplierId: supplier.id,
                  legalNameZh: supplier.name,
                  displayNameVi: supplier.name,
                  unifiedSocialCreditCode: supplier.taxId ?? null,
                  province: supplier.province,
                  contactName: supplier.contactName,
                  contactPhone: supplier.contactPhone,
                  contactWechat: supplier.contactWechat,
                  legalVerificationStatus: 'PENDING',
                },
                select: { id: true },
              })
            ).id;
        }
      }
    }

    if (!warehouseSupplierId && input.supplierName) {
      const existing = await this.prisma.warehouseSupplier.findFirst({
        where: { legalNameZh: input.supplierName },
        select: { id: true },
      });
      warehouseSupplierId =
        existing?.id ??
        (
          await this.prisma.warehouseSupplier.create({
            data: { legalNameZh: input.supplierName, legalVerificationStatus: 'PENDING' },
            select: { id: true },
          })
        ).id;
    }
    if (!warehouseSupplierId) return { recorded: false, reason: 'NO_SUPPLIER' };

    const sheet = await this.prisma.sourcingIntakeSheet.findUnique({
      where: { requestId: input.requestId },
      select: {
        normalizedProductNameVi: true,
        normalizedProductNameZh: true,
        confirmedCategoryId: true,
        normalizedUnit: true,
        normalizedSpecs: true,
      },
    });

    let warehouseProductId: string | null = null;
    const productNameVi = sheet?.normalizedProductNameVi ?? sheet?.normalizedProductNameZh;
    if (productNameVi) {
      const existingProduct = await this.prisma.warehouseProductSpec.findFirst({
        where: {
          ...(sheet?.confirmedCategoryId ? { categoryId: sheet.confirmedCategoryId } : {}),
          OR: [
            { nameVi: productNameVi },
            ...(sheet?.normalizedProductNameZh ? [{ nameZh: sheet.normalizedProductNameZh }] : []),
          ],
        },
        select: { id: true },
      });
      warehouseProductId =
        existingProduct?.id ??
        (
          await this.prisma.warehouseProductSpec.create({
            data: {
              categoryId: sheet?.confirmedCategoryId ?? null,
              nameVi: productNameVi,
              nameZh: sheet?.normalizedProductNameZh ?? null,
              canonicalSpecs: (sheet?.normalizedSpecs ?? []) as Prisma.InputJsonValue,
              defaultUnit: sheet?.normalizedUnit ?? 'Cái',
              searchKeywords: [productNameVi, sheet?.normalizedProductNameZh]
                .filter(Boolean)
                .join(' '),
            },
            select: { id: true },
          })
        ).id;
    }

    if (!warehouseProductId) {
      const latest = await this.prisma.warehouseQuoteHistory.findFirst({
        where: { warehouseSupplierId },
        orderBy: { quotedAt: 'desc' },
        select: { warehouseProductId: true },
      });
      warehouseProductId = latest?.warehouseProductId ?? null;
    }
    if (!warehouseProductId) return { recorded: false, reason: 'NO_PRODUCT' };

    const created = await this.prisma.warehouseQuoteHistory.create({
      data: {
        warehouseSupplierId,
        warehouseProductId,
        rfqId: input.requestId,
        quotedByUserId: input.actorUserId,
        quotedAt: new Date(),
        quantity: input.quantity,
        unit: sheet?.normalizedUnit ?? 'Cái',
        unitPriceCny,
        moq: 1,
        incoterms: 'EXW',
        taxIncluded: false,
        specMatchStatus: 'EXACT_MATCH',
        exchangeRateVnd,
        sourceNote: `DEAL_ROOM_FINAL:${input.roomId}:${input.offerId}`,
      },
      select: { id: true },
    });

    this.logger.log(
      { roomId: input.roomId, offerId: input.offerId, quoteHistoryId: created.id },
      'deal room final price appended to sourcing warehouse',
    );
    return { recorded: true, quoteHistoryId: created.id };
  }

  private async loadProduct(productId: string) {
    const product = await this.prisma.warehouseProductSpec.findUnique({
      where: { id: productId },
      select: PRODUCT_DETAIL_SELECT,
    });
    if (!product) {
      throw new NotFoundException(
        'Không tìm thấy sản phẩm trong kho dữ liệu. / 未找到该数据仓产品。',
      );
    }
    return product;
  }
}
