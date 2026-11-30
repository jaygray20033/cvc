import {
  CAMPAIGN_ECONOMICS_DISCLAIMER,
  campaignAnalysis,
  CampaignEconomicsError,
  campaignEconomicsForAmount,
  type CampaignEconomicsParams,
  campaignUnitEconomics,
} from '@cvc/shared';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type {
  AddCampaignLinesInput,
  CreateCampaignInput,
  ListCampaignsQueryInput,
  PreviewEconomicsInput,
  UpdateCampaignInput,
} from './campaigns.dto';

// P4.29/P4.30 — campaign lifecycle reads/writes. A campaign is a DRAFT until
// an admin/sales publishes it; only published campaigns are publicly visible.
// Price/economics edits are blocked once anyone has joined (DoD) — other
// edits then require a stage-log entry and a participant notification.
const CAMPAIGN_NOT_FOUND = 'Lô hàng không tồn tại hoặc chưa được công bố.';

// Fields that change the deal for people who already joined. Editing them
// after a join is blocked and needs a separate re-offer process (DoD P4.29).
type CampaignMoneyField =
  | 'costPrice'
  | 'retailPrice'
  | 'logisticsCost'
  | 'storageCost'
  | 'otherCost'
  | 'participantShareRate'
  | 'retailerShareRate'
  | 'cvcFeeRate'
  | 'depositRate'
  | 'returnAfterDays'
  | 'returnBonusRate';

const LOCKED_MONEY_FIELDS: readonly CampaignMoneyField[] = [
  'costPrice',
  'retailPrice',
  'logisticsCost',
  'storageCost',
  'otherCost',
  'participantShareRate',
  'retailerShareRate',
  'cvcFeeRate',
  'depositRate',
  'returnAfterDays',
  'returnBonusRate',
];

const CAMPAIGN_INCLUDE = Prisma.validator<Prisma.CampaignInclude>()({
  lines: { include: { product: { select: { id: true, sku: true, name: true, spec: true } } } },
  risks: { orderBy: { createdAt: 'desc' } },
  surveys: { orderBy: { createdAt: 'desc' } },
  _count: { select: { participations: true } },
});

type CampaignWithRelations = Prisma.CampaignGetPayload<{ include: typeof CAMPAIGN_INCLUDE }>;

// Anything carrying the D4 parameter columns (a full campaign row or a
// submitted admin form) can be turned into shared economics params.
interface EconomicsSource {
  costPrice: Prisma.Decimal | number;
  retailPrice: Prisma.Decimal | number;
  logisticsCost?: Prisma.Decimal | number | null;
  storageCost?: Prisma.Decimal | number | null;
  otherCost?: Prisma.Decimal | number | null;
  participantShareRate: Prisma.Decimal | number;
  retailerShareRate: Prisma.Decimal | number;
  cvcFeeRate: Prisma.Decimal | number;
}

