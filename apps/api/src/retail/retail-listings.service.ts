import { Role } from '@cvc/shared';
import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { SystemSettingsService } from '../settings/system-settings.service';
import type { ListRetailListingsQueryInput } from './retail.dto';
import {
  retailDepositTerms,
  type RetailEconomicsSource,
  retailerUnitEarning,
  retailUnitEconomics,
} from './retail-economics';

// P4.39 — the public-ish retail catalog. Anyone signed in can see the item,
// the sale price and the remaining quantity; the economic breakdown (the
// retailer's cut computed from the lot's D4 parameters) is only returned to
// KYC-verified users (and CVC staff who operate the catalog).
const LISTING_NOT_FOUND = 'Mặt hàng nhận bán không tồn tại hoặc đã ngừng bán.';

const LISTING_INCLUDE = Prisma.validator<Prisma.ResaleListingInclude>()({
  product: {
    select: {
      id: true,
      sku: true,
      name: true,
      spec: true,
      category: { select: { id: true, name: true, slug: true } },
      images: {
        orderBy: { sortIndex: 'asc' as const },
        take: 1,
        select: { sourceUrl: true, fileObject: { select: { s3Key: true } } },
      },
    },
  },
  store: {
    select: { id: true, name: true, code: true, province: true, district: true },
  },
  campaign: {
    select: {
      id: true,
      name: true,
      stage: true,
      status: true,
      currency: true,
      costPrice: true,
      retailPrice: true,
      logisticsCost: true,
      storageCost: true,
      otherCost: true,
      participantShareRate: true,
      retailerShareRate: true,
      cvcFeeRate: true,
      depositRate: true,
      returnAfterDays: true,
      returnBonusRate: true,
    },
  },
});

type ListingWithRelations = Prisma.ResaleListingGetPayload<{ include: typeof LISTING_INCLUDE }>;

interface RetailLimits {
  minQuantity: number;
  maxQuantity: number;
  depositRate: number;
}

