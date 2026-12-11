import {
  CAMPAIGN_ECONOMICS_DISCLAIMER,
  campaignAnalysis,
  CampaignEconomicsError,
  campaignEconomicsForAmount,
  type CampaignEconomicsParams,
  campaignUnitEconomics,
  holdsParticipationCapacity,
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
import { SystemSettingsService } from '../settings/system-settings.service';
import type {
  AddCampaignLinesInput,
  AdminCampaignQueryInput,
  CreateCampaignInput,
  JoinCampaignInput,
  ListCampaignsQueryInput,
  PreviewEconomicsInput,
  QuoteCampaignInput,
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
  lines: {
    include: {
      product: {
        select: {
          id: true,
          sku: true,
          name: true,
          spec: true,
          images: {
            select: {
              alt: true,
              sourceUrl: true,
              sortIndex: true,
              fileObject: { select: { s3Key: true } },
            },
            orderBy: { sortIndex: 'asc' },
            take: 1,
          },
        },
      },
    },
  },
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

// P4.31 — what a join needs from the campaign row.
interface CampaignGate {
  status: string;
  stage: string;
  deadline: Date | null;
  capacity: number;
  costPrice: Prisma.Decimal | number;
}

interface ParticipantLimits {
  minUnits: number;
  maxUnits: number | null;
}

interface UnitPlan {
  currency: 'VND';
  unitPrice: number;
  amount: number;
  requestedUnits: number;
  units: number;
  amountPayable: number;
  leftover: number;
}

@Injectable()
export class CampaignsService {
  private readonly logger = new Logger(CampaignsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly settings: SystemSettingsService,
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
    // A sold-out lot stays listed, with registrationOpen false (P4.31).
    const where: Prisma.CampaignWhereInput = {
      status:
        query.status === 'ACTIVE' || query.status === 'CLOSED'
          ? query.status
          : { in: ['ACTIVE', 'CLOSED'] },
      deletedAt: null,
    };
    const limits = await this.participantLimits();
    const rows = await this.prisma.campaign.findMany({
      where,
      orderBy:
        query.sort === 'created_desc'
          ? [{ createdAt: 'desc' }]
          : [{ deadline: 'asc' }, { createdAt: 'desc' }],
      include: {
        lines: {
          select: {
            productId: true,
            product: {
              select: {
                images: {
                  select: {
                    alt: true,
                    sourceUrl: true,
                    sortIndex: true,
                    fileObject: { select: { s3Key: true } },
                  },
                  orderBy: { sortIndex: 'asc' },
                  take: 1,
                },
              },
            },
          },
        },
        _count: { select: { participations: true } },
      },
    });
    const committedByCampaign = await this.committedMap(rows.map((row) => row.id));
    const nowMs = Date.now();
    let mapped = rows.map((row) => {
      const committed = committedByCampaign.get(row.id) ?? 0;
      const remaining = Math.max(0, row.capacity - committed);
      const costPriceNum = this.toNumber(row.costPrice);
      const isFull = remaining <= 0;
      const isExpired = Boolean(row.deadline && row.deadline.getTime() <= nowMs);
      const registrationOpen = this.registrationOpen(row) && !isFull;
      const coverS3Key =
        row.lines.find((l) => l.product.images.length > 0)?.product.images[0]?.fileObject?.s3Key ??
        row.lines.find((l) => l.product.images.length > 0)?.product.images[0]?.sourceUrl ??
        null;
      const progressPercent =
        row.capacity > 0 ? Math.min(100, Math.round((committed / row.capacity) * 100)) : 0;

      return {
        id: row.id,
        name: row.name,
        status: row.status,
        stage: row.stage,
        capacity: row.capacity,
        committed,
        remaining,
        registrationOpen,
        isFull,
        isExpired,
        progressPercent,
        deadline: row.deadline,
        costPrice: costPriceNum,
        retailPrice: row.retailPrice,
        minUnits: limits.minUnits,
        minEntryAmount: limits.minUnits * costPriceNum,
        coverS3Key,
        currency: row.currency,
        lineCount: row.lines.length,
        participantCount: row._count.participations,
      };
    });

    if (query.status === 'OPEN') {
      mapped = mapped.filter((item) => item.registrationOpen);
    } else if (query.status === 'FULL') {
      mapped = mapped.filter((item) => item.isFull);
    } else if (query.status === 'EXPIRED') {
      mapped = mapped.filter((item) => item.isExpired);
    }

    if (query.sort === 'progress_desc') {
      mapped = [...mapped].sort((a, b) => b.progressPercent - a.progressPercent);
    } else if (query.sort === 'min_entry_asc') {
      mapped = [...mapped].sort((a, b) => a.minEntryAmount - b.minEntryAmount);
    }

    const total = mapped.length;
    const start = (query.page - 1) * query.limit;
    return {
      items: mapped.slice(start, start + query.limit),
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

  // ------------------------------------------------------ P4.31 quote / join

  // Advisory only: money in -> whole units out, nothing is reserved.
  async quote(campaignId: string, input: QuoteCampaignInput) {
    const campaign = await this.loadGate(campaignId);
    const limits = await this.participantLimits();
    const plan = this.planUnits(campaign, input.amount, limits);
    const remaining = campaign.capacity - (await this.committedUnits(campaignId));
    return {
      campaignId,
      ...plan,
      remaining,
      minUnits: limits.minUnits,
      maxUnits: limits.maxUnits,
      canJoin: this.registrationOpen(campaign) && plan.units <= remaining,
    };
  }

  // Units come from the money sent; the lot may close or be taken while the
  // request is in flight, so all gating runs inside the locked transaction.
  async join(actor: AccessPayload, campaignId: string, input: JoinCampaignInput) {
    const campaign = await this.loadGate(campaignId);
    const limits = await this.participantLimits();

    const joined = await this.prisma.$transaction(async (tx) => {
      await this.lockCampaign(tx, campaignId);
      const locked = await tx.campaign.findUniqueOrThrow({ where: { id: campaignId } });
      const plan = this.planUnits(locked, input.amount, limits);

      const sum = await tx.participation.aggregate({
        where: { campaignId, status: { notIn: ['CANCELLED', 'EXPIRED'] } },
        _sum: { unitsBought: true },
      });
      const committed = sum._sum.unitsBought ?? 0;
      const remaining = locked.capacity - committed;
      if (remaining <= 0) {
        throw new ConflictException({
          code: 'CAPACITY_EXCEEDED',
          message: 'Lô đã kín sức chứa.',
          details: { requested: plan.units, remaining },
        });
      }
      this.assertRegistrationOpen(locked);
      if (plan.units > remaining) {
        throw new ConflictException({
          code: 'CAPACITY_EXCEEDED',
          message: `Lô chỉ còn ${remaining} đơn vị, không đủ ${plan.units} đơn vị bạn đăng ký.`,
          details: { requested: plan.units, remaining },
        });
      }

      const existing = await tx.participation.findUnique({
        where: { campaignId_userId: { campaignId, userId: actor.sub } },
      });
      if (existing && holdsParticipationCapacity(existing.status)) {
        throw new ConflictException({
          code: 'ALREADY_JOINED',
          message: 'Bạn đã đăng ký lô này rồi.',
          details: { participationId: existing.id },
        });
      }

      const fields = {
        unitsBought: plan.units,
        amountPaid: 0,
        currency: 'VND',
        status: 'PENDING_SIGN' as const,
        signedAt: null,
        payDueAt: null,
        paidAt: null,
        expiredAt: null,
        allowanceReleasedAt: null,
        note: input.note ?? null,
      };
      const participation = existing
        ? await tx.participation.update({ where: { id: existing.id }, data: fields })
        : await tx.participation.create({
            data: { campaignId, userId: actor.sub, ...fields },
            select: { id: true, status: true },
          });

      const closed = committed + plan.units >= locked.capacity;
      if (closed) {
        await tx.campaign.update({ where: { id: campaignId }, data: { status: 'CLOSED' } });
      }
      await tx.campaignStageLog.create({
        data: {
          campaignId,
          stage: locked.stage,
          actorId: actor.sub,
          note: `Tham gia lô: ${plan.units} đơn vị / ${plan.amountPayable} VND${
            closed ? '. Đủ sức chứa — đóng đăng ký.' : ''
          }`,
        },
      });
      return { participation, plan, closed, remainingAfter: remaining - plan.units };
    });
    const { plan } = joined;

    await this.notifications.emit('participation.created', actor.sub, {
      campaignId,
      campaignName: campaign.name,
      units: plan.units,
      amountPayable: plan.amountPayable,
    });
    if (joined.closed) {
      await this.notifyParticipants(campaignId, 'campaign.registration_closed', {
        campaignId,
        campaignName: campaign.name,
      });
    }
    this.logger.log(
      { campaignId, actor: actor.sub, units: plan.units, closed: joined.closed },
      'campaign joined',
    );
    return {
      campaignId,
      participationId: joined.participation.id,
      status: joined.participation.status,
      ...plan,
      remainingAfter: joined.remainingAfter,
      registrationClosed: joined.closed,
    };
  }

  // --------------------------------------------------------------- helpers

  // Money buys whole units only (demo estimatePurchase) — never a fraction and
  // never the whole container.
  private planUnits(campaign: CampaignGate, amount: number, limits: ParticipantLimits): UnitPlan {
    const unitPrice = this.toNumber(campaign.costPrice);
    if (unitPrice <= 0) {
      throw new BadRequestException({
        code: 'CAMPAIGN_PRICE_INVALID',
        message: 'Giá vốn của lô chưa hợp lệ.',
      });
    }
    const requestedUnits = Math.floor(amount / unitPrice);
    if (requestedUnits === 0) {
      throw new BadRequestException({
        code: 'AMOUNT_BELOW_ONE_UNIT',
        message: `Số tiền chưa đủ mua 1 đơn vị (giá vốn ${unitPrice} VND).`,
        details: { unitPrice, requested: amount },
      });
    }
    const units =
      limits.maxUnits === null ? requestedUnits : Math.min(requestedUnits, limits.maxUnits);
    if (units < limits.minUnits) {
      throw new BadRequestException({
        code: 'UNITS_BELOW_MIN',
        message: `Mỗi người phải đăng ký tối thiểu ${limits.minUnits} đơn vị.`,
        details: { units, minUnits: limits.minUnits },
      });
    }
    return {
      currency: 'VND',
      unitPrice,
      amount,
      requestedUnits,
      units,
      amountPayable: units * unitPrice,
      leftover: amount - units * unitPrice,
    };
  }

  private registrationOpen(campaign: CampaignGate): boolean {
    if (campaign.status !== 'ACTIVE' || campaign.stage !== 'REGISTRATION') return false;
    return campaign.deadline === null || campaign.deadline.getTime() > Date.now();
  }

  private assertRegistrationOpen(campaign: CampaignGate): void {
    if (this.registrationOpen(campaign)) return;
    throw new ConflictException({
      code: 'REGISTRATION_CLOSED',
      message: 'Lô này đã đóng đăng ký.',
      details: { status: campaign.status, stage: campaign.stage, deadline: campaign.deadline },
    });
  }

  // The row lock serializes joins per campaign, so two buyers cannot both take
  // the last units (P4.31 DoD). The DB capacity trigger stays as a backstop.
  private async lockCampaign(tx: Prisma.TransactionClient, campaignId: string): Promise<void> {
    await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM campaigns WHERE id = ${campaignId} AND deletedAt IS NULL FOR UPDATE
    `;
  }

  private async participantLimits(): Promise<ParticipantLimits> {
    const [minUnits, maxUnits] = await Promise.all([
      this.settings.get<number>('campaigns.minUnitsPerParticipant'),
      this.settings.get<number>('campaigns.maxUnitsPerParticipant'),
    ]);
    return {
      minUnits: minUnits && minUnits > 0 ? minUnits : 1,
      // 0 means no per-person cap.
      maxUnits: maxUnits && maxUnits > 0 ? maxUnits : null,
    };
  }

  private async loadGate(campaignId: string): Promise<CampaignGate & { name: string }> {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id: campaignId, status: { in: ['ACTIVE', 'CLOSED'] }, deletedAt: null },
      select: {
        name: true,
        status: true,
        stage: true,
        deadline: true,
        capacity: true,
        costPrice: true,
      },
    });
    if (!campaign) throw new NotFoundException(CAMPAIGN_NOT_FOUND);
    return campaign;
  }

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
      where: { campaignId, status: { notIn: ['CANCELLED', 'EXPIRED'] } },
      _sum: { unitsBought: true },
    });
    return result._sum.unitsBought ?? 0;
  }

  private async committedMap(campaignIds: string[]): Promise<Map<string, number>> {
    const rows = await this.prisma.participation.groupBy({
      by: ['campaignId'],
      where: { campaignId: { in: campaignIds }, status: { notIn: ['CANCELLED', 'EXPIRED'] } },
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

  async listAdmin(actor: AccessPayload, query: AdminCampaignQueryInput) {
    const where: Prisma.CampaignWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.stage ? { stage: query.stage } : {}),
      ...(query.q ? { name: { contains: query.q } } : {}),
      // F47 DoD: sales only sees campaigns created/owned by themselves
      ...(actor.role === 'sales' ? { createdById: actor.sub } : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.campaign.count({ where }),
      this.prisma.campaign.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: {
          ...CAMPAIGN_INCLUDE,
          supplier: { select: { id: true, name: true } },
        },
      }),
    ]);

    const ids = rows.map((r) => r.id);
    const partRows =
      ids.length > 0
        ? await this.prisma.participation.findMany({
            where: { campaignId: { in: ids } },
            select: { campaignId: true, status: true, unitsBought: true, amountPaid: true },
          })
        : [];
    const committedByCamp = new Map<string, number>();
    const paidAmountByCamp = new Map<string, Prisma.Decimal>();
    for (const p of partRows) {
      if (holdsParticipationCapacity(p.status)) {
        committedByCamp.set(p.campaignId, (committedByCamp.get(p.campaignId) ?? 0) + p.unitsBought);
      }
      if (['PAID', 'CONFIRMED', 'COMPLETED'].includes(p.status)) {
        const cur = paidAmountByCamp.get(p.campaignId) ?? new Prisma.Decimal(0);
        paidAmountByCamp.set(p.campaignId, cur.add(p.amountPaid));
      }
    }

    return {
      items: rows.map((row) => ({
        ...this.adminView(row),
        supplier: row.supplier ?? null,
        createdById: row.createdById,
        committed: committedByCamp.get(row.id) ?? 0,
        paidAmount: (paidAmountByCamp.get(row.id) ?? new Prisma.Decimal(0)).toFixed(0),
      })),
      page: query.page,
      limit: query.limit,
      total,
    };
  }

  async getAdminDetail(actor: AccessPayload, id: string) {
    const row = await this.prisma.campaign.findUnique({
      where: { id },
      include: {
        ...CAMPAIGN_INCLUDE,
        supplier: { select: { id: true, name: true } },
        stageLogs: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!row) throw new NotFoundException('Lô hàng không tồn tại.');
    if (actor.role === 'sales' && row.createdById !== actor.sub) {
      throw new NotFoundException('Lô hàng không tồn tại.');
    }
    const partRows = await this.prisma.participation.findMany({
      where: { campaignId: id },
      select: { status: true, unitsBought: true, amountPaid: true },
    });
    let committed = 0;
    let paidUnits = 0;
    let paidAmount = new Prisma.Decimal(0);
    for (const p of partRows) {
      if (holdsParticipationCapacity(p.status)) committed += p.unitsBought;
      if (['PAID', 'CONFIRMED', 'COMPLETED'].includes(p.status)) {
        paidUnits += p.unitsBought;
        paidAmount = paidAmount.add(p.amountPaid);
      }
    }
    return {
      ...this.adminView(row),
      supplier: row.supplier ?? null,
      createdById: row.createdById,
      committed,
      paidUnits,
      paidAmount: paidAmount.toFixed(0),
      stageLogs: row.stageLogs,
    };
  }

  private publicView(campaign: CampaignWithRelations, committed: number) {
    const params = this.toParams(campaign);
    const analysis = this.analysisView(params, campaign.capacity);
    const remaining = Math.max(0, campaign.capacity - committed);
    const coverS3Key =
      campaign.lines.find((line) => line.product.images.length > 0)?.product.images[0]?.fileObject
        ?.s3Key ??
      campaign.lines.find((line) => line.product.images.length > 0)?.product.images[0]?.sourceUrl ??
      null;
    return {
      id: campaign.id,
      name: campaign.name,
      status: campaign.status,
      stage: campaign.stage,
      capacity: campaign.capacity,
      committed,
      remaining,
      registrationOpen: this.registrationOpen(campaign) && remaining > 0,
      deadline: campaign.deadline,
      coverS3Key,
      returnAfterDays: campaign.returnAfterDays,
      returnBonusRate: this.toNumber(campaign.returnBonusRate),
      depositRate: this.toNumber(campaign.depositRate),
      participantShareRate: this.toNumber(campaign.participantShareRate),
      retailerShareRate: this.toNumber(campaign.retailerShareRate),
      cvcFeeRate: this.toNumber(campaign.cvcFeeRate),
      lines: campaign.lines.map((line) => ({
        productId: line.productId,
        sku: line.product.sku,
        name: line.product.name,
        spec: line.product.spec,
        imageS3Key:
          line.product.images[0]?.fileObject?.s3Key ?? line.product.images[0]?.sourceUrl ?? null,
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
      surveys: campaign.surveys.map((survey) => ({
        id: survey.id,
        title: survey.title,
        payload: survey.payload,
        createdAt: survey.createdAt,
      })),
      participantCount: campaign._count.participations,
    };
  }
}
