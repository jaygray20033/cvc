import { randomBytes } from 'node:crypto';

import { CLAIM_OPEN_STATUSES, Role } from '@cvc/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { type PaymentStatus, type PayoutStatus, Prisma } from '@prisma/client';

import { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { ConservationService } from '../common/ledger/conservation.service';
import { LedgerService } from '../common/ledger/ledger.service';
import { holderNameMatches } from '../common/utils/validators';
import { FilesService } from '../files/files.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { SystemSettingsService } from '../settings/system-settings.service';
import type {
  ApprovePayoutInput,
  ConfirmPayoutReceivedInput,
  CreateManualPayoutInput,
  CreateSupplierPayoutInput,
  ListMyPayoutsInput,
  ListPayoutsInput,
  MarkPayoutPaidInput,
  RejectPayoutInput,
} from './payouts.dto';

// P4.20 / P5.13 — unified manual disbursements (supplier payouts, order/campaign/retail
// customer refunds, and return disbursements).
// Lifecycle: create Payout -> 1/2-layer approve -> external bank transfer -> mark-paid
// (proof image + unique transactionRef + single balanced ledger entry) -> payee views
// proof & confirms receipt (or auto-confirmed after payouts.autoConfirmDays).
const PAYOUT_NOT_FOUND = 'Lệnh chi không tồn tại.';
const ORDER_NOT_FOUND = 'Đơn hàng không tồn tại.';

// Statuses that already reserve money of the purpose/order (anti-duplicate disbursement).
const COMMITTED_STATUSES: PayoutStatus[] = ['PENDING', 'APPROVED', 'PROCESSING', 'COMPLETED'];
const OPEN_DISBURSEMENT_STATUSES: PayoutStatus[] = ['PENDING', 'APPROVED'];
const PAID_PAYMENT_STATUSES: PaymentStatus[] = ['CONFIRMED', 'APPROVED', 'PARTIAL'];

const PAYOUT_INCLUDE = Prisma.validator<Prisma.PayoutInclude>()({
  bankAccount: {
    select: { id: true, bankName: true, holderName: true, accountNoLast4: true },
  },
  proofs: {
    orderBy: { createdAt: 'desc' },
    include: {
      fileObject: {
        select: { id: true, status: true, scanStatus: true, thumbnailKey: true },
      },
    },
  },
});

type PayoutWithRelations = Prisma.PayoutGetPayload<{ include: typeof PAYOUT_INCLUDE }>;
type OrderRef = {
  id: string;
  orderNo: string;
  buyerId: string;
  supplierId: string;
  status: string;
  totalAmount: Prisma.Decimal;
  currency: string;
};
type SupplierRef = { id: string; name: string; contactName: string | null; userIds: string[] };

@Injectable()
export class PayoutsService {
  private readonly logger = new Logger(PayoutsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SystemSettingsService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
    private readonly ledger: LedgerService,
    private readonly conservation: ConservationService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
  ) {}

  // POST /admin/orders/:id/supplier-payouts
  async createForOrder(actor: AccessPayload, orderId: string, input: CreateSupplierPayoutInput) {
    const order = await this.loadOrder(orderId);
    if (order.status === 'CANCELLED') {
      throw this.conflict('ORDER_CANCELLED', 'Đơn đã huỷ, không tạo được lệnh chi.');
    }
    // P4.22 — a supplier is not paid while a claim is still being handled.
    const openClaims = await this.prisma.claim.count({
      where: { orderId: order.id, status: { in: [...CLAIM_OPEN_STATUSES] } },
    });
    if (openClaims > 0) {
      throw this.conflict('OPEN_CLAIMS', 'Đơn còn khiếu nại đang xử lý; chưa thể chi cho NCC.');
    }
    const supplier = await this.loadSupplier(order.supplierId);
    if (!supplier) throw new NotFoundException(ORDER_NOT_FOUND);

    if (!input.bankAccountId) {
      throw this.conflict(
        'PAYOUT_BANK_ACCOUNT_REQUIRED',
        'Cần chọn tài khoản nhận tiền đã xác minh của nhà cung cấp.',
      );
    }
    const bankAccount = await this.validateBankAccount(input.bankAccountId, supplier);

    const amount = new Prisma.Decimal(input.amount);
    const [committed, claimRefunds, manualOrderRefunds] = await Promise.all([
      this.prisma.payout.aggregate({
        where: {
          payeeType: 'supplier',
          purposeType: 'order',
          purposeId: order.id,
          status: { in: COMMITTED_STATUSES },
        },
        _sum: { amount: true },
      }),
      this.prisma.refund.aggregate({
        where: {
          orderId: order.id,
          status: { in: ['PENDING', 'PROCESSING', 'COMPLETED'] },
          currency: order.currency,
        },
        _sum: { amount: true },
      }),
      this.prisma.payout.aggregate({
        where: {
          purposeType: 'order_refund',
          purposeId: order.id,
          status: { in: COMMITTED_STATUSES },
        },
        _sum: { amount: true },
      }),
    ]);
    const already = committed._sum.amount ?? new Prisma.Decimal(0);
    const totalRefunded = (claimRefunds._sum.amount ?? new Prisma.Decimal(0)).plus(
      manualOrderRefunds._sum.amount ?? new Prisma.Decimal(0),
    );
    const netOrderCeiling = Prisma.Decimal.max(
      new Prisma.Decimal(0),
      order.totalAmount.minus(totalRefunded),
    );
    if (netOrderCeiling.lte(0) || already.plus(amount).gt(netOrderCeiling)) {
      throw this.conflict(
        'PAYOUT_EXCEEDS_ORDER',
        `Tổng chi cho đơn vượt giá trị thực nhận sau hoàn tiền (trần chi còn lại ${Prisma.Decimal.max(new Prisma.Decimal(0), netOrderCeiling.minus(already))} ${order.currency}).`,
      );
    }

    const payoutNo = await this.uniqueValue('payoutNo', () => `CVC-PO-${hex(6)}`);
    const referenceCode = await this.uniqueReference();

    const payout = await this.prisma.$transaction(async (tx) => {
      const [latestCommitted, latestClaimRefunds, latestManualRefunds] = await Promise.all([
        tx.payout.aggregate({
          where: {
            payeeType: 'supplier',
            purposeType: 'order',
            purposeId: order.id,
            status: { in: COMMITTED_STATUSES },
          },
          _sum: { amount: true },
        }),
        tx.refund.aggregate({
          where: {
            orderId: order.id,
            status: { in: ['PENDING', 'PROCESSING', 'COMPLETED'] },
            currency: order.currency,
          },
          _sum: { amount: true },
        }),
        tx.payout.aggregate({
          where: {
            purposeType: 'order_refund',
            purposeId: order.id,
            status: { in: COMMITTED_STATUSES },
          },
          _sum: { amount: true },
        }),
      ]);
      const latestAlready = latestCommitted._sum.amount ?? new Prisma.Decimal(0);
      const latestRefunded = (latestClaimRefunds._sum.amount ?? new Prisma.Decimal(0)).plus(
        latestManualRefunds._sum.amount ?? new Prisma.Decimal(0),
      );
      const latestCeiling = Prisma.Decimal.max(
        new Prisma.Decimal(0),
        order.totalAmount.minus(latestRefunded),
      );
      if (latestCeiling.lte(0) || latestAlready.plus(amount).gt(latestCeiling)) {
        throw this.conflict(
          'PAYOUT_EXCEEDS_ORDER',
          `Tổng chi cho đơn vượt giá trị thực nhận sau hoàn tiền (trần chi còn lại ${Prisma.Decimal.max(new Prisma.Decimal(0), latestCeiling.minus(latestAlready))} ${order.currency}).`,
        );
      }

      const created = await tx.payout.create({
        data: {
          payoutNo,
          payeeType: 'supplier',
          payeeId: supplier.id,
          bankAccountId: bankAccount.id,
          amount,
          currency: order.currency,
          status: 'PENDING',
          purposeType: 'order',
          purposeId: order.id,
          referenceCode,
          note: input.note ?? input.reason,
        },
        include: PAYOUT_INCLUDE,
      });
      await tx.orderEvent.create({
        data: {
          orderId: order.id,
          type: 'payout.requested',
          actorId: actor.sub,
          message: `Tạo lệnh chi NCC ${amount} ${order.currency} · ${referenceCode}.`,
          data: {
            payoutId: created.id,
            payoutNo,
            referenceCode,
            amount: amount.toString(),
            reason: input.reason,
          },
        },
      });
      return created;
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'payout.created',
      entityType: 'payout',
      entityId: payout.id,
      after: {
        payoutNo,
        payeeType: 'supplier',
        payeeId: supplier.id,
        purposeType: 'order',
        purposeId: order.id,
        amount: amount.toString(),
        currency: order.currency,
        referenceCode,
      },
    });

    await this.notifyAdmins('payout.requested', {
      payoutNo,
      referenceCode,
      orderNo: order.orderNo,
      amount: amount.toString(),
      currency: order.currency,
    });
    this.logger.log(
      { payoutId: payout.id, orderId, amount: amount.toString() },
      'payout requested',
    );
    return this.view(payout, { order, supplierName: supplier.name });
  }

  // POST /admin/payouts — P5.13 unified manual disbursement creation.
  async createManual(actor: AccessPayload, input: CreateManualPayoutInput) {
    if (input.payeeType === 'supplier' && input.purposeType === 'order') {
      return this.createForOrder(actor, input.purposeId, {
        amount: input.amount,
        bankAccountId: input.bankAccountId,
        reason: input.reason,
        note: input.note,
      });
    }

    const amount = new Prisma.Decimal(input.amount);
    const currency = input.currency.toUpperCase();

    if (input.payeeType === 'supplier') {
      const supplier = await this.loadSupplier(input.payeeId);
      if (!supplier) throw new NotFoundException('Nhà cung cấp không tồn tại.');
      const bankAccount = await this.validateBankAccount(input.bankAccountId, supplier);

      const payoutNo = await this.uniqueValue('payoutNo', () => `CVC-PO-${hex(6)}`);
      const referenceCode = await this.uniqueReference();

      const payout = await this.prisma.$transaction(async (tx) => {
        const duplicate = await tx.payout.findFirst({
          where: {
            payeeType: 'supplier',
            payeeId: supplier.id,
            purposeType: input.purposeType,
            purposeId: input.purposeId,
            status: { in: COMMITTED_STATUSES },
          },
          select: { id: true, payoutNo: true },
        });
        if (duplicate) {
          throw this.conflict(
            'DUPLICATE_PAYOUT_PURPOSE',
            `Đã có lệnh chi ${duplicate.payoutNo} cho mục đích và mã tham chiếu này.`,
          );
        }

        return tx.payout.create({
          data: {
            payoutNo,
            payeeType: 'supplier',
            payeeId: supplier.id,
            bankAccountId: bankAccount.id,
            amount,
            currency,
            status: 'PENDING',
            purposeType: input.purposeType,
            purposeId: input.purposeId,
            referenceCode,
            note: input.note ?? input.reason,
          },
          include: PAYOUT_INCLUDE,
        });
      });

      await this.audit.log({
        actorId: actor.sub,
        actorRole: actor.role,
        action: 'payout.created',
        entityType: 'payout',
        entityId: payout.id,
        after: {
          payoutNo,
          payeeType: 'supplier',
          payeeId: supplier.id,
          purposeType: input.purposeType,
          purposeId: input.purposeId,
          amount: amount.toString(),
          currency,
          referenceCode,
        },
      });
      await this.notifyAdmins('payout.requested', {
        payoutNo,
        referenceCode,
        amount: amount.toString(),
        currency,
      });
      return this.view(payout, { supplierName: supplier.name });
    }

    // User disbursement (buyer / participant / retailer refund)
    const { bankAccount, payeeName } = await this.validateUserBankAccount(
      input.bankAccountId,
      input.payeeId,
    );

    let linkedOrder: OrderRef | null = null;
    if (input.purposeType === 'order_refund') {
      linkedOrder = await this.loadOrder(input.purposeId);
      if (linkedOrder.buyerId !== input.payeeId) {
        throw this.badRequest(
          'PAYOUT_PAYEE_MISMATCH',
          'Người nhận hoàn tiền không khớp khách hàng của đơn.',
        );
      }
    }

    const payoutNo = await this.uniqueValue('payoutNo', () => `CVC-PO-${hex(6)}`);
    const referenceCode = await this.uniqueReference();

    const payout = await this.prisma.$transaction(async (tx) => {
      // Reference lock: prevent duplicate refund payouts on the same (purposeType, purposeId).
      if (input.purposeType === 'order_refund' && linkedOrder) {
        const [paidAgg, refundedAgg] = await Promise.all([
          tx.payment.aggregate({
            where: {
              purposeType: 'order',
              purposeId: linkedOrder.id,
              status: { in: PAID_PAYMENT_STATUSES },
              currency: linkedOrder.currency,
            },
            _sum: { amount: true },
          }),
          tx.payout.aggregate({
            where: {
              purposeType: 'order_refund',
              purposeId: linkedOrder.id,
              status: { in: COMMITTED_STATUSES },
            },
            _sum: { amount: true },
          }),
        ]);
        const collected = paidAgg._sum.amount ?? new Prisma.Decimal(0);
        const alreadyRefunded = refundedAgg._sum.amount ?? new Prisma.Decimal(0);
        if (alreadyRefunded.gt(0) && alreadyRefunded.gte(collected)) {
          throw this.conflict(
            'DUPLICATE_PAYOUT_PURPOSE',
            'Đơn hàng này đã có lệnh hoàn tiền đủ giá trị đã thu.',
          );
        }
        if (alreadyRefunded.plus(amount).gt(collected)) {
          throw this.conflict(
            'REFUND_EXCEEDS_COLLECTED',
            `Số tiền hoàn vượt tổng tiền đã thu của đơn (${collected} ${linkedOrder.currency}).`,
          );
        }
      } else {
        const duplicate = await tx.payout.findFirst({
          where: {
            payeeType: input.payeeType,
            payeeId: input.payeeId,
            purposeType: input.purposeType,
            purposeId: input.purposeId,
            status: { in: COMMITTED_STATUSES },
          },
          select: { id: true, payoutNo: true },
        });
        if (duplicate) {
          throw this.conflict(
            'DUPLICATE_PAYOUT_PURPOSE',
            `Đã có lệnh chi ${duplicate.payoutNo} cho mục đích và mã tham chiếu này.`,
          );
        }
      }

      // Ensure customer ledger liability covers all pending/approved customer refunds + this one.
      const availableLiability = await this.userAvailableLiability(tx, input.payeeId);
      const pendingCustomerRefunds = await tx.payout.aggregate({
        where: {
          payeeType: { in: ['buyer', 'participant', 'retailer'] },
          payeeId: input.payeeId,
          status: { in: ['PENDING', 'APPROVED', 'PROCESSING'] },
        },
        _sum: { amount: true },
      });
      const reservedRefunds = pendingCustomerRefunds._sum.amount ?? new Prisma.Decimal(0);
      if (reservedRefunds.plus(amount).gt(availableLiability)) {
        throw this.conflict(
          'INSUFFICIENT_REFUNDABLE_BALANCE',
          `Số dư khả dụng để hoàn cho người nhận (${availableLiability}) không đủ cho lệnh chi ${amount}.`,
        );
      }

      const created = await tx.payout.create({
        data: {
          payoutNo,
          payeeType: input.payeeType,
          payeeId: input.payeeId,
          bankAccountId: bankAccount.id,
          amount,
          currency,
          status: 'PENDING',
          purposeType: input.purposeType,
          purposeId: input.purposeId,
          referenceCode,
          note: input.note ?? input.reason,
        },
        include: PAYOUT_INCLUDE,
      });

      if (linkedOrder) {
        await tx.orderEvent.create({
          data: {
            orderId: linkedOrder.id,
            type: 'payout.refund_requested',
            actorId: actor.sub,
            message: `Tạo lệnh hoàn tiền ${amount} ${currency} · ${referenceCode}.`,
            data: {
              payoutId: created.id,
              payoutNo,
              referenceCode,
              amount: amount.toString(),
              reason: input.reason,
            },
          },
        });
      }
      return created;
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'payout.created',
      entityType: 'payout',
      entityId: payout.id,
      after: {
        payoutNo,
        payeeType: input.payeeType,
        payeeId: input.payeeId,
        purposeType: input.purposeType,
        purposeId: input.purposeId,
        amount: amount.toString(),
        currency,
        referenceCode,
      },
    });
    await this.notifyAdmins('payout.requested', {
      payoutNo,
      referenceCode,
      amount: amount.toString(),
      currency,
    });
    return this.view(payout, { order: linkedOrder, payeeName });
  }

  // POST /admin/payouts/:id/approve — one or two layers depending on amount.
  async approve(actor: AccessPayload, payoutId: string, input: ApprovePayoutInput) {
    const payout = await this.loadPayout(payoutId);
    if (payout.status !== 'PENDING') {
      throw this.conflict('INVALID_PAYOUT_STATE', 'Lệnh chi không còn ở trạng thái chờ duyệt.');
    }

    const threshold = await this.settings.get<number>('payouts.dualApprovalThreshold');
    const needsDual = payout.requiresSecondApproval || payout.amount.gte(threshold);
    const now = new Date();

    const updated = await this.prisma.$transaction(async (tx) => {
      if (payout.approvalCount === 0) {
        const second = needsDual;
        const changed = await tx.payout.updateMany({
          where: { id: payout.id, status: 'PENDING', approvalCount: 0 },
          data: {
            approvalCount: 1,
            requiresSecondApproval: second,
            firstApprovedById: actor.sub,
            firstApprovedAt: now,
            ...(second ? {} : { status: 'APPROVED', approvedById: actor.sub, approvedAt: now }),
            note: input.note ?? payout.note,
          },
        });
        if (changed.count === 0) {
          throw this.conflict('INVALID_PAYOUT_STATE', 'Lệnh chi vừa được xử lý bởi người khác.');
        }
        await this.addOrderEvent(tx, payout, second ? 'payout.approved_first' : 'payout.approved', {
          actorId: actor.sub,
          message: second
            ? 'Duyệt lớp 1; chờ admin tài chính thứ hai duyệt.'
            : `Đã duyệt chi ${payout.amount} ${payout.currency}.`,
          data: { payoutNo: payout.payoutNo, approvalCount: 1 },
        });
      } else if (payout.requiresSecondApproval && payout.approvalCount === 1) {
        if (payout.firstApprovedById === actor.sub) {
          throw this.conflict(
            'PAYOUT_SECOND_APPROVER_REQUIRED',
            'Người duyệt lớp 2 phải khác người duyệt lớp 1.',
          );
        }
        const changed = await tx.payout.updateMany({
          where: {
            id: payout.id,
            status: 'PENDING',
            approvalCount: 1,
            requiresSecondApproval: true,
          },
          data: {
            approvalCount: 2,
            secondApprovedById: actor.sub,
            secondApprovedAt: now,
            status: 'APPROVED',
            approvedById: actor.sub,
            approvedAt: now,
            note: input.note ?? payout.note,
          },
        });
        if (changed.count === 0) {
          throw this.conflict('INVALID_PAYOUT_STATE', 'Lệnh chi vừa được xử lý bởi người khác.');
        }
        await this.addOrderEvent(tx, payout, 'payout.approved', {
          actorId: actor.sub,
          message: `Duyệt lớp 2, lệnh chi ${payout.amount} ${payout.currency} đã được duyệt.`,
          data: { payoutNo: payout.payoutNo, approvalCount: 2 },
        });
      } else {
        throw this.conflict('INVALID_PAYOUT_STATE', 'Lệnh chi đã được duyệt đủ lớp.');
      }
      return tx.payout.findUniqueOrThrow({ where: { id: payout.id }, include: PAYOUT_INCLUDE });
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: updated.status === 'PENDING' ? 'payout.approved_layer1' : 'payout.approved',
      entityType: 'payout',
      entityId: updated.id,
      after: {
        payoutNo: updated.payoutNo,
        status: updated.status,
        approvalCount: updated.approvalCount,
      },
    });

    if (updated.status === 'PENDING') {
      await this.notifyAdmins(
        'payout.approval_pending',
        {
          payoutNo: updated.payoutNo,
          amount: updated.amount.toString(),
          currency: updated.currency,
          approvalCount: updated.approvalCount,
        },
        actor.sub,
      );
    } else {
      await this.notifyPayee(updated, 'payout.approved', {
        payoutNo: updated.payoutNo,
        amount: updated.amount.toString(),
        currency: updated.currency,
        awaitingSecondApproval: false,
      });
    }
    this.emitRealtime(updated, 'payout.approved');
    this.logger.log(
      { payoutId, status: updated.status, approvals: updated.approvalCount },
      'payout approved',
    );
    return this.view(updated, await this.contextFor(updated));
  }

  // POST /admin/payouts/:id/reject — allowed while not paid yet.
  async reject(actor: AccessPayload, payoutId: string, input: RejectPayoutInput) {
    const payout = await this.loadPayout(payoutId);
    if (!['PENDING', 'APPROVED'].includes(payout.status)) {
      throw this.conflict('INVALID_PAYOUT_STATE', 'Lệnh chi này không thể từ chối.');
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.payout.updateMany({
        where: { id: payout.id, status: payout.status },
        data: {
          status: 'REJECTED',
          approvedById: actor.sub,
          approvedAt: new Date(),
          note: input.reason,
        },
      });
      if (changed.count === 0) {
        throw this.conflict('INVALID_PAYOUT_STATE', 'Lệnh chi vừa được xử lý bởi người khác.');
      }
      await this.addOrderEvent(tx, payout, 'payout.rejected', {
        actorId: actor.sub,
        message: `Từ chối lệnh chi: ${input.reason}`,
        data: { payoutNo: payout.payoutNo, reason: input.reason },
      });
      return tx.payout.findUniqueOrThrow({ where: { id: payout.id }, include: PAYOUT_INCLUDE });
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'payout.rejected',
      entityType: 'payout',
      entityId: updated.id,
      after: { payoutNo: updated.payoutNo, reason: input.reason },
    });

    await this.notifyPayee(updated, 'payout.rejected', {
      payoutNo: updated.payoutNo,
      amount: updated.amount.toString(),
      currency: updated.currency,
      reason: input.reason,
    });
    this.emitRealtime(updated, 'payout.rejected');
    return this.view(updated, await this.contextFor(updated));
  }

  // POST /admin/payouts/:id/mark-paid — admin transferred outside the system.
  // The proof is written once and the ledger is posted exactly once.
  async markPaid(actor: AccessPayload, payoutId: string, input: MarkPayoutPaidInput) {
    const payout = await this.loadPayout(payoutId);
    if (payout.status !== 'APPROVED') {
      throw this.conflict('INVALID_PAYOUT_STATE', 'Chỉ đánh dấu đã chuyển cho lệnh đã duyệt.');
    }

    const file = await this.prisma.fileObject.findUnique({
      where: { id: input.fileObjectId },
      select: { id: true, ownerId: true, status: true, scanStatus: true, sha256: true },
    });
    if (!file) throw new NotFoundException('Tệp minh chứng chi không tồn tại.');
    if (file.ownerId !== actor.sub) {
      throw new ForbiddenException('Bạn chỉ được dùng tệp do mình tải lên.');
    }
    if (file.status !== 'READY' || file.scanStatus === 'INFECTED') {
      throw this.conflict('FILE_NOT_READY', 'Tệp minh chứng chưa sẵn sàng hoặc không an toàn.');
    }
    if (!file.sha256) {
      throw this.conflict('PROOF_FILE_UNHASHED', 'Tệp minh chứng thiếu mã băm để chống trùng.');
    }

    const [
      usedPayoutImage,
      usedWithdrawalImage,
      usedPaymentImage,
      usedPaymentFileImage,
      usedProofRef,
      usedPayoutRef,
      usedWithdrawalRef,
      usedPaymentRef,
      usedPaymentProofRef,
    ] = await Promise.all([
      this.prisma.payoutProof.findFirst({ where: { sha256: file.sha256 }, select: { id: true } }),
      this.prisma.withdrawal.findFirst({
        where: { proofSha256: file.sha256 },
        select: { id: true },
      }),
      this.prisma.paymentProof.findFirst({ where: { sha256: file.sha256 }, select: { id: true } }),
      this.prisma.paymentProofFile.findFirst({
        where: { sha256: file.sha256 },
        select: { id: true },
      }),
      this.prisma.payoutProof.findFirst({
        where: { transactionRef: input.transactionRef },
        select: { id: true },
      }),
      this.prisma.payout.findFirst({
        where: { transactionRef: input.transactionRef },
        select: { id: true },
      }),
      this.prisma.withdrawal.findFirst({
        where: { transactionRef: input.transactionRef },
        select: { id: true },
      }),
      this.prisma.paymentProofRef.findUnique({
        where: { transactionRef: input.transactionRef },
        select: { transactionRef: true },
      }),
      this.prisma.paymentProof.findFirst({
        where: { transactionRef: input.transactionRef },
        select: { id: true },
      }),
    ]);

    if (usedPayoutImage || usedWithdrawalImage || usedPaymentImage || usedPaymentFileImage) {
      throw this.conflict(
        'DUPLICATE_PROOF_IMAGE',
        'Ảnh minh chứng chi này đã được dùng cho giao dịch khác.',
      );
    }
    if (
      usedProofRef ||
      usedPayoutRef ||
      usedWithdrawalRef ||
      usedPaymentRef ||
      usedPaymentProofRef
    ) {
      throw this.conflict(
        'DUPLICATE_TRANSACTION_REF',
        'Mã giao dịch đã được dùng cho giao dịch hoặc lệnh chi khác.',
      );
    }

    const paidAt = input.paidAt ?? new Date();
    const isSupplier = payout.payeeType === 'supplier';

    let result: { ledgerTransactionId: string };
    try {
      result = await this.prisma.$transaction(async (tx) => {
        const changed = await tx.payout.updateMany({
          where: { id: payout.id, status: 'APPROVED' },
          data: {
            status: 'COMPLETED',
            paidById: actor.sub,
            paidAt,
            transactionRef: input.transactionRef,
            confirmedById: null,
            confirmedAt: null,
            note: input.note ?? payout.note,
          },
        });
        if (changed.count === 0) {
          throw this.conflict('INVALID_PAYOUT_STATE', 'Lệnh chi vừa được xử lý bởi người khác.');
        }

        await tx.payoutProof.create({
          data: {
            payoutId: payout.id,
            fileObjectId: file.id,
            sha256: file.sha256 as string,
            transactionRef: input.transactionRef,
            uploadedById: actor.sub,
            note: input.note ?? null,
          },
        });

        if (!isSupplier) {
          const available = await this.userAvailableLiability(tx, payout.payeeId);
          if (available.lt(payout.amount)) {
            throw this.conflict(
              'INSUFFICIENT_REFUNDABLE_BALANCE',
              `Số dư phải trả người nhận (${available}) không đủ để chi ${payout.amount}.`,
            );
          }
        }

        const ledger = await this.ledger.post(tx, {
          type: isSupplier ? 'PAYOUT' : 'REFUND',
          refType: 'payout',
          refId: payout.id,
          currency: payout.currency,
          createdById: actor.sub,
          idempotencyKey: `payout:${payout.id}`,
          note: isSupplier
            ? `Chi nhà cung cấp ${payout.payoutNo}`
            : `Chi hoàn tiền thủ công ${payout.payoutNo}`,
          lines: isSupplier
            ? [
                {
                  accountCode: `SUP-${payout.payeeId}`,
                  accountName: `Phải trả nhà cung cấp ${payout.payeeId}`,
                  accountType: 'LIABILITY',
                  side: 'DEBIT',
                  amount: payout.amount,
                },
                {
                  accountCode: 'CVC-BANK',
                  accountName: 'Tiền gửi ngân hàng CVC',
                  accountType: 'ASSET',
                  side: 'CREDIT',
                  amount: payout.amount,
                },
              ]
            : [
                {
                  accountCode: `CUS-${payout.payeeId}`,
                  accountName: `Khách hàng ${payout.payeeId}`,
                  accountType: 'LIABILITY',
                  side: 'DEBIT',
                  amount: payout.amount,
                },
                {
                  accountCode: 'CVC-BANK',
                  accountName: 'Tiền gửi ngân hàng CVC',
                  accountType: 'ASSET',
                  side: 'CREDIT',
                  amount: payout.amount,
                },
              ],
        });
        if (ledger.alreadyPosted) {
          throw this.conflict('PAYOUT_ALREADY_POSTED', 'Lệnh chi này đã được ghi sổ cái.');
        }

        if (!isSupplier) {
          await this.syncWalletIfPresent(tx, payout.payeeId);
        }

        await this.addOrderEvent(tx, payout, 'payout.paid', {
          actorId: actor.sub,
          message: isSupplier
            ? `Đã chuyển ${payout.amount} ${payout.currency} cho NCC.`
            : `Đã chuyển hoàn tiền ${payout.amount} ${payout.currency}.`,
          data: {
            payoutNo: payout.payoutNo,
            transactionRef: input.transactionRef,
            ledgerTransactionId: ledger.transactionId,
          },
        });
        return { ledgerTransactionId: ledger.transactionId };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const target = String(error.meta?.target ?? '');
        if (target.includes('sha256')) {
          throw this.conflict(
            'DUPLICATE_PROOF_IMAGE',
            'Ảnh minh chứng chi này đã được dùng cho giao dịch khác.',
          );
        }
        if (target.includes('transactionRef')) {
          throw this.conflict(
            'DUPLICATE_TRANSACTION_REF',
            'Mã giao dịch đã được dùng cho lệnh chi khác.',
          );
        }
      }
      throw error;
    }

    // P4.25: verify money conservation after the payout commits.
    await this.conservation.runAfter('payout.mark-paid');

    const updated = await this.loadPayout(payout.id);
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'payout.paid',
      entityType: 'payout',
      entityId: updated.id,
      after: {
        payoutNo: updated.payoutNo,
        payeeType: updated.payeeType,
        payeeId: updated.payeeId,
        amount: updated.amount.toString(),
        currency: updated.currency,
        transactionRef: input.transactionRef,
        ledgerTransactionId: result.ledgerTransactionId,
      },
    });

    await this.notifyPayee(updated, 'payout.paid', {
      payoutNo: updated.payoutNo,
      amount: updated.amount.toString(),
      currency: updated.currency,
      transactionRef: input.transactionRef,
    });
    this.emitRealtime(updated, 'payout.paid');
    this.logger.log(
      { payoutId, transactionRef: input.transactionRef, ledger: result.ledgerTransactionId },
      'payout marked paid',
    );
    return {
      ...this.view(updated, await this.contextFor(updated)),
      ledgerTransactionId: result.ledgerTransactionId,
    };
  }

  // POST /payouts/:id/confirm-received — supplier accepts the money (P4.20 route).
  async confirmReceived(actor: AccessPayload, payoutId: string, input: ConfirmPayoutReceivedInput) {
    const payout = await this.loadPayout(payoutId);
    if (payout.payeeType !== 'supplier') {
      throw new ForbiddenException('Chỉ nhà cung cấp nhận tiền được xác nhận tại đường dẫn này.');
    }
    const account = await this.prisma.supplierAccount.findUnique({
      where: { userId: actor.sub },
      select: { supplierId: true },
    });
    if (!account || account.supplierId !== payout.payeeId) {
      throw new NotFoundException(PAYOUT_NOT_FOUND);
    }
    return this.executeConfirmReceived(actor, payout, input);
  }

  // POST /me/payouts/:id/confirm-received — any payee (supplier/buyer/participant/retailer) confirms receipt.
  async confirmReceivedByPayee(
    actor: AccessPayload,
    payoutId: string,
    input: ConfirmPayoutReceivedInput,
  ) {
    const payout = await this.loadPayout(payoutId);
    await this.assertIsPayee(actor, payout);
    return this.executeConfirmReceived(actor, payout, input);
  }

  // GET /admin/payouts — finance queue with disbursement SLA & overdue filter.
  async listForAdmin(query: ListPayoutsInput) {
    const now = new Date();
    const slaHours = await this.settings.get<number>('payouts.disbursementSlaHours');
    const overdueCutoff = new Date(now.getTime() - slaHours * 3_600_000);

    const andConditions: Prisma.PayoutWhereInput[] = [];
    if (query.status) andConditions.push({ status: query.status as PayoutStatus });
    if (query.payeeType) andConditions.push({ payeeType: query.payeeType });
    if (query.purposeType) andConditions.push({ purposeType: query.purposeType });
    if (query.orderId) {
      andConditions.push({
        purposeType: { in: ['order', 'order_refund'] },
        purposeId: query.orderId,
      });
    }
    if (query.overdueOnly) {
      andConditions.push(this.overdueWhereClause(overdueCutoff, query.status));
    }
    const where: Prisma.PayoutWhereInput = andConditions.length > 0 ? { AND: andConditions } : {};

    const [total, rows, overdueCount, pendingCount, approvedCount] = await this.prisma.$transaction(
      [
        this.prisma.payout.count({ where }),
        this.prisma.payout.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }],
          skip: (query.page - 1) * query.limit,
          take: query.limit,
          include: PAYOUT_INCLUDE,
        }),
        this.prisma.payout.count({ where: this.overdueWhereClause(overdueCutoff) }),
        this.prisma.payout.count({ where: { status: 'PENDING' } }),
        this.prisma.payout.count({ where: { status: 'APPROVED' } }),
      ],
    );

    const orderIds = [
      ...new Set(
        rows
          .filter(
            (row) =>
              (row.purposeType === 'order' || row.purposeType === 'order_refund') && row.purposeId,
          )
          .map((row) => row.purposeId as string),
      ),
    ];
    const supplierIds = [
      ...new Set(rows.filter((row) => row.payeeType === 'supplier').map((row) => row.payeeId)),
    ];
    const userIds = [
      ...new Set(rows.filter((row) => row.payeeType !== 'supplier').map((row) => row.payeeId)),
    ];

    const [orders, suppliers, users] = await Promise.all([
      orderIds.length > 0
        ? this.prisma.order.findMany({
            where: { id: { in: orderIds } },
            select: { id: true, orderNo: true, buyerId: true, supplierId: true, status: true },
          })
        : Promise.resolve([]),
      supplierIds.length > 0
        ? this.prisma.supplier.findMany({
            where: { id: { in: supplierIds } },
            select: { id: true, name: true },
          })
        : Promise.resolve([]),
      userIds.length > 0
        ? this.prisma.user.findMany({
            where: { id: { in: userIds } },
            select: { id: true, email: true, profile: { select: { displayName: true } } },
          })
        : Promise.resolve([]),
    ]);

    const orderById = new Map(orders.map((order) => [order.id, order]));
    const supplierById = new Map(suppliers.map((supplier) => [supplier.id, supplier]));
    const userById = new Map(users.map((user) => [user.id, user]));

    return {
      items: rows.map((row) => ({
        ...this.view(row, {
          order: row.purposeId ? (orderById.get(row.purposeId) ?? null) : null,
          supplierName: supplierById.get(row.payeeId)?.name ?? null,
          payeeName:
            row.payeeType === 'supplier'
              ? (supplierById.get(row.payeeId)?.name ?? null)
              : (userById.get(row.payeeId)?.profile?.displayName ??
                userById.get(row.payeeId)?.email ??
                null),
        }),
        sla: this.computeSla(row, slaHours, now),
      })),
      summary: {
        overdueCount,
        pendingApprovalCount: pendingCount,
        awaitingTransferCount: approvedCount,
        slaHours,
      },
      page: query.page,
      limit: query.limit,
      total,
    };
  }

  // GET /admin/payouts/:id — finance detail view + presigned proof URL if paid.
  async detailForAdmin(actor: AccessPayload, payoutId: string) {
    const payout = await this.loadPayout(payoutId);
    const slaHours = await this.settings.get<number>('payouts.disbursementSlaHours');
    const context = await this.contextFor(payout);
    const latestProof = payout.proofs[0] ?? null;
    let proofUrl: string | null = null;
    if (
      payout.status === 'COMPLETED' &&
      latestProof?.fileObjectId &&
      latestProof.fileObject?.scanStatus === 'CLEAN'
    ) {
      const signed = await this.files
        .presignAuthorized(actor, latestProof.fileObjectId, 'original')
        .catch(() => null);
      proofUrl = signed?.url ?? null;
    }
    return {
      ...this.view(payout, context),
      sla: this.computeSla(payout, slaHours, new Date()),
      proofUrl,
    };
  }

  // GET /payouts/:id — supplier account or CVC staff.
  async detail(actor: AccessPayload, payoutId: string) {
    const payout = await this.loadPayout(payoutId);
    await this.assertStaffOrSupplier(actor, payout);
    return this.view(payout, await this.contextFor(payout));
  }

  // GET /payouts/:id/proof — supplier account or CVC staff downloads disbursement proof.
  async proofUrlForStaffOrSupplier(actor: AccessPayload, payoutId: string) {
    const payout = await this.loadPayout(payoutId);
    await this.assertStaffOrSupplier(actor, payout);
    return this.presignPayoutProof(actor, payout);
  }

  // GET /me/payouts — list payouts belonging to the caller (supplier or user).
  async listForPayee(actor: AccessPayload, query: ListMyPayoutsInput) {
    const supplierAccount = await this.prisma.supplierAccount.findUnique({
      where: { userId: actor.sub },
      select: { supplierId: true },
    });
    const orPayee: Prisma.PayoutWhereInput[] = [
      { payeeType: { in: ['buyer', 'participant', 'retailer'] }, payeeId: actor.sub },
    ];
    if (supplierAccount) {
      orPayee.push({ payeeType: 'supplier', payeeId: supplierAccount.supplierId });
    }
    const where: Prisma.PayoutWhereInput = {
      OR: orPayee,
      ...(query.status ? { status: query.status as PayoutStatus } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.payout.count({ where }),
      this.prisma.payout.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: PAYOUT_INCLUDE,
      }),
    ]);
    return {
      items: rows.map((row) => this.view(row, {})),
      page: query.page,
      limit: query.limit,
      total,
    };
  }

  // GET /me/payouts/:id — payee detail view.
  async detailForPayee(actor: AccessPayload, payoutId: string) {
    const payout = await this.loadPayout(payoutId);
    await this.assertIsPayee(actor, payout);
    return this.view(payout, await this.contextFor(payout));
  }

  // GET /me/payouts/:id/proof — payee views/downloads disbursement proof image.
  async proofUrlForPayee(actor: AccessPayload, payoutId: string) {
    const payout = await this.loadPayout(payoutId);
    await this.assertIsPayee(actor, payout);
    return this.presignPayoutProof(actor, payout);
  }

  // --------------------------------------------------------- cron sweeps

  // Cron sweep: transfers older than N days without payee confirmation.
  async autoConfirm(now = new Date()): Promise<{ confirmed: number }> {
    const days = await this.settings.get<number>('payouts.autoConfirmDays');
    const cutoff = new Date(now.getTime() - days * 86_400_000);
    const rows = await this.prisma.payout.findMany({
      where: {
        status: 'COMPLETED',
        confirmedAt: null,
        paidAt: { lt: cutoff },
      },
      select: { id: true, payoutNo: true, purposeType: true, purposeId: true },
      take: 100,
    });

    let confirmed = 0;
    for (const row of rows) {
      const done = await this.prisma.$transaction(async (tx) => {
        const changed = await tx.payout.updateMany({
          where: { id: row.id, confirmedAt: null },
          data: { confirmedById: 'SYSTEM', confirmedAt: now },
        });
        if (changed.count === 0) return false;
        if ((row.purposeType === 'order' || row.purposeType === 'order_refund') && row.purposeId) {
          await tx.orderEvent.create({
            data: {
              orderId: row.purposeId,
              type: 'payout.auto_confirmed',
              actorId: null,
              message: `Tự xác nhận lệnh chi ${row.payoutNo} sau ${days} ngày.`,
              data: { payoutId: row.id, autoConfirmed: true },
            },
          });
        }
        return true;
      });
      if (done) confirmed += 1;
    }
    return { confirmed };
  }

  // P5.13 cron sweep: remind finance admins when PENDING or APPROVED payouts breach SLA.
  async remindOverdue(now = new Date()): Promise<{ reminded: number }> {
    const slaHours = await this.settings.get<number>('payouts.disbursementSlaHours');
    const cutoff = new Date(now.getTime() - slaHours * 3_600_000);
    const cooldown = new Date(now.getTime() - 24 * 3_600_000);

    const overdue = await this.prisma.payout.findMany({
      where: {
        AND: [
          this.overdueWhereClause(cutoff),
          {
            OR: [{ lastOverdueRemindedAt: null }, { lastOverdueRemindedAt: { lt: cooldown } }],
          },
        ],
      },
      select: { id: true, payoutNo: true },
      orderBy: { createdAt: 'asc' },
      take: 50,
    });
    if (overdue.length === 0) return { reminded: 0 };

    await this.prisma.payout.updateMany({
      where: { id: { in: overdue.map((row) => row.id) } },
      data: { lastOverdueRemindedAt: now },
    });
    await this.notifyAdmins('payout.overdue_reminder', {
      count: overdue.length,
      slaHours,
      payoutNos: overdue
        .slice(0, 10)
        .map((row) => row.payoutNo)
        .join(', '),
    });
    this.logger.log({ reminded: overdue.length, slaHours }, 'overdue payouts reminded');
    return { reminded: overdue.length };
  }

  // ---------------------------------------------------------------- helpers

  private async executeConfirmReceived(
    actor: AccessPayload,
    payout: PayoutWithRelations,
    input: ConfirmPayoutReceivedInput,
  ) {
    if (payout.status !== 'COMPLETED') {
      throw this.conflict('PAYOUT_NOT_PAID', 'Lệnh chi chưa được chuyển tiền.');
    }
    if (payout.confirmedAt) {
      return {
        ...this.view(payout, await this.contextFor(payout)),
        alreadyConfirmed: true,
      };
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.payout.updateMany({
        where: { id: payout.id, confirmedAt: null },
        data: {
          confirmedById: actor.sub,
          confirmedAt: new Date(),
          ...(input.note ? { note: input.note } : {}),
        },
      });
      if (changed.count === 0) {
        return tx.payout.findUniqueOrThrow({ where: { id: payout.id }, include: PAYOUT_INCLUDE });
      }
      await this.addOrderEvent(tx, payout, 'payout.confirmed', {
        actorId: actor.sub,
        message: 'Bên nhận xác nhận đã nhận tiền.',
        data: { payoutNo: payout.payoutNo, transactionRef: payout.transactionRef },
      });
      return tx.payout.findUniqueOrThrow({ where: { id: payout.id }, include: PAYOUT_INCLUDE });
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'payout.confirmed',
      entityType: 'payout',
      entityId: updated.id,
      after: { payoutNo: updated.payoutNo, payeeType: updated.payeeType },
    });

    await this.notifyAdmins('payout.confirmed', {
      payoutNo: updated.payoutNo,
      amount: updated.amount.toString(),
      currency: updated.currency,
    });
    this.emitRealtime(updated, 'payout.confirmed');
    return { ...this.view(updated, await this.contextFor(updated)), alreadyConfirmed: false };
  }

  private async presignPayoutProof(actor: AccessPayload, payout: PayoutWithRelations) {
    const latestProof = payout.proofs[0] ?? null;
    if (payout.status !== 'COMPLETED' || !latestProof?.fileObjectId) {
      throw this.conflict(
        'PAYOUT_PROOF_NOT_AVAILABLE',
        'Chưa có ảnh minh chứng chi cho khoản chi này.',
      );
    }
    const signed = await this.files.presignAuthorized(actor, latestProof.fileObjectId, 'original');
    return {
      url: signed.url,
      expiresIn: signed.expiresIn,
      payoutId: payout.id,
      payoutNo: payout.payoutNo,
      transactionRef: latestProof.transactionRef ?? payout.transactionRef,
    };
  }

  private async assertStaffOrSupplier(
    actor: AccessPayload,
    payout: PayoutWithRelations,
  ): Promise<void> {
    const staff =
      actor.role === Role.Admin || actor.role === Role.Sales || actor.role === Role.Inspector;
    if (staff) return;
    const account = await this.prisma.supplierAccount.findUnique({
      where: { userId: actor.sub },
      select: { supplierId: true },
    });
    if (!account || payout.payeeType !== 'supplier' || account.supplierId !== payout.payeeId) {
      throw new NotFoundException(PAYOUT_NOT_FOUND);
    }
  }

  private async assertIsPayee(actor: AccessPayload, payout: PayoutWithRelations): Promise<void> {
    if (actor.role === Role.Admin) return;
    if (payout.payeeType === 'supplier') {
      const account = await this.prisma.supplierAccount.findUnique({
        where: { userId: actor.sub },
        select: { supplierId: true },
      });
      if (account && account.supplierId === payout.payeeId) return;
      throw new NotFoundException(PAYOUT_NOT_FOUND);
    }
    if (payout.payeeId === actor.sub) return;
    throw new NotFoundException(PAYOUT_NOT_FOUND);
  }

  private overdueWhereClause(cutoff: Date, explicitStatus?: PayoutStatus): Prisma.PayoutWhereInput {
    if (explicitStatus === 'PENDING') {
      return { status: 'PENDING', createdAt: { lt: cutoff } };
    }
    if (explicitStatus === 'APPROVED') {
      return {
        status: 'APPROVED',
        OR: [{ approvedAt: { lt: cutoff } }, { approvedAt: null, createdAt: { lt: cutoff } }],
      };
    }
    return {
      OR: [
        { status: 'PENDING', createdAt: { lt: cutoff } },
        {
          status: 'APPROVED',
          OR: [{ approvedAt: { lt: cutoff } }, { approvedAt: null, createdAt: { lt: cutoff } }],
        },
      ],
    };
  }

  private computeSla(payout: PayoutWithRelations, slaHours: number, now: Date) {
    const isOpen = OPEN_DISBURSEMENT_STATUSES.includes(payout.status);
    const anchor =
      payout.status === 'APPROVED' ? (payout.approvedAt ?? payout.createdAt) : payout.createdAt;
    const slaDueAt = new Date(anchor.getTime() + slaHours * 3_600_000);
    const diffMs = now.getTime() - slaDueAt.getTime();
    const isOverdue = isOpen && diffMs > 0;
    return {
      slaHours,
      anchorAt: anchor,
      slaDueAt,
      isOverdue,
      overdueMinutes: isOverdue ? Math.ceil(diffMs / 60_000) : 0,
      remainingMinutes: isOpen && diffMs < 0 ? Math.ceil(-diffMs / 60_000) : 0,
      highlight: isOverdue
        ? ('danger' as const)
        : isOpen
          ? ('warning' as const)
          : ('normal' as const),
    };
  }

  private async loadPayout(payoutId: string): Promise<PayoutWithRelations> {
    const payout = await this.prisma.payout.findUnique({
      where: { id: payoutId },
      include: PAYOUT_INCLUDE,
    });
    if (!payout) throw new NotFoundException(PAYOUT_NOT_FOUND);
    return payout;
  }

  private async loadOrder(orderId: string): Promise<OrderRef> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        orderNo: true,
        buyerId: true,
        supplierId: true,
        status: true,
        totalAmount: true,
        currency: true,
      },
    });
    if (!order) throw new NotFoundException(ORDER_NOT_FOUND);
    return order;
  }

  private async loadSupplier(supplierId: string): Promise<SupplierRef | null> {
    const supplier = await this.prisma.supplier.findUnique({
      where: { id: supplierId },
      select: {
        id: true,
        name: true,
        contactName: true,
        accounts: { select: { userId: true } },
      },
    });
    if (!supplier) return null;
    return {
      id: supplier.id,
      name: supplier.name,
      contactName: supplier.contactName,
      userIds: supplier.accounts.map((account) => account.userId),
    };
  }

  // The receiving account must belong to a supplier user and the holder name
  // must match the verified supplier profile (P4.20 / P5.13 rule).
  private async validateBankAccount(bankAccountId: string, supplier: SupplierRef) {
    const account = await this.prisma.bankAccount.findUnique({
      where: { id: bankAccountId },
      select: {
        id: true,
        userId: true,
        bankName: true,
        holderName: true,
        accountNoLast4: true,
        verificationStatus: true,
      },
    });
    if (!account) throw new NotFoundException('Tài khoản nhận tiền không tồn tại.');
    if (!account.userId || !supplier.userIds.includes(account.userId)) {
      throw this.badRequest(
        'PAYOUT_BANK_ACCOUNT_NOT_VERIFIED',
        'Tài khoản nhận tiền không thuộc người dùng đã xác minh của nhà cung cấp.',
      );
    }
    if (account.verificationStatus && account.verificationStatus !== 'VERIFIED') {
      throw this.conflict(
        'PAYOUT_BANK_ACCOUNT_PENDING_VERIFICATION',
        'Tài khoản nhận tiền của nhà cung cấp đang chờ xác minh lại trước khi chi tiền.',
      );
    }
    const allowed = [supplier.name, supplier.contactName].filter((value): value is string =>
      Boolean(value),
    );
    if (!holderNameMatches(account.holderName, allowed)) {
      throw this.badRequest(
        'PAYOUT_HOLDER_MISMATCH',
        'Tên chủ tài khoản không khớp hồ sơ nhà cung cấp đã xác minh.',
      );
    }
    return account;
  }

  // P5.13: user recipient bank account must belong to the user, have APPROVED KYC & profile,
  // and its holderName must match the verified profile name.
  private async validateUserBankAccount(bankAccountId: string, userId: string) {
    const [account, user, approvedKyc] = await Promise.all([
      this.prisma.bankAccount.findUnique({
        where: { id: bankAccountId },
        select: {
          id: true,
          userId: true,
          bankName: true,
          holderName: true,
          accountNoLast4: true,
        },
      }),
      this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          email: true,
          profile: { select: { displayName: true, representativeName: true } },
        },
      }),
      this.prisma.kycSubmission.findFirst({
        where: { userId, status: 'APPROVED' },
        select: { id: true },
      }),
    ]);
    if (!user) throw new NotFoundException('Người nhận không tồn tại.');
    if (!account) throw new NotFoundException('Tài khoản nhận tiền không tồn tại.');
    if (account.userId !== userId) {
      throw this.badRequest(
        'PAYOUT_BANK_ACCOUNT_NOT_VERIFIED',
        'Tài khoản nhận tiền không thuộc hồ sơ của người nhận.',
      );
    }
    const candidates = [user.profile?.displayName, user.profile?.representativeName].filter(
      (value): value is string => Boolean(value && value.trim().length > 0),
    );
    if (!approvedKyc || candidates.length === 0) {
      throw this.badRequest(
        'PAYOUT_BANK_ACCOUNT_NOT_VERIFIED',
        'Người nhận chưa hoàn tất xác minh KYC hoặc hồ sơ tên chủ tài khoản.',
      );
    }
    if (!holderNameMatches(account.holderName, candidates)) {
      throw this.badRequest(
        'PAYOUT_HOLDER_MISMATCH',
        'Tên chủ tài khoản không khớp hồ sơ người nhận đã xác minh.',
      );
    }
    return { bankAccount: account, payeeName: candidates[0] };
  }

  private async userAvailableLiability(
    tx: Prisma.TransactionClient,
    userId: string,
  ): Promise<Prisma.Decimal> {
    const [account, wallet] = await Promise.all([
      tx.ledgerAccount.findUnique({
        where: { code: `CUS-${userId}` },
        select: { id: true },
      }),
      tx.wallet.findUnique({
        where: { userId },
        select: { heldBalance: true },
      }),
    ]);
    if (!account) return new Prisma.Decimal(0);
    const sums = await tx.ledgerEntry.groupBy({
      by: ['side'],
      where: { accountId: account.id },
      _sum: { amount: true },
    });
    let credit = new Prisma.Decimal(0);
    let debit = new Prisma.Decimal(0);
    for (const row of sums) {
      const val = row._sum.amount ?? new Prisma.Decimal(0);
      if (row.side === 'CREDIT') credit = credit.plus(val);
      else debit = debit.plus(val);
    }
    const ledgerBalance = credit.minus(debit);
    const held = wallet?.heldBalance ?? new Prisma.Decimal(0);
    const available = ledgerBalance.minus(held);
    return available.gt(0) ? available : new Prisma.Decimal(0);
  }

  private async syncWalletIfPresent(tx: Prisma.TransactionClient, userId: string): Promise<void> {
    const wallet = await tx.wallet.findUnique({ where: { userId }, select: { id: true } });
    if (!wallet) return;
    const account = await tx.ledgerAccount.findUnique({
      where: { code: `CUS-${userId}` },
      select: { id: true },
    });
    if (!account) return;
    const sums = await tx.ledgerEntry.groupBy({
      by: ['side'],
      where: { accountId: account.id },
      _sum: { amount: true },
    });
    let credit = new Prisma.Decimal(0);
    let debit = new Prisma.Decimal(0);
    for (const row of sums) {
      const val = row._sum.amount ?? new Prisma.Decimal(0);
      if (row.side === 'CREDIT') credit = credit.plus(val);
      else debit = debit.plus(val);
    }
    await tx.wallet.update({
      where: { userId },
      data: { balance: credit.minus(debit) },
    });
  }

  private async contextFor(payout: PayoutWithRelations) {
    const isOrderPurpose = payout.purposeType === 'order' || payout.purposeType === 'order_refund';
    const [order, supplier, user] = await Promise.all([
      isOrderPurpose && payout.purposeId
        ? this.prisma.order.findUnique({
            where: { id: payout.purposeId },
            select: { id: true, orderNo: true, buyerId: true, supplierId: true, status: true },
          })
        : Promise.resolve(null),
      payout.payeeType === 'supplier' ? this.loadSupplier(payout.payeeId) : Promise.resolve(null),
      payout.payeeType !== 'supplier'
        ? this.prisma.user.findUnique({
            where: { id: payout.payeeId },
            select: { email: true, profile: { select: { displayName: true } } },
          })
        : Promise.resolve(null),
    ]);
    return {
      order,
      supplierName: supplier?.name ?? null,
      payeeName:
        payout.payeeType === 'supplier'
          ? (supplier?.name ?? null)
          : (user?.profile?.displayName ?? user?.email ?? null),
    };
  }

  private async addOrderEvent(
    tx: Prisma.TransactionClient,
    payout: PayoutWithRelations,
    type: string,
    payload: { actorId: string | null; message: string; data: Record<string, unknown> },
  ): Promise<void> {
    if (
      (payout.purposeType !== 'order' && payout.purposeType !== 'order_refund') ||
      !payout.purposeId
    ) {
      return;
    }
    await tx.orderEvent.create({
      data: {
        orderId: payout.purposeId,
        type,
        actorId: payload.actorId,
        message: payload.message,
        data: { payoutId: payout.id, ...payload.data },
      },
    });
  }

  private view(
    payout: PayoutWithRelations,
    extras: {
      order?: { id: string; orderNo: string; status?: string } | null;
      supplierName?: string | null;
      payeeName?: string | null;
    },
  ) {
    return {
      id: payout.id,
      payoutNo: payout.payoutNo,
      status: payout.status,
      payeeType: payout.payeeType,
      payeeId: payout.payeeId,
      purposeType: payout.purposeType,
      purposeId: payout.purposeId,
      supplierName: extras.supplierName ?? null,
      payeeName: extras.payeeName ?? extras.supplierName ?? null,
      order: extras.order
        ? { id: extras.order.id, orderNo: extras.order.orderNo, status: extras.order.status }
        : null,
      amount: payout.amount,
      currency: payout.currency,
      referenceCode: payout.referenceCode,
      requiresSecondApproval: payout.requiresSecondApproval,
      approvalCount: payout.approvalCount,
      firstApprovedById: payout.firstApprovedById,
      firstApprovedAt: payout.firstApprovedAt,
      secondApprovedById: payout.secondApprovedById,
      secondApprovedAt: payout.secondApprovedAt,
      approvedById: payout.approvedById,
      approvedAt: payout.approvedAt,
      paidById: payout.paidById,
      paidAt: payout.paidAt,
      transactionRef: payout.transactionRef,
      confirmedById: payout.confirmedById,
      confirmedAt: payout.confirmedAt,
      note: payout.note,
      bankAccount: payout.bankAccount
        ? {
            id: payout.bankAccount.id,
            bankName: payout.bankAccount.bankName,
            holderName: payout.bankAccount.holderName,
            accountNoMasked: `****${payout.bankAccount.accountNoLast4}`,
          }
        : null,
      proofs: payout.proofs.map((proof) => ({
        id: proof.id,
        fileObjectId: proof.fileObjectId,
        transactionRef: proof.transactionRef,
        note: proof.note,
        uploadedById: proof.uploadedById,
        available: payout.status === 'COMPLETED' && Boolean(proof.fileObjectId),
        downloadPath:
          payout.status === 'COMPLETED' && proof.fileObjectId
            ? `/api/v1/me/payouts/${payout.id}/proof`
            : null,
        createdAt: proof.createdAt,
      })),
      createdAt: payout.createdAt,
      updatedAt: payout.updatedAt,
    };
  }

  private async uniqueReference(tx?: Prisma.TransactionClient): Promise<string> {
    const client = tx ?? this.prisma;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code = `PO${hex(6)}`;
      const exists = await client.payout.findUnique({
        where: { referenceCode: code },
        select: { id: true },
      });
      if (!exists) return code;
    }
    throw this.conflict('REFERENCE_GENERATION_FAILED', 'Không tạo được mã tham chiếu, thử lại.');
  }

  private async uniqueValue(field: 'payoutNo', make: () => string): Promise<string> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const value = make();
      const exists = await this.prisma.payout.findUnique({
        where: { [field]: value } as Prisma.PayoutWhereUniqueInput,
        select: { id: true },
      });
      if (!exists) return value;
    }
    throw this.conflict('REFERENCE_GENERATION_FAILED', 'Không tạo được mã lệnh chi, thử lại.');
  }

  private async notifyPayee(
    payout: PayoutWithRelations,
    event: string,
    data: Record<string, unknown>,
  ): Promise<void> {
    if (payout.payeeType === 'supplier') {
      await this.notifySupplier(payout.payeeId, event, data);
      return;
    }
    await this.notifications.emit(event, payout.payeeId, data);
  }

  private async notifySupplier(
    supplierId: string,
    event: string,
    data: Record<string, unknown>,
  ): Promise<void> {
    const supplier = await this.loadSupplier(supplierId);
    if (!supplier) return;
    for (const userId of supplier.userIds) {
      await this.notifications.emit(event, userId, data);
    }
  }

  private async notifyAdmins(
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

  private emitRealtime(payout: PayoutWithRelations, event: string): void {
    if (
      (payout.purposeType !== 'order' && payout.purposeType !== 'order_refund') ||
      !payout.purposeId
    ) {
      return;
    }
    void this.prisma.dealRoom
      .findUnique({ where: { orderId: payout.purposeId }, select: { id: true } })
      .then((room) => {
        if (!room) return;
        this.realtime.toDealRoom(room.id, event, {
          orderId: payout.purposeId,
          payoutId: payout.id,
          status: payout.status,
        });
      })
      .catch(() => undefined);
  }

  private badRequest(code: string, message: string): BadRequestException {
    return new BadRequestException({ code, message });
  }

  private conflict(code: string, message: string): ConflictException {
    return new ConflictException({ code, message });
  }
}

function hex(bytes: number): string {
  return randomBytes(bytes).toString('hex').toUpperCase();
}
