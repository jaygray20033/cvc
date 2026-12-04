import { randomBytes } from 'node:crypto';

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
import { ConservationService } from '../common/ledger/conservation.service';
import { type LedgerLine, LedgerService } from '../common/ledger/ledger.service';
import { FILE_MIME_TYPES } from '../files/files.dto';
import { FilesService } from '../files/files.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SystemSettingsService } from '../settings/system-settings.service';
import type {
  ActiveFxRateQueryInput,
  ApproveFxRateInput,
  CreateFxSettlementInput,
  FxReconciliationChecklistInput,
  ListFxRatesInput,
  ListFxSettlementsInput,
  ProposeFxRateInput,
  ReconcileFxSettlementInput,
  RejectFxRateInput,
  RejectFxSettlementInput,
} from './fx.dto';

const ALLOWED_VOUCHER_MIMES = new Set<string>(FILE_MIME_TYPES);

const SETTLEMENT_INCLUDE = Prisma.validator<Prisma.InternationalSettlementInclude>()({
  exchangeRate: true,
  files: {
    orderBy: { createdAt: 'asc' },
    include: {
      fileObject: { select: { id: true, status: true, scanStatus: true, thumbnailKey: true } },
    },
  },
});

type SettlementWithRelations = Prisma.InternationalSettlementGetPayload<{
  include: typeof SETTLEMENT_INCLUDE;
}>;

// P5.14 — Manual international / CNY settlements & two-person approved exchange rates (D6/D13).
// Cross-border transfers happen outside CVC; the platform stores immutable voucher images/PDFs,
// an approved locked ExchangeRate (who entered & when, who approved & when), amounts in both
// currencies + fees, manual reconciliation checklist, and balanced double-entry postings in
// EACH currency independently.
@Injectable()
export class FxService {
  private readonly logger = new Logger(FxService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly conservation: ConservationService,
    private readonly files: FilesService,
    private readonly settings: SystemSettingsService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  // ---- Exchange rates (manual entry + two-person approval) ----

  async proposeRate(actor: AccessPayload, input: ProposeFxRateInput) {
    const now = new Date();
    const effectiveAt = input.effectiveAt ?? now;
    const rate = new Prisma.Decimal(input.rate);

    let created;
    try {
      created = await this.prisma.exchangeRate.create({
        data: {
          baseCode: input.baseCode,
          quoteCode: input.quoteCode,
          rate,
          effectiveAt,
          source: 'MANUAL',
          status: 'PENDING',
          createdById: actor.sub,
          enteredAt: now,
          note: input.note ?? null,
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw this.conflict(
          'DUPLICATE_FX_EFFECTIVE_TIME',
          'Đã tồn tại bản ghi tỷ giá cho cặp tiền này tại cùng thời điểm hiệu lực.',
        );
      }
      throw error;
    }

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'fx.rate.proposed',
      entityType: 'exchange_rate',
      entityId: created.id,
      after: {
        baseCode: created.baseCode,
        quoteCode: created.quoteCode,
        rate: created.rate.toString(),
        effectiveAt: created.effectiveAt.toISOString(),
        status: created.status,
      },
    });

    await this.notifyFinanceAdmins(
      'fx.rate_pending_approval',
      {
        rateId: created.id,
        baseCode: created.baseCode,
        quoteCode: created.quoteCode,
        rate: created.rate.toString(),
        effectiveAt: created.effectiveAt.toISOString(),
      },
      actor.sub,
    );

    return this.rateView(created);
  }

  async approveRate(actor: AccessPayload, rateId: string, input: ApproveFxRateInput) {
    const row = await this.prisma.exchangeRate.findUnique({ where: { id: rateId } });
    if (!row) throw new NotFoundException('Tỷ giá không tồn tại.');
    if (row.status !== 'PENDING') {
      throw this.conflict('INVALID_FX_RATE_STATE', 'Chỉ duyệt được tỷ giá đang chờ duyệt.');
    }
    if (row.createdById && row.createdById === actor.sub) {
      throw this.conflict(
        'FX_RATE_SECOND_APPROVER_REQUIRED',
        'Người duyệt tỷ giá chốt phải khác người nhập tỷ giá.',
      );
    }

    const now = new Date();
    const changed = await this.prisma.exchangeRate.updateMany({
      where: { id: row.id, status: 'PENDING' },
      data: {
        status: 'APPROVED',
        approvedById: actor.sub,
        approvedAt: now,
        ...(input.note ? { note: input.note } : {}),
      },
    });
    if (changed.count === 0) {
      throw this.conflict('INVALID_FX_RATE_STATE', 'Tỷ giá vừa được xử lý bởi người khác.');
    }
    const updated = await this.prisma.exchangeRate.findUniqueOrThrow({ where: { id: row.id } });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'fx.rate.approved',
      entityType: 'exchange_rate',
      entityId: updated.id,
      after: {
        baseCode: updated.baseCode,
        quoteCode: updated.quoteCode,
        rate: updated.rate.toString(),
        createdById: updated.createdById,
        approvedById: actor.sub,
      },
    });