@Injectable()
export class CampaignsService {
  private readonly logger = new Logger(CampaignsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  // ------------------------------------------------------------- admin side

  async create(actor: AccessPayload, input: CreateCampaignInput) {
    await this.assertProductsExist(input.lines ?? []);
    const campaign = await this.prisma.campaign.create({
      data: {
        name: input.name,
        capacity: input.capacity,
        stage: 'REGISTRATION',
        status: 'DRAFT',
        deadline: input.deadline ?? null,
        supplierId: input.supplierId ?? null,
        createdById: actor.sub,
        costPrice: input.costPrice,
        retailPrice: input.retailPrice,
        currency: 'VND',
        participantShareRate: input.participantShareRate,
        retailerShareRate: input.retailerShareRate,
        cvcFeeRate: input.cvcFeeRate,
        logisticsCost: input.logisticsCost,
        storageCost: input.storageCost,
        otherCost: input.otherCost,
        depositRate: input.depositRate,
        returnAfterDays: input.returnAfterDays,
        returnBonusRate: input.returnBonusRate,
        lines: {
          create: (input.lines ?? []).map((line) => ({
            productId: line.productId,
            plannedQty: line.plannedQty,
            unitPrice: line.unitPrice ?? null,
            currency: 'VND',
          })),
        },
        risks: {
          create: (input.risks ?? []).map((risk) => ({
            kind: risk.kind,
            level: risk.level,
            note: risk.note ?? null,
            mitigation: risk.mitigation ?? null,
            recordedById: actor.sub,
          })),
        },
        surveys: {
          create: (input.surveys ?? []).map((survey) => ({
            title: survey.title ?? null,
            payload: (survey.payload as object) ?? null,
            createdById: actor.sub,
          })),
        },
      },
      include: CAMPAIGN_INCLUDE,
    });
    await this.prisma.campaignStageLog.create({
      data: { campaignId: campaign.id, stage: 'REGISTRATION', actorId: actor.sub },
    });
    this.logger.log({ campaignId: campaign.id, actor: actor.sub }, 'campaign created');
    return this.adminView(campaign);
  }

  async update(actor: AccessPayload, campaignId: string, input: UpdateCampaignInput) {
    const campaign = await this.loadCampaign(campaignId);
    const committed = await this.committedUnits(campaignId);
    const joined = campaign._count.participations > 0;

    const moneyChanges = LOCKED_MONEY_FIELDS.filter(
      (field) => input[field] !== undefined && !this.sameDecimal(campaign[field], input[field]),
    );
    if (joined && moneyChanges.length > 0) {
      throw new ConflictException({
        code: 'CAMPAIGN_TERMS_LOCKED',
        message:
          'Đã có người tham gia lô; không thể sửa giá/tham số kinh tế. Cần quy trình chào lại riêng.',
        details: { fields: moneyChanges },
      });
    }
    if (
      input.capacity !== undefined &&
      input.capacity !== campaign.capacity &&
      input.capacity < committed
    ) {
      throw new ConflictException({
        code: 'CAPACITY_BELOW_COMMITTED',
        message: `Sức chứa không thể thấp hơn số đơn vị đã có người mua (${committed}).`,
      });
    }

    const risks = input.risks
      ? {
          deleteMany: {},
          create: input.risks.map((risk) => ({
            kind: risk.kind,
            level: risk.level,
            note: risk.note ?? null,
            mitigation: risk.mitigation ?? null,
            recordedById: actor.sub,
          })),
        }
      : undefined;

    const updated = await this.prisma.campaign.update({
      where: { id: campaignId },
      data: {
        name: input.name,
        capacity: input.capacity,
        deadline: input.deadline,
        supplierId: input.supplierId,
        costPrice: input.costPrice,
        retailPrice: input.retailPrice,
        participantShareRate: input.participantShareRate,
        retailerShareRate: input.retailerShareRate,
        cvcFeeRate: input.cvcFeeRate,
        logisticsCost: input.logisticsCost,
        storageCost: input.storageCost,
        otherCost: input.otherCost,
        depositRate: input.depositRate,
        returnAfterDays: input.returnAfterDays,
        returnBonusRate: input.returnBonusRate,
        risks,
      },
      include: CAMPAIGN_INCLUDE,
    });

    if (joined) {
      // Any post-join edit must be recorded and announced to participants.
      await this.prisma.campaignStageLog.create({
        data: {
          campaignId,
          stage: campaign.stage,
          actorId: actor.sub,
          note: `Cập nhật thông tin lô: ${
            Object.keys(input)
              .filter((key) => input[key as keyof UpdateCampaignInput] !== undefined)
              .join(', ') || 'không có trường nào'
          }.`,
        },
      });
      await this.notifyParticipants(campaignId, 'campaign.updated', {
        campaignId,
        campaignName: updated.name,
      });
    }
    this.logger.log({ campaignId, actor: actor.sub, joined }, 'campaign updated');
    return this.adminView(updated);
  }

  async addLines(actor: AccessPayload, campaignId: string, input: AddCampaignLinesInput) {
    const campaign = await this.loadCampaign(campaignId);
    await this.assertProductsExist(input.lines);
    if (campaign._count.participations > 0) {
      throw new ConflictException({
        code: 'CAMPAIGN_TERMS_LOCKED',
        message: 'Đã có người tham gia lô; không thể thay đổi danh sách hàng.',
      });
    }
    for (const line of input.lines) {
      await this.prisma.campaignLine.upsert({
        where: { campaignId_productId: { campaignId, productId: line.productId } },
        update: { plannedQty: line.plannedQty, unitPrice: line.unitPrice ?? null },
        create: {
          campaignId,
          productId: line.productId,
          plannedQty: line.plannedQty,
          unitPrice: line.unitPrice ?? null,
          currency: 'VND',
        },
      });
    }
    this.logger.log(
      { campaignId, actor: actor.sub, count: input.lines.length },
      'campaign lines upserted',
    );
    return this.adminView(await this.loadCampaign(campaignId));
  }

  async publish(actor: AccessPayload, campaignId: string) {
    const campaign = await this.loadCampaign(campaignId);
    if (campaign.status !== 'DRAFT') {
      throw new ConflictException({
        code: 'CAMPAIGN_NOT_DRAFT',
        message: `Chỉ lô ở trạng thái nháp mới công bố được (hiện tại: ${campaign.status}).`,
      });
    }
    if (campaign.lines.length === 0) {
      throw new ConflictException({
        code: 'CAMPAIGN_LINES_REQUIRED',
        message: 'Lô cần ít nhất một mặt hàng trước khi công bố.',
      });
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.campaign.updateMany({
        where: { id: campaignId, status: 'DRAFT' },
        data: { status: 'ACTIVE' },
      });
      if (row.count === 0) {
        throw new ConflictException({
          code: 'CAMPAIGN_NOT_DRAFT',
          message: 'Lô vừa được cập nhật trạng thái, vui lòng tải lại.',
        });
      }
      await tx.campaignStageLog.create({
        data: {
          campaignId,
          stage: campaign.stage,
          actorId: actor.sub,
          note: 'Công bố lô hàng công khai.',
        },
      });
      return tx.campaign.findUniqueOrThrow({
        where: { id: campaignId },
        include: CAMPAIGN_INCLUDE,
      });
    });
    this.logger.log({ campaignId, actor: actor.sub }, 'campaign published');
    return this.adminView(updated);
  }