@Injectable()
export class RetailListingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SystemSettingsService,
  ) {}

  // GET /retail/listings?q=&category=
  async list(actor: AccessPayload, query: ListRetailListingsQueryInput) {
    const seeEconomics = await this.canSeeEconomics(actor);
    const limits = await this.retailLimits();
    const where: Prisma.ResaleListingWhereInput = {
      isActive: true,
      deletedAt: null,
      quantityRemaining: { gt: 0 },
    };
    if (query.category) {
      where.product = { category: { slug: query.category } };
    }
    if (query.q) {
      where.OR = [
        { title: { contains: query.q } },
        { product: { name: { contains: query.q } } },
        { product: { sku: { contains: query.q } } },
      ];
    }
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.resaleListing.count({ where }),
      this.prisma.resaleListing.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: LISTING_INCLUDE,
      }),
    ]);
    return {
      items: rows.map((row) => this.listingView(row, seeEconomics, limits, false)),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  // GET /retail/listings/:id
  async detail(actor: AccessPayload, listingId: string) {
    const row = await this.prisma.resaleListing.findFirst({
      where: { id: listingId, isActive: true, deletedAt: null },
      include: LISTING_INCLUDE,
    });
    if (!row) throw new NotFoundException(LISTING_NOT_FOUND);
    const seeEconomics = await this.canSeeEconomics(actor);
    const limits = await this.retailLimits();
    return this.listingView(row, seeEconomics, limits, true);
  }

  // ---------------------------------------------------------------- internals

  private async canSeeEconomics(actor: AccessPayload): Promise<boolean> {
    if (actor.role === Role.Admin || actor.role === Role.Sales) return true;
    const approved = await this.prisma.kycSubmission.count({
      where: { userId: actor.sub, status: 'APPROVED' },
    });
    return approved > 0;
  }

  private async retailLimits(): Promise<RetailLimits> {
    const [minQuantity, maxQuantity, depositRate] = await Promise.all([
      this.settings.get<number>('retail.minQuantity'),
      this.settings.get<number>('retail.maxQuantity'),
      this.settings.get<number>('retail.depositRate'),
    ]);
    return {
      minQuantity: minQuantity && minQuantity > 0 ? minQuantity : 1,
      maxQuantity: maxQuantity && maxQuantity > 0 ? maxQuantity : 0,
      depositRate: depositRate && depositRate > 0 ? depositRate : 0,
    };
  }

  private listingView(
    row: ListingWithRelations,
    seeEconomics: boolean,
    limits: RetailLimits,
    detailed: boolean,
  ) {
    const source = this.economicsSource(row.campaign);
    const unit = retailUnitEconomics(source);
    const fallback = row.retailerShareAmount ? this.toNumber(row.retailerShareAmount) : 0;
    const retailerEarning = retailerUnitEarning(source, fallback);
    const deposit = this.depositTerms(row, limits, row.quantityRemaining);
    const maxByListing =
      limits.maxQuantity > 0
        ? Math.min(row.quantityRemaining, limits.maxQuantity)
        : row.quantityRemaining;
    return {
      id: row.id,
      title: row.title,
      product: {
        id: row.product.id,
        sku: row.product.sku,
        name: row.product.name,
        spec: row.product.spec,
        category: row.product.category,
      },
      imageS3Key:
        row.product.images[0]?.fileObject?.s3Key ?? row.product.images[0]?.sourceUrl ?? null,
      store: row.store,
      campaign: row.campaign
        ? { id: row.campaign.id, name: row.campaign.name, stage: row.campaign.stage }
        : null,
      salePrice: this.toNumber(row.salePrice),
      currency: row.currency,
      quantityRemaining: row.quantityRemaining,
      isActive: row.isActive,
      // Only KYC-verified users see money that is not the shelf price.
      economicsLocked: !seeEconomics,
      retailerEarning: seeEconomics ? retailerEarning : null,
      economics: seeEconomics
        ? {
            retailerEarningPerUnit: retailerEarning,
            retailerEarningTotal: retailerEarning * row.quantityRemaining,
            expectedProfitPerUnit: unit?.expectedProfit ?? null,
            cvcSharePerUnit: unit?.cvcShare ?? null,
            participantSharePerUnit: unit?.participantShare ?? null,
            retailerShareRate: source?.retailerShareRate ?? null,
            participantShareRate: source?.participantShareRate ?? null,
            cvcFeeRate: source?.cvcFeeRate ?? null,
            ...(detailed
              ? {
                  costPrice: unit?.costPrice ?? null,
                  logisticsCost: unit?.logisticsCost ?? null,
                  storageCost: unit?.storageCost ?? null,
                  otherCost: unit?.otherCost ?? null,
                  totalCost: unit?.totalCost ?? null,
                }
              : {}),
          }
        : null,
      cooperationTerms: {
        kycRequired: true,
        minQuantity: limits.minQuantity,
        maxQuantity: limits.maxQuantity > 0 ? limits.maxQuantity : null,
        maxQuantityAvailable: maxByListing,
        depositRequired: seeEconomics ? deposit.required : null,
        depositRate: seeEconomics ? deposit.rate : null,
        depositAmountPerUnit: seeEconomics ? Math.round(deposit.base * deposit.rate) : null,
        returnAfterDays: row.campaign?.returnAfterDays ?? null,
        returnBonusRate: row.campaign ? this.toNumber(row.campaign.returnBonusRate) : null,
        note: 'Hàng nhận bán giùm thuộc quyền sở hữu của CVC/người tham gia; điểm bán bảo quản và đối soát theo kỳ. Cần xác minh danh tính (KYC) trước khi đăng ký.',
      },
      canRegister: seeEconomics && row.quantityRemaining > 0,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private economicsSource(
    campaign: ListingWithRelations['campaign'],
  ): RetailEconomicsSource | null {
    if (!campaign) return null;
    return {
      costPrice: this.toNumber(campaign.costPrice),
      retailPrice: this.toNumber(campaign.retailPrice),
      logisticsCost: this.toNumber(campaign.logisticsCost),
      storageCost: this.toNumber(campaign.storageCost),
      otherCost: this.toNumber(campaign.otherCost),
      participantShareRate: this.toNumber(campaign.participantShareRate),
      retailerShareRate: this.toNumber(campaign.retailerShareRate),
      cvcFeeRate: this.toNumber(campaign.cvcFeeRate),
    };
  }

  // Deposit base: the lot's cost price when the listing comes from a campaign,
  // otherwise the shelf price. The campaign's depositRate is the D4 lot
  // parameter; the setting is only a fallback for CVC-owned stock.
  private depositTerms(row: ListingWithRelations, limits: RetailLimits, quantity: number) {
    const rate = row.campaign ? this.toNumber(row.campaign.depositRate) : limits.depositRate;
    const base = row.campaign
      ? this.toNumber(row.campaign.costPrice)
      : this.toNumber(row.salePrice);
    return retailDepositTerms({ base, quantity, rate });
  }

  private toNumber(value: Prisma.Decimal | number | null | undefined): number {
    if (value === null || value === undefined) return 0;
    return value instanceof Prisma.Decimal ? value.toNumber() : value;
  }
}