    if (updated.createdById) {
      await this.notifications.emit('fx.rate_approved', updated.createdById, {
        baseCode: updated.baseCode,
        quoteCode: updated.quoteCode,
        rate: updated.rate.toString(),
      });
    }
    return this.rateView(updated);
  }

  async rejectRate(actor: AccessPayload, rateId: string, input: RejectFxRateInput) {
    const row = await this.prisma.exchangeRate.findUnique({ where: { id: rateId } });
    if (!row) throw new NotFoundException('Tỷ giá không tồn tại.');
    if (row.status !== 'PENDING') {
      throw this.conflict('INVALID_FX_RATE_STATE', 'Chỉ từ chối được tỷ giá đang chờ duyệt.');
    }
    const now = new Date();
    const changed = await this.prisma.exchangeRate.updateMany({
      where: { id: row.id, status: 'PENDING' },
      data: {
        status: 'REJECTED',
        rejectedById: actor.sub,
        rejectedAt: now,
        rejectionReason: input.reason,
      },
    });
    if (changed.count === 0) {
      throw this.conflict('INVALID_FX_RATE_STATE', 'Tỷ giá vừa được xử lý bởi người khác.');
    }
    const updated = await this.prisma.exchangeRate.findUniqueOrThrow({ where: { id: row.id } });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'fx.rate.rejected',
      entityType: 'exchange_rate',
      entityId: updated.id,
      after: { reason: input.reason },
    });

    if (updated.createdById) {
      await this.notifications.emit('fx.rate_rejected', updated.createdById, {
        baseCode: updated.baseCode,
        quoteCode: updated.quoteCode,
        rate: updated.rate.toString(),
        reason: input.reason,
      });
    }
    return this.rateView(updated);
  }

  async listRates(query: ListFxRatesInput) {
    const where: Prisma.ExchangeRateWhereInput = {};
    if (query.baseCode) where.baseCode = query.baseCode;
    if (query.quoteCode) where.quoteCode = query.quoteCode;
    if (query.status) where.status = query.status;

    const [total, rows] = await Promise.all([
      this.prisma.exchangeRate.count({ where }),
      this.prisma.exchangeRate.findMany({
        where,
        orderBy: [{ effectiveAt: 'desc' }, { createdAt: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);

    return {
      items: rows.map((row) => this.rateView(row)),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async getActiveRate(query: ActiveFxRateQueryInput) {
    const now = new Date();
    const row = await this.prisma.exchangeRate.findFirst({
      where: {
        baseCode: query.baseCode,
        quoteCode: query.quoteCode,
        status: 'APPROVED',
        effectiveAt: { lte: now },
      },
      orderBy: [{ effectiveAt: 'desc' }, { createdAt: 'desc' }],
    });
    if (!row) {
      throw new NotFoundException({
        code: 'FX_RATE_NOT_FOUND',
        message: `Chưa có tỷ giá đã duyệt cho cặp ${query.baseCode}/${query.quoteCode}.`,
      });
    }
    return this.rateView(row);
  }

  // ---- International / CNY manual settlements ----

  async createSettlement(actor: AccessPayload, input: CreateFxSettlementInput) {
    const rateRow = await this.prisma.exchangeRate.findUnique({
      where: { id: input.exchangeRateId },
    });
    if (!rateRow) {
      throw new NotFoundException({
        code: 'FX_RATE_NOT_FOUND',
        message: 'Tỷ giá tham chiếu không tồn tại.',
      });
    }
    if (rateRow.status !== 'APPROVED') {
      throw this.conflict(
        'FX_RATE_NOT_APPROVED',
        'Chỉ được sử dụng tỷ giá chốt đã được duyệt hai người.',
      );
    }

    const baseCurrency = rateRow.baseCode;
    const quoteCurrency = rateRow.quoteCode;
    const feeCurrency = input.feeCurrency ?? quoteCurrency;
    if (feeCurrency !== baseCurrency && feeCurrency !== quoteCurrency) {
      throw new BadRequestException({
        code: 'FX_INVALID_FEE_CURRENCY',
        message: `Đồng tiền phí (${feeCurrency}) phải là ${baseCurrency} hoặc ${quoteCurrency}.`,
      });
    }

    const foreignAmount = new Prisma.Decimal(input.foreignAmount);
    const lockedRate = new Prisma.Decimal(rateRow.rate);
    const expectedQuote = foreignAmount
      .times(lockedRate)
      .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    const quoteAmount =
      input.quoteAmount !== undefined ? new Prisma.Decimal(input.quoteAmount) : expectedQuote;

    // Guard against mis-typed dual-currency amounts: allow at most 1 quote unit rounding tolerance.
    const tolerance = quoteCurrency === 'VND' ? new Prisma.Decimal(1) : new Prisma.Decimal('0.02');
    if (quoteAmount.minus(expectedQuote).abs().gt(tolerance)) {
      throw new BadRequestException({
        code: 'FX_QUOTE_AMOUNT_MISMATCH',
        message: `Số tiền quy đổi (${quoteAmount} ${quoteCurrency}) không khớp ${foreignAmount} ${baseCurrency} × tỷ giá ${lockedRate} (dự kiến ${expectedQuote} ${quoteCurrency}).`,
      });
    }
    const feeAmount = new Prisma.Decimal(input.feeAmount);

    const uniqueFileIds = [...new Set(input.fileObjectIds)];
    const fileRows = await this.prisma.fileObject.findMany({
      where: { id: { in: uniqueFileIds } },
      select: {
        id: true,
        ownerId: true,
        declaredMime: true,
        detectedMime: true,
        sizeBytes: true,
        status: true,
        scanStatus: true,
        sha256: true,
      },
    });
    const fileMap = new Map(fileRows.map((row) => [row.id, row]));
    const orderedFiles = uniqueFileIds.map((id) => {
      const file = fileMap.get(id);
      if (!file) throw new NotFoundException('Tệp chứng từ quốc tế không tồn tại.');
      return file;
    });

    const batchHashes = new Set<string>();
    for (const file of orderedFiles) {
      if (file.ownerId !== actor.sub) {
        throw new ForbiddenException('Bạn chỉ được đính kèm tệp chứng từ do mình tải lên.');
      }
      if (file.status !== 'READY' || file.scanStatus === 'INFECTED') {
        throw this.conflict('FILE_NOT_READY', 'Tệp chứng từ chưa sẵn sàng hoặc không an toàn.');
      }
      const mime = file.detectedMime ?? file.declaredMime;
      if (!ALLOWED_VOUCHER_MIMES.has(mime)) {
        throw new BadRequestException({
          code: 'INVALID_VOUCHER_MIME',
          message: 'Chứng từ thanh toán quốc tế chỉ nhận ảnh JPG, PNG, WebP hoặc PDF.',
        });
      }
      if (!file.sha256) {
        throw this.conflict('PROOF_FILE_UNHASHED', 'Tệp chứng từ thiếu mã băm SHA-256.');
      }
      if (batchHashes.has(file.sha256)) {
        throw this.conflict(
          'DUPLICATE_VOUCHER_FILE',
          'Có tệp chứng từ trùng lặp trong cùng hồ sơ.',
        );
      }
      batchHashes.add(file.sha256);
    }

    const hashes = [...batchHashes];
    const [existingRef, usedFxFile, usedPayoutImg, usedPaymentImg] = await Promise.all([
      this.prisma.internationalSettlement.findUnique({
        where: { externalRef: input.externalRef },
        select: { id: true },
      }),
      this.prisma.internationalSettlementFile.findFirst({
        where: { sha256: { in: hashes } },
        select: { id: true },
      }),
      this.prisma.payoutProof.findFirst({
        where: { sha256: { in: hashes } },
        select: { id: true },
      }),
      this.prisma.paymentProofFile.findFirst({
        where: { sha256: { in: hashes } },
        select: { id: true },
      }),
    ]);
    if (existingRef) {
      throw this.conflict(
        'DUPLICATE_FX_EXTERNAL_REF',
        'Mã giao dịch quốc tế này đã được ghi nhận trước đó.',
      );
    }
    if (usedFxFile || usedPayoutImg || usedPaymentImg) {
      throw this.conflict(
        'DUPLICATE_VOUCHER_FILE',
        'Tệp chứng từ này đã được sử dụng cho một giao dịch khác.',
      );
    }

    const settlementNo = await this.uniqueSettlementNo();
    let created: SettlementWithRelations;
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const settlement = await tx.internationalSettlement.create({
          data: {
            settlementNo,
            direction: input.direction,
            status: 'PENDING_APPROVAL',
            baseCurrency,
            quoteCurrency,
            foreignAmount,
            quoteAmount,
            feeAmount,
            feeCurrency,
            exchangeRateId: rateRow.id,
            lockedRate,
            externalRef: input.externalRef,
            orderId: input.orderId ?? null,
            campaignId: input.campaignId ?? null,
            supplierId: input.supplierId ?? null,
            counterpartyName: input.counterpartyName ?? null,
            transferredAt: input.transferredAt,
            createdById: actor.sub,
            note: input.note ?? null,
          },
          select: { id: true },
        });

        await tx.internationalSettlementFile.createMany({
          data: orderedFiles.map((file) => ({
            settlementId: settlement.id,
            fileObjectId: file.id,
            sha256: file.sha256 as string,
            kind: input.voucherKind,
            mime: file.detectedMime ?? file.declaredMime,
            sizeBytes: file.sizeBytes,
            uploadedById: actor.sub,
          })),
        });

        return tx.internationalSettlement.findUniqueOrThrow({
          where: { id: settlement.id },
          include: SETTLEMENT_INCLUDE,
        });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const target = String(error.meta?.target ?? '');
        if (target.includes('externalRef')) {
          throw this.conflict(
            'DUPLICATE_FX_EXTERNAL_REF',
            'Mã giao dịch quốc tế này đã được ghi nhận trước đó.',
          );
        }
        if (target.includes('sha256')) {
          throw this.conflict(
            'DUPLICATE_VOUCHER_FILE',
            'Tệp chứng từ này đã được sử dụng cho một giao dịch khác.',
          );
        }
      }
      throw error;
    }

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'fx.settlement.created',
      entityType: 'international_settlement',
      entityId: created.id,
      after: {
        settlementNo: created.settlementNo,
        direction: created.direction,
        baseCurrency,
        quoteCurrency,
        foreignAmount: foreignAmount.toFixed(2),
        quoteAmount: quoteAmount.toFixed(2),
        feeAmount: feeAmount.toFixed(2),
        feeCurrency,
        lockedRate: lockedRate.toString(),
        exchangeRateId: rateRow.id,
        externalRef: created.externalRef,
        voucherCount: orderedFiles.length,
      },
    });

    return this.settlementView(created);
  }

  // POST /admin/fx-settlements/:id/reconcile — manual reconciliation + dual-currency ledger post.
  async reconcileSettlement(
    actor: AccessPayload,
    settlementId: string,
    input: ReconcileFxSettlementInput,
  ) {
    const settlement = await this.loadSettlement(settlementId);
    if (settlement.status !== 'PENDING_APPROVAL') {
      throw this.conflict(
        'INVALID_FX_SETTLEMENT_STATE',
        'Chứng từ quốc tế này không còn ở trạng thái chờ đối chiếu.',
      );
    }
    this.assertChecklistComplete(input.checklist);

    const threshold = await this.settings.get<number>('payouts.dualApprovalThreshold');
    if (
      threshold > 0 &&
      settlement.quoteAmount.gte(threshold) &&
      settlement.createdById === actor.sub
    ) {
      throw this.conflict(
        'FX_SECOND_APPROVER_REQUIRED',
        'Giao dịch quốc tế trên ngưỡng bắt buộc admin tài chính thứ hai đối chiếu và duyệt.',
      );
    }

    const now = new Date();
    const baseLines = this.buildBaseCurrencyLines(settlement);
    const quoteLines = this.buildQuoteCurrencyLines(settlement);

    const posted = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.internationalSettlement.updateMany({
        where: { id: settlement.id, status: 'PENDING_APPROVAL' },
        data: {
          status: 'RECONCILED',
          reconciledById: actor.sub,
          reconciledAt: now,
          reconciliationChecklist: input.checklist as unknown as Prisma.InputJsonValue,
          reconciliationNote: input.note ?? null,
        },
      });
      if (changed.count === 0) {
        throw this.conflict(
          'INVALID_FX_SETTLEMENT_STATE',
          'Chứng từ vừa được xử lý bởi người khác.',
        );
      }

      const baseTx = await this.ledger.post(tx, {
        type: 'SETTLEMENT',
        refType: 'fx_settlement_base',
        refId: settlement.id,
        currency: settlement.baseCurrency,
        createdById: actor.sub,
        idempotencyKey: `fx-base:${settlement.id}`,
        note: `Hạch toán ngoại tệ ${settlement.settlementNo} (${settlement.foreignAmount} ${settlement.baseCurrency} @ ${settlement.lockedRate})`,
        lines: baseLines,
      });

      const quoteTx = await this.ledger.post(tx, {
        type: 'SETTLEMENT',
        refType: 'fx_settlement_quote',
        refId: settlement.id,
        currency: settlement.quoteCurrency,
        createdById: actor.sub,
        idempotencyKey: `fx-quote:${settlement.id}`,
        note: `Hạch toán quy đổi ${settlement.settlementNo} (${settlement.quoteAmount} ${settlement.quoteCurrency} ↔ ${settlement.foreignAmount} ${settlement.baseCurrency} @ ${settlement.lockedRate})`,
        lines: quoteLines,
      });

      await tx.internationalSettlement.update({
        where: { id: settlement.id },
        data: {
          baseLedgerTxId: baseTx.transactionId,
          quoteLedgerTxId: quoteTx.transactionId,
        },
      });

      return { baseLedgerTxId: baseTx.transactionId, quoteLedgerTxId: quoteTx.transactionId };
    });

    await this.conservation.runAfter('fx.settlement.reconcile');

    const updated = await this.loadSettlement(settlement.id);
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'fx.settlement.reconciled',
      entityType: 'international_settlement',
      entityId: updated.id,
      after: {
        settlementNo: updated.settlementNo,
        baseCurrency: updated.baseCurrency,
        quoteCurrency: updated.quoteCurrency,
        foreignAmount: updated.foreignAmount.toFixed(2),
        quoteAmount: updated.quoteAmount.toFixed(2),
        lockedRate: updated.lockedRate.toString(),
        baseLedgerTxId: posted.baseLedgerTxId,
        quoteLedgerTxId: posted.quoteLedgerTxId,
      },
    });

    await this.notifications.emit('fx.settlement_reconciled', updated.createdById, {
      settlementNo: updated.settlementNo,
      baseCurrency: updated.baseCurrency,
      quoteCurrency: updated.quoteCurrency,
      foreignAmount: updated.foreignAmount.toFixed(2),
      quoteAmount: updated.quoteAmount.toFixed(2),
      lockedRate: updated.lockedRate.toString(),
    });

    this.logger.log(
      {
        settlementId: updated.id,
        baseLedgerTxId: posted.baseLedgerTxId,
        quoteLedgerTxId: posted.quoteLedgerTxId,
      },
      'international settlement reconciled',
    );
    return this.settlementView(updated);
  }

  async rejectSettlement(
    actor: AccessPayload,
    settlementId: string,
    input: RejectFxSettlementInput,
  ) {
    const settlement = await this.loadSettlement(settlementId);
    if (settlement.status !== 'PENDING_APPROVAL') {
      throw this.conflict(
        'INVALID_FX_SETTLEMENT_STATE',
        'Chỉ từ chối được chứng từ đang chờ đối chiếu.',
      );
    }
    const now = new Date();
    const changed = await this.prisma.internationalSettlement.updateMany({
      where: { id: settlement.id, status: 'PENDING_APPROVAL' },
      data: {
        status: 'REJECTED',
        rejectedById: actor.sub,
        rejectedAt: now,
        rejectionReason: input.reason,
      },
    });
    if (changed.count === 0) {
      throw this.conflict('INVALID_FX_SETTLEMENT_STATE', 'Chứng từ vừa được xử lý bởi người khác.');
    }
    const updated = await this.loadSettlement(settlement.id);
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'fx.settlement.rejected',
      entityType: 'international_settlement',
      entityId: updated.id,
      after: { settlementNo: updated.settlementNo, reason: input.reason },
    });
    return this.settlementView(updated);
  }

  async listSettlements(query: ListFxSettlementsInput) {
    const where: Prisma.InternationalSettlementWhereInput = {};
    if (query.status) where.status = query.status;
    if (query.baseCurrency) where.baseCurrency = query.baseCurrency;
    if (query.orderId) where.orderId = query.orderId;
    if (query.supplierId) where.supplierId = query.supplierId;

    const [total, rows] = await Promise.all([
      this.prisma.internationalSettlement.count({ where }),
      this.prisma.internationalSettlement.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: SETTLEMENT_INCLUDE,
      }),
    ]);

    return {
      items: rows.map((row) => this.settlementView(row)),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async detailSettlement(actor: AccessPayload, settlementId: string) {
    const settlement = await this.loadSettlement(settlementId);
    const filesWithUrls = await Promise.all(
      settlement.files.map(async (item) => {
        let downloadUrl: string | null = null;
        if (item.fileObjectId && item.fileObject?.scanStatus === 'CLEAN') {
          const signed = await this.files
            .presignAuthorized(actor, item.fileObjectId, 'original')
            .catch(() => null);
          downloadUrl = signed?.url ?? null;
        }
        return {
          id: item.id,
          fileObjectId: item.fileObjectId,
          kind: item.kind,
          mime: item.mime,
          sizeBytes: item.sizeBytes,
          sha256: item.sha256,
          downloadUrl,
          createdAt: item.createdAt,
        };
      }),
    );

    return {
      ...this.settlementView(settlement),
      files: filesWithUrls,
    };
  }

  async downloadVoucher(actor: AccessPayload, settlementId: string, fileObjectId: string) {
    const link = await this.prisma.internationalSettlementFile.findFirst({
      where: { settlementId, fileObjectId },
      select: { fileObjectId: true },
    });
    if (!link?.fileObjectId) {
      throw new NotFoundException('Tệp chứng từ không thuộc giao dịch quốc tế này.');
    }
    return this.files.presignAuthorized(actor, link.fileObjectId, 'original');
  }

  // ---- helpers ----

  private buildBaseCurrencyLines(settlement: SettlementWithRelations): LedgerLine[] {
    const base = settlement.baseCurrency;
    const baseFee =
      settlement.feeAmount.gt(0) && settlement.feeCurrency === base
        ? settlement.feeAmount
        : new Prisma.Decimal(0);
    const supplierTarget = settlement.supplierId ?? 'INTL';

    if (settlement.direction === 'OUTBOUND') {
      const lines: LedgerLine[] = [
        {
          accountCode: `SUP-${base}-${supplierTarget}`,
          accountName: `Phải trả đối tác quốc tế (${base}) ${supplierTarget}`,
          accountType: 'LIABILITY',
          side: 'DEBIT',
          amount: settlement.foreignAmount,
        },
      ];
      if (baseFee.gt(0)) {
        lines.push({
          accountCode: `EXP-FX-FEE-${base}`,
          accountName: `Phí thanh toán quốc tế (${base})`,
          accountType: 'EXPENSE',
          side: 'DEBIT',
          amount: baseFee,
        });
      }
      lines.push({
        accountCode: `CVC-FX-CLEARING-${base}`,
        accountName: `Tài khoản đối ứng ngoại tệ (${base})`,
        accountType: 'ASSET',
        side: 'CREDIT',
        amount: settlement.foreignAmount.plus(baseFee),
      });
      return lines;
    }

    // INBOUND foreign currency receipt
    const lines: LedgerLine[] = [
      {
        accountCode: `CVC-BANK-${base}`,
        accountName: `Tiền gửi ngoại tệ CVC (${base})`,
        accountType: 'ASSET',
        side: 'DEBIT',
        amount: settlement.foreignAmount,
      },
    ];
    if (baseFee.gt(0)) {
      lines.push({
        accountCode: `EXP-FX-FEE-${base}`,
        accountName: `Phí thanh toán quốc tế (${base})`,
        accountType: 'EXPENSE',
        side: 'DEBIT',
        amount: baseFee,
      });
    }
    lines.push({
      accountCode: `CVC-FX-CLEARING-${base}`,
      accountName: `Tài khoản đối ứng ngoại tệ (${base})`,
      accountType: 'ASSET',
      side: 'CREDIT',
      amount: settlement.foreignAmount.plus(baseFee),
    });
    return lines;
  }

  private buildQuoteCurrencyLines(settlement: SettlementWithRelations): LedgerLine[] {
    const quote = settlement.quoteCurrency;
    const bankCode = quote === 'VND' ? 'CVC-BANK' : `CVC-BANK-${quote}`;
    const bankName =
      quote === 'VND' ? 'Tiền gửi ngân hàng CVC' : `Tiền gửi ngân hàng CVC (${quote})`;
    const quoteFee =
      settlement.feeAmount.gt(0) && settlement.feeCurrency === quote
        ? settlement.feeAmount
        : new Prisma.Decimal(0);

    if (settlement.direction === 'OUTBOUND') {
      const lines: LedgerLine[] = [
        {
          accountCode: `CVC-FX-CLEARING-${quote}`,
          accountName: `Tài khoản đối ứng quy đổi ngoại tệ (${quote})`,
          accountType: 'ASSET',
          side: 'DEBIT',
          amount: settlement.quoteAmount,
        },
      ];
      if (quoteFee.gt(0)) {
        lines.push({
          accountCode: `EXP-FX-FEE-${quote}`,
          accountName: `Phí chuyển tiền quốc tế (${quote})`,
          accountType: 'EXPENSE',
          side: 'DEBIT',
          amount: quoteFee,
        });
      }
      lines.push({
        accountCode: bankCode,
        accountName: bankName,
        accountType: 'ASSET',
        side: 'CREDIT',
        amount: settlement.quoteAmount.plus(quoteFee),
      });
      return lines;
    }

    // INBOUND quote equivalent
    const lines: LedgerLine[] = [
      {
        accountCode: bankCode,
        accountName: bankName,
        accountType: 'ASSET',
        side: 'DEBIT',
        amount: settlement.quoteAmount,
      },
    ];
    if (quoteFee.gt(0)) {
      lines.push({
        accountCode: `EXP-FX-FEE-${quote}`,
        accountName: `Phí chuyển tiền quốc tế (${quote})`,
        accountType: 'EXPENSE',
        side: 'DEBIT',
        amount: quoteFee,
      });
    }
    lines.push({
      accountCode: `CVC-FX-CLEARING-${quote}`,
      accountName: `Tài khoản đối ứng quy đổi ngoại tệ (${quote})`,
      accountType: 'ASSET',
      side: 'CREDIT',
      amount: settlement.quoteAmount.plus(quoteFee),
    });
    return lines;
  }

  private assertChecklistComplete(checklist: FxReconciliationChecklistInput): void {
    const missing: string[] = [];
    if (!checklist.matchedVoucher) missing.push('matchedVoucher');
    if (!checklist.matchedLockedRate) missing.push('matchedLockedRate');
    if (!checklist.matchedForeignAmount) missing.push('matchedForeignAmount');
    if (!checklist.matchedQuoteAmount) missing.push('matchedQuoteAmount');
    if (!checklist.matchedCounterparty) missing.push('matchedCounterparty');
    if (missing.length > 0) {
      throw new BadRequestException({
        code: 'FX_CHECKLIST_INCOMPLETE',
        message: `Cần xác nhận đầy đủ các mục đối chiếu giao dịch quốc tế (thiếu: ${missing.join(', ')}).`,
        details: { missing },
      });
    }
  }

  private async loadSettlement(settlementId: string): Promise<SettlementWithRelations> {
    const row = await this.prisma.internationalSettlement.findUnique({
      where: { id: settlementId },
      include: SETTLEMENT_INCLUDE,
    });
    if (!row) throw new NotFoundException('Chứng từ thanh toán quốc tế không tồn tại.');
    return row;
  }

  private async uniqueSettlementNo(): Promise<string> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const value = `CVC-FX-${randomBytes(3).toString('hex').toUpperCase()}`;
      const exists = await this.prisma.internationalSettlement.findUnique({
        where: { settlementNo: value },
        select: { id: true },
      });
      if (!exists) return value;
    }
    throw this.conflict('REFERENCE_GENERATION_FAILED', 'Không tạo được mã chứng từ FX, thử lại.');
  }

  private rateView(row: {
    id: string;
    baseCode: string;
    quoteCode: string;
    rate: Prisma.Decimal;
    effectiveAt: Date;
    source: string;
    status: string;
    createdById: string | null;
    enteredAt: Date;
    approvedById: string | null;
    approvedAt: Date | null;
    rejectedById: string | null;
    rejectedAt: Date | null;
    rejectionReason: string | null;
    note: string | null;
    createdAt: Date;
  }) {
    return {
      id: row.id,
      baseCode: row.baseCode,
      quoteCode: row.quoteCode,
      rate: row.rate.toString(),
      effectiveAt: row.effectiveAt,
      source: row.source,
      status: row.status,
      createdById: row.createdById,
      enteredAt: row.enteredAt,
      approvedById: row.approvedById,
      approvedAt: row.approvedAt,
      rejectedById: row.rejectedById,
      rejectedAt: row.rejectedAt,
      rejectionReason: row.rejectionReason,
      note: row.note,
      createdAt: row.createdAt,
    };
  }

  private settlementView(row: SettlementWithRelations) {
    return {
      id: row.id,
      settlementNo: row.settlementNo,
      direction: row.direction,
      status: row.status,
      baseCurrency: row.baseCurrency,
      quoteCurrency: row.quoteCurrency,
      foreignAmount: row.foreignAmount.toFixed(2),
      quoteAmount: row.quoteAmount.toFixed(2),
      feeAmount: row.feeAmount.toFixed(2),
      feeCurrency: row.feeCurrency,
      lockedRate: row.lockedRate.toString(),
      exchangeRate: this.rateView(row.exchangeRate),
      externalRef: row.externalRef,
      orderId: row.orderId,
      campaignId: row.campaignId,
      supplierId: row.supplierId,
      counterpartyName: row.counterpartyName,
      transferredAt: row.transferredAt,
      createdById: row.createdById,
      reconciledById: row.reconciledById,
      reconciledAt: row.reconciledAt,
      reconciliationChecklist: row.reconciliationChecklist,
      reconciliationNote: row.reconciliationNote,
      rejectedById: row.rejectedById,
      rejectedAt: row.rejectedAt,
      rejectionReason: row.rejectionReason,
      baseLedgerTxId: row.baseLedgerTxId,
      quoteLedgerTxId: row.quoteLedgerTxId,
      note: row.note,
      files: row.files.map((item) => ({
        id: item.id,
        fileObjectId: item.fileObjectId,
        kind: item.kind,
        mime: item.mime,
        sizeBytes: item.sizeBytes,
        sha256: item.sha256,
        downloadPath: item.fileObjectId
          ? `/api/v1/admin/fx-settlements/${row.id}/files/${item.fileObjectId}/download`
          : null,
        createdAt: item.createdAt,
      })),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private async notifyFinanceAdmins(
    event: string,
    data: Record<string, unknown>,
    excludeUserId?: string,
  ): Promise<void> {
    let rows = await this.prisma.userRole.findMany({
      where: { role: { in: ['admin_finance', 'admin_super'] } },
      select: { userId: true },
    });
    if (rows.length === 0) {
      rows = await this.prisma.userRole.findMany({
        where: { role: 'admin' },
        select: { userId: true },
      });
    }
    const ids = new Set(rows.map((row) => row.userId));
    if (excludeUserId && ids.size > 1) ids.delete(excludeUserId);
    for (const userId of ids) await this.notifications.emit(event, userId, data);
  }

  private conflict(code: string, message: string): ConflictException {
    return new ConflictException({ code, message });
  }
}