  // P4.30 — preview economics for the admin form, nothing is persisted.
  preview(input: PreviewEconomicsInput) {
    const params = this.toParams(input);
    return this.economicsView(params, input.amount, input.capacity);
  }

  // ----------------------------------------------------------- public side

  async listPublic(query: ListCampaignsQueryInput) {
    const where: Prisma.CampaignWhereInput = {
      status: 'ACTIVE',
      deletedAt: null,
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.campaign.count({ where }),
      this.prisma.campaign.findMany({
        where,
        orderBy: [{ deadline: 'asc' }, { createdAt: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: {
          lines: { select: { productId: true } },
          _count: { select: { participations: true } },
        },
      }),
    ]);
    const committedByCampaign = await this.committedMap(rows.map((row) => row.id));
    return {
      items: rows.map((row) => ({
        id: row.id,
        name: row.name,
        stage: row.stage,
        capacity: row.capacity,
        committed: committedByCampaign.get(row.id) ?? 0,
        remaining: row.capacity - (committedByCampaign.get(row.id) ?? 0),
        deadline: row.deadline,
        retailPrice: row.retailPrice,
        currency: row.currency,
        lineCount: row.lines.length,
        participantCount: row._count.participations,
      })),
      page: query.page,
      limit: query.limit,
      total,
    };
  }

  async detailPublic(campaignId: string) {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id: campaignId, status: { in: ['ACTIVE', 'CLOSED'] }, deletedAt: null },
      include: CAMPAIGN_INCLUDE,
    });
    if (!campaign) throw new NotFoundException(CAMPAIGN_NOT_FOUND);
    const committed = await this.committedUnits(campaignId);
    return this.publicView(campaign, committed);
  }

  // GET /campaigns/:id/economics — per-campaign breakdown (D4) + warnings.
  async economicsPublic(campaignId: string) {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id: campaignId, status: { in: ['ACTIVE', 'CLOSED'] }, deletedAt: null },
      include: { risks: { where: { level: { in: ['MEDIUM', 'HIGH'] } } } },
    });
    if (!campaign) throw new NotFoundException(CAMPAIGN_NOT_FOUND);
    const committed = await this.committedUnits(campaignId);
    const analysis = this.analysisView(this.toParams(campaign), campaign.capacity);
    return {
      campaignId,
      ...analysis,
      riskWarnings: campaign.risks.map((risk) => ({
        kind: risk.kind,
        level: risk.level,
        note: risk.note,
      })),
      remaining: campaign.capacity - committed,
    };
  }

  // --------------------------------------------------------------- helpers

  private economicsView(params: CampaignEconomicsParams, amount?: number, capacity?: number) {
    const unit = this.unitView(params);
    return {
      unit,
      amount: amount !== undefined ? this.amountView(params, amount) : undefined,
      analysis: capacity !== undefined ? this.analysisView(params, capacity) : undefined,
      disclaimer: CAMPAIGN_ECONOMICS_DISCLAIMER,
    };
  }

  private unitView(params: CampaignEconomicsParams) {
    try {
      return campaignUnitEconomics(params);
    } catch (error) {
      throw this.economicsError(error);
    }
  }

  private amountView(params: CampaignEconomicsParams, amount: number) {
    try {
      return campaignEconomicsForAmount(params, amount);
    } catch (error) {
      throw this.economicsError(error);
    }
  }

  private analysisView(params: CampaignEconomicsParams, capacity: number) {
    try {
      return campaignAnalysis(params, capacity);
    } catch (error) {
      throw this.economicsError(error);
    }
  }

  private economicsError(error: unknown): BadRequestException {
    if (error instanceof CampaignEconomicsError) {
      return new BadRequestException({ code: error.code, message: error.message });
    }
    throw error;
  }

  private toParams(source: EconomicsSource): CampaignEconomicsParams {
    return {
      costPrice: this.toNumber(source.costPrice),
      retailPrice: this.toNumber(source.retailPrice),
      logisticsCost: this.toNumber(source.logisticsCost ?? 0),
      storageCost: this.toNumber(source.storageCost ?? 0),
      otherCost: this.toNumber(source.otherCost ?? 0),
      participantShareRate: this.toNumber(source.participantShareRate),
      retailerShareRate: this.toNumber(source.retailerShareRate),
      cvcFeeRate: this.toNumber(source.cvcFeeRate),
    };
  }

  private toNumber(value: Prisma.Decimal | number | null | undefined): number {
    if (value === null || value === undefined) return 0;
    return value instanceof Prisma.Decimal ? value.toNumber() : value;
  }

  private sameDecimal(current: Prisma.Decimal | number | null, next: unknown): boolean {
    if (next === undefined) return true;
    return this.toNumber(current) === this.toNumber(next as number);
  }

  private async committedUnits(campaignId: string): Promise<number> {
    const result = await this.prisma.participation.aggregate({
      where: { campaignId, status: { not: 'CANCELLED' } },
      _sum: { unitsBought: true },
    });
    return result._sum.unitsBought ?? 0;
  }

  private async committedMap(campaignIds: string[]): Promise<Map<string, number>> {
    const rows = await this.prisma.participation.groupBy({
      by: ['campaignId'],
      where: { campaignId: { in: campaignIds }, status: { not: 'CANCELLED' } },
      _sum: { unitsBought: true },
    });
    return new Map(rows.map((row) => [row.campaignId, row._sum.unitsBought ?? 0]));
  }

  private async assertProductsExist(lines: { productId: string }[]): Promise<void> {
    const ids = [...new Set(lines.map((line) => line.productId))];
    if (ids.length === 0) return;
    const products = await this.prisma.product.findMany({
      where: { id: { in: ids }, deletedAt: null },
      select: { id: true },
    });
    if (products.length !== ids.length) {
      throw new BadRequestException({
        code: 'PRODUCT_NOT_FOUND',
        message: 'Một số sản phẩm không tồn tại hoặc đã bị ẩn.',
      });
    }
  }

  private async loadCampaign(campaignId: string): Promise<CampaignWithRelations> {
    const campaign = await this.prisma.campaign.findUnique({
      where: { id: campaignId },
      include: CAMPAIGN_INCLUDE,
    });
    if (!campaign) throw new NotFoundException('Lô hàng không tồn tại.');
    return campaign;
  }

  private async notifyParticipants(
    campaignId: string,
    event: string,
    data: Record<string, unknown>,
  ): Promise<void> {
    const participations = await this.prisma.participation.findMany({
      where: { campaignId, status: { not: 'CANCELLED' } },
      select: { userId: true },
    });
    for (const row of participations) {
      await this.notifications.emit(event, row.userId, { campaignId, ...data });
    }
  }

  private adminView(campaign: CampaignWithRelations) {
    return {
      id: campaign.id,
      name: campaign.name,
      status: campaign.status,
      stage: campaign.stage,
      capacity: campaign.capacity,
      deadline: campaign.deadline,
      supplierId: campaign.supplierId,
      economics: {
        costPrice: campaign.costPrice,
        retailPrice: campaign.retailPrice,
        currency: campaign.currency,
        participantShareRate: campaign.participantShareRate,
        retailerShareRate: campaign.retailerShareRate,
        cvcFeeRate: campaign.cvcFeeRate,
        logisticsCost: campaign.logisticsCost,
        storageCost: campaign.storageCost,
        otherCost: campaign.otherCost,
        depositRate: campaign.depositRate,
        returnAfterDays: campaign.returnAfterDays,
        returnBonusRate: campaign.returnBonusRate,
      },
      lines: campaign.lines.map((line) => ({
        id: line.id,
        productId: line.productId,
        sku: line.product.sku,
        name: line.product.name,
        plannedQty: line.plannedQty,
        unitPrice: line.unitPrice,
        currency: line.currency,
      })),
      risks: campaign.risks,
      surveys: campaign.surveys,
      participantCount: campaign._count.participations,
      createdAt: campaign.createdAt,
      updatedAt: campaign.updatedAt,
    };
  }

  private publicView(campaign: CampaignWithRelations, committed: number) {
    const params = this.toParams(campaign);
    const analysis = this.analysisView(params, campaign.capacity);
    return {
      id: campaign.id,
      name: campaign.name,
      status: campaign.status,
      stage: campaign.stage,
      capacity: campaign.capacity,
      committed,
      remaining: campaign.capacity - committed,
      deadline: campaign.deadline,
      lines: campaign.lines.map((line) => ({
        productId: line.productId,
        sku: line.product.sku,
        name: line.product.name,
        spec: line.product.spec,
        plannedQty: line.plannedQty,
        unitPrice: line.unitPrice ?? campaign.retailPrice,
        currency: line.currency,
      })),
      unitEconomics: this.unitView(params),
      economics: analysis,
      risks: campaign.risks.map((risk) => ({
        kind: risk.kind,
        level: risk.level,
        note: risk.note,
        mitigation: risk.mitigation,
      })),
      participantCount: campaign._count.participations,
    };
  }
}
