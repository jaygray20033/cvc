import { randomBytes } from 'node:crypto';

import {
  hasParticipationPaid,
  holdsParticipationCapacity,
  type ParticipationActorRole,
  type ParticipationStatusCode,
  participationTransition,
  PAYMENT_STATUS_LABELS,
  RECEIVING_ACCOUNT_WARNING,
  resolveBankBin,
  Role,
} from '@cvc/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ContractType, type PaymentStatus, Prisma } from '@prisma/client';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { ConservationService } from '../common/ledger/conservation.service';
import { LedgerService } from '../common/ledger/ledger.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ReceivingAccountsService } from '../payments/receiving-accounts.service';
import { VietQrService } from '../payments/vietqr.service';
import { PrismaService } from '../prisma/prisma.service';
import { SystemSettingsService } from '../settings/system-settings.service';
import {
  type ContractVariables,
  DEFAULT_RISK_WARNING,
  formatDateVn,
  formatVnd,
  renderContractTemplate,
} from './participation-contract';
import type {
  ApproveParticipationPaymentInput,
  CancelParticipationInput,
  ListParticipationsQueryInput,
  ParticipationProofInput,
  RejectParticipationPaymentInput,
  RequestParticipationPaymentInput,
  SignParticipationInput,
} from './participations.dto';

// P4.32 — sign the participation agreement, pay by bank transfer and let
// finance approve the proof. A slot only becomes ACTIVE after approval, and a
// slot that is cancelled or expires gives its units back to the lot once (the
// conditional update below is the single release point).
const PARTICIPATION_NOT_FOUND = 'Không tìm thấy lượt tham gia lô.';
const ACTIVE_PAYMENT_STATUSES: PaymentStatus[] = ['AWAITING_PROOF', 'PROOF_SUBMITTED'];
const PAID_PAYMENT_STATUSES: PaymentStatus[] = ['CONFIRMED', 'APPROVED', 'PARTIAL'];

const PAYMENT_INCLUDE = Prisma.validator<Prisma.PaymentInclude>()({
  receivingAccount: true,
  proofs: { orderBy: { createdAt: 'desc' } },
});

type PaymentWithRelations = Prisma.PaymentGetPayload<{ include: typeof PAYMENT_INCLUDE }>;

interface ParticipationRef {
  id: string;
  campaignId: string;
  userId: string;
  unitsBought: number;
  amountPaid: Prisma.Decimal;
  currency: string;
  status: ParticipationStatusCode;
  signedAt: Date | null;
  payDueAt: Date | null;
  paidAt: Date | null;
  expiredAt: Date | null;
  allowanceReleasedAt: Date | null;
}

export interface ReleaseOutcome {
  released: boolean;
  refunded: number;
  alreadyReleased: boolean;
}

@Injectable()
export class ParticipationsService {
  private readonly logger = new Logger(ParticipationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly settings: SystemSettingsService,
    private readonly notifications: NotificationsService,
    private readonly ledger: LedgerService,
    private readonly conservation: ConservationService,
    private readonly receivingAccounts: ReceivingAccountsService,
    private readonly vietQr: VietQrService,
  ) {}

  // P5.8 / DoD Phase 5: 1-click instant sign is strictly limited to test / simulation
  // environments; production & standard runtime require signing via ContractProvider.
  private assertSimulatedSignAllowed(): void {
    const nodeEnv = this.config.get<string>('app.nodeEnv', 'development');
    const enableSimulation = this.config.get<boolean>('app.enableSimulation', false);
    const allowed =
      nodeEnv !== 'production' &&
      process.env.DISABLE_SIMULATED_SIGN !== '1' &&
      (nodeEnv === 'test' || Boolean(process.env.JEST_WORKER_ID) || enableSimulation);
    if (!allowed) {
      throw this.conflict(
        'SIMULATED_SIGN_DISABLED',
        'Đường ký nhanh giả lập chỉ cho phép trong môi trường test. Vui lòng thực hiện ký hợp đồng qua ContractProvider.',
      );
    }
  }

  // ---------------------------------------------------- contract + sign (P4.32)

  // GET /participations/:id/contract — the agreement text the buyer signs.
  async contractText(actor: AccessPayload, participationId: string) {
    const participation = await this.loadParticipation(participationId);
    this.assertCanView(participation, actor);
    const template = await this.loadTemplate();
    const vars = await this.templateVars(participation);
    const existing = await this.prisma.contract.findFirst({
      where: { ownerType: 'participation', ownerId: participationId },
      orderBy: { createdAt: 'desc' },
      select: { id: true, providerRef: true, status: true },
    });
    return {
      participationId,
      templateId: template.id,
      templateVersion: template.version,
      contractNo: existing?.providerRef ?? null,
      contractStatus: existing?.status ?? null,
      amountPayable: this.payableAmount(participation).toNumber(),
      paymentDueDays: vars.paymentDueDays,
      content: renderContractTemplate(template.content, {
        ...vars,
        contractNo: existing?.providerRef,
      }),
    };
  }

  // POST /participations/:id/sign — test/simulation instant sign shortcut (P5.8).
  async sign(actor: AccessPayload, participationId: string, input: SignParticipationInput) {
    this.assertSimulatedSignAllowed();
    const participation = await this.loadParticipation(participationId);
    if (participation.userId !== actor.sub) {
      throw new ForbiddenException('Chỉ người tham gia mới ký thỏa thuận của mình.');
    }
    this.assertTransition(participation.status, 'PENDING_PAYMENT', actorRole(actor));

    const template = await this.loadTemplate();
    const paymentDueDays = await this.paymentDueDays();
    const contractNo = `CVC-PT-${hex(5)}`;
    const vars = await this.templateVars(participation);
    const content = renderContractTemplate(template.content, { ...vars, contractNo });
    const payable = this.payableAmount(participation);
    const now = new Date();
    const payDueAt = new Date(now.getTime() + paymentDueDays * 86_400_000);

    const signed = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.participation.updateMany({
        where: { id: participation.id, status: participation.status },
        data: { status: 'PENDING_PAYMENT', signedAt: now, payDueAt },
      });
      if (changed.count === 0) {
        throw this.conflict(
          'PARTICIPATION_CHANGED',
          'Lượt tham gia vừa thay đổi trạng thái, vui lòng tải lại.',
        );
      }
      const contract = await tx.contract.create({
        data: {
          ownerType: 'participation',
          ownerId: participation.id,
          templateId: template.id,
          templateVersion: template.version,
          status: 'PENDING_SIGNATURE',
          providerRef: contractNo,
          versions: { create: { version: 1, content } },
          parties: {
            create: [
              {
                role: 'buyer',
                displayName: vars.participantName as string,
                userId: participation.userId,
              },
              { role: 'cvc', displayName: 'Công ty TNHH CVC' },
            ],
          },
        },
        select: { id: true, parties: { select: { id: true, role: true } } },
      });
      const buyerParty = contract.parties.find((party) => party.role === 'buyer');
      if (buyerParty) {
        await tx.contractSignature.create({
          data: {
            contractId: contract.id,
            partyId: buyerParty.id,
            method: input.method,
            signedByUserId: actor.sub,
            signedAt: now,
          },
        });
      }
      await tx.contract.update({
        where: { id: contract.id },
        data: { status: 'SIGNED' },
        select: { id: true },
      });
      await tx.campaignStageLog.create({
        data: {
          campaignId: participation.campaignId,
          stage: participation.campaign.stage,
          actorId: actor.sub,
          note: `Ký thỏa thuận ${contractNo}: ${participation.unitsBought} đơn vị / ${vars.totalAmount} VND, hạn thanh toán ${formatDateVn(payDueAt)}.`,
        },
      });
      return { contractId: contract.id };
    });

    await this.notifications.emit('participation.signed', participation.userId, {
      campaignName: participation.campaign.name,
      units: participation.unitsBought,
      amountPayable: vars.totalAmount,
      payDueDate: formatDateVn(payDueAt),
    });
    this.logger.log(
      { participationId, actor: actor.sub, contractNo },
      'participation agreement signed',
    );
    return {
      participationId,
      status: 'PENDING_PAYMENT' as const,
      contractId: signed.contractId,
      contractNo,
      signedAt: now.toISOString(),
      payDueAt: payDueAt.toISOString(),
      amountPayable: payable.toNumber(),
      paymentDueDays,
    };
  }

  // ------------------------------------------------------- payment + approval

  // POST /participations/:id/pay — bank transfer request with a unique memo.
  async requestPayment(
    actor: AccessPayload,
    participationId: string,
    input: RequestParticipationPaymentInput,
  ) {
    const participation = await this.loadParticipation(participationId);
    if (participation.userId !== actor.sub) {
      throw new ForbiddenException('Chỉ người tham gia mới tạo yêu cầu thanh toán.');
    }
    if (participation.status !== 'PENDING_PAYMENT') {
      throw this.conflict(
        'PARTICIPATION_NOT_READY_FOR_PAYMENT',
        'Cần ký thỏa thuận trước khi thanh toán (và lượt tham gia chưa hết hạn).',
      );
    }

    const existing = await this.prisma.payment.findFirst({
      where: { purposeType: 'participation', purposeId: participation.id },
      orderBy: { createdAt: 'desc' },
      include: PAYMENT_INCLUDE,
    });
    if (existing && ACTIVE_PAYMENT_STATUSES.includes(existing.status)) {
      return { participationId, payment: this.paymentView(existing), reused: true };
    }

    const payable = this.payableAmount(participation);
    const remaining = payable.minus(participation.amountPaid);
    if (remaining.lte(0)) {
      throw this.conflict('PAYMENT_ALREADY_COVERED', 'Lượt tham gia đã được thanh toán đủ.');
    }
    const receivingAccount = await this.receivingAccounts.resolveActiveForPurpose('PURCHASE');
    if (!receivingAccount) {
      throw this.conflict(
        'NO_RECEIVING_ACCOUNT',
        'Chưa có tài khoản nhận tiền đang hoạt động; liên hệ admin.',
      );
    }
    const dueAt =
      participation.payDueAt ?? new Date(Date.now() + (await this.paymentDueDays()) * 86_400_000);

    const payment = await this.prisma.payment.create({
      data: {
        paymentNo: await this.uniqueValue('paymentNo', () => `CVC-PAY-${hex(6)}`),
        userId: participation.userId,
        purposeType: 'participation',
        purposeId: participation.id,
        kind: 'DEPOSIT',
        amount: remaining,
        requestedAmount: remaining,
        referenceCode: await this.uniqueReference(),
        receivingAccountId: receivingAccount.id,
        currency: participation.currency,
        status: 'AWAITING_PROOF',
        dueAt,
        note: input.note ?? null,
      },
      include: PAYMENT_INCLUDE,
    });
    this.logger.log({ participationId, paymentId: payment.id }, 'participation payment requested');
    return { participationId, payment: this.paymentView(payment), reused: false };
  }

  // POST /participations/:id/proof — upload the transfer screenshot.
  async submitProof(actor: AccessPayload, participationId: string, input: ParticipationProofInput) {
    const participation = await this.loadParticipation(participationId);
    if (participation.userId !== actor.sub) {
      throw new ForbiddenException('Chỉ người tham gia mới nộp minh chứng.');
    }
    if (participation.status !== 'PENDING_PAYMENT') {
      throw this.conflict('INVALID_PARTICIPATION_STATE', 'Lượt tham gia không chờ thanh toán.');
    }
    const payment = await this.prisma.payment.findFirst({
      where: { purposeType: 'participation', purposeId: participation.id },
      orderBy: { createdAt: 'desc' },
      include: PAYMENT_INCLUDE,
    });
    if (!payment) {
      throw this.conflict(
        'PAYMENT_NOT_REQUESTED',
        'Chưa có yêu cầu thanh toán cho lượt tham gia này.',
      );
    }
    if (payment.status === 'EXPIRED' || (payment.dueAt && payment.dueAt < new Date())) {
      await this.expireOne(participation.id);
      throw this.conflict('PAYMENT_EXPIRED', 'Yêu cầu thanh toán đã quá hạn nộp minh chứng.');
    }
    if (payment.status !== 'AWAITING_PROOF' && payment.status !== 'REJECTED') {
      throw this.conflict('INVALID_PAYMENT_STATE', 'Yêu cầu này không còn nhận minh chứng.');
    }
    const proofFile = await this.assertProofFile(actor, payment.id, input);

    const updated = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.payment.updateMany({
        where: { id: payment.id, status: payment.status },
        data: { status: 'PROOF_SUBMITTED', proofSubmittedAt: new Date() },
      });
      if (changed.count === 0) {
        throw this.conflict('INVALID_PAYMENT_STATE', 'Yêu cầu vừa thay đổi trạng thái.');
      }
      const existingRef = await tx.paymentProofRef.findUnique({
        where: { transactionRef: input.transactionRef },
        select: { paymentId: true },
      });
      if (!existingRef) {
        await tx.paymentProofRef.create({
          data: { transactionRef: input.transactionRef, paymentId: payment.id },
        });
      } else if (existingRef.paymentId !== payment.id) {
        throw this.conflict(
          'DUPLICATE_TRANSACTION_REF',
          'Mã giao dịch đã được dùng cho giao dịch khác.',
        );
      }
      const createdProof = await tx.paymentProof.create({
        data: {
          paymentId: payment.id,
          fileObjectId: input.fileObjectId,
          sha256: proofFile.sha256,
          amount: input.amount,
          transferredAt: input.transferredAt,
          senderBank: input.senderBank,
          transactionRef: input.transactionRef,
          note: input.note ?? null,
          uploadedById: actor.sub,
        },
        select: { id: true },
      });
      await tx.paymentProofFile.create({
        data: {
          proofId: createdProof.id,
          paymentId: payment.id,
          fileObjectId: input.fileObjectId,
          sha256: proofFile.sha256,
          mime: proofFile.mime,
          sizeBytes: proofFile.sizeBytes,
          width: proofFile.width,
          height: proofFile.height,
          sortOrder: 0,
        },
      });
      return tx.payment.findUniqueOrThrow({ where: { id: payment.id }, include: PAYMENT_INCLUDE });
    });

    await this.notifyAdmins('participation.proof_submitted', {
      participationId,
      paymentNo: payment.paymentNo,
      campaignId: participation.campaignId,
      referenceCode: payment.referenceCode,
      amount: input.amount,
    });
    this.logger.log({ participationId, paymentId: payment.id }, 'participation proof submitted');
    return { participationId, payment: this.paymentView(updated) };
  }

  // POST /admin/participations/:id/approve — money confirmed in the bank.
  // Only here does the participation become ACTIVE (P4.32 DoD).
  async approvePayment(
    actor: AccessPayload,
    participationId: string,
    input: ApproveParticipationPaymentInput,
  ) {
    const participation = await this.loadParticipation(participationId);
    const payment = await this.prisma.payment.findFirst({
      where: {
        purposeType: 'participation',
        purposeId: participation.id,
        status: 'PROOF_SUBMITTED',
      },
      orderBy: { createdAt: 'desc' },
      include: PAYMENT_INCLUDE,
    });
    if (!payment) {
      throw this.conflict(
        'INVALID_PAYMENT_STATE',
        'Không có minh chứng chờ duyệt cho lượt tham gia này.',
      );
    }
    if (participation.status !== 'PENDING_PAYMENT') {
      throw this.conflict('INVALID_PARTICIPATION_STATE', 'Lượt tham gia không chờ thanh toán.');
    }
    this.assertTransition(participation.status, 'PAID', actorRole(actor));

    const received = new Prisma.Decimal(input.receivedAmount);
    const requested = new Prisma.Decimal(payment.requestedAmount ?? payment.amount);
    if (received.gt(requested)) {
      throw new BadRequestException({
        code: 'RECEIVED_ABOVE_REQUESTED',
        message: `Số tiền nhận (${received}) lớn hơn số cần thanh toán (${requested}).`,
      });
    }
    const missing = requested.minus(received);
    const partial = missing.gt(0);
    const payable = this.payableAmount(participation);
    const now = new Date();
    const paymentDueDays = await this.paymentDueDays();
    const thresholdNumber = await this.settings.get<number>('payments.dualApprovalThreshold');
    const threshold = new Prisma.Decimal(thresholdNumber);
    const needsTwoLayers =
      payment.requiresSecondApproval ||
      (threshold.gt(0) && Prisma.Decimal.max(requested, received).gte(threshold));

    if (needsTwoLayers && payment.approvalCount === 0) {
      const changed = await this.prisma.payment.updateMany({
        where: { id: payment.id, status: 'PROOF_SUBMITTED', approvalCount: 0 },
        data: {
          requiresSecondApproval: true,
          approvalCount: 1,
          firstApprovedById: actor.sub,
          firstApprovedAt: now,
          firstApprovedAmount: received,
          note: input.note ?? payment.note,
        },
      });
      if (changed.count === 0) {
        throw this.conflict('INVALID_PAYMENT_STATE', 'Yêu cầu vừa được xử lý bởi người khác.');
      }
      await this.notifyAdmins('payment.second_approval_needed', {
        paymentNo: payment.paymentNo,
        referenceCode: payment.referenceCode,
        amount: received.toString(),
        currency: payment.currency,
      });
      const fresh = await this.loadParticipation(participationId);
      return {
        participationId,
        status: fresh.status,
        amountPaid: fresh.amountPaid.toString(),
        ledgerTransactionId: null,
        followUpPaymentId: null,
        awaitingSecondApproval: true,
      };
    }

    if (needsTwoLayers && payment.approvalCount === 1) {
      if (payment.firstApprovedById === actor.sub) {
        throw this.conflict(
          'PAYMENT_SECOND_APPROVER_REQUIRED',
          'Khoản thanh toán trên ngưỡng bắt buộc hai admin tài chính khác nhau duyệt hai lớp.',
        );
      }
      if (payment.firstApprovedAmount && !received.eq(payment.firstApprovedAmount)) {
        throw this.conflict(
          'APPROVAL_AMOUNT_MISMATCH',
          `Số tiền duyệt lớp 2 (${received}) không khớp với số tiền lớp 1 (${payment.firstApprovedAmount}).`,
        );
      }
    }

    const expectedApprovalCount = needsTwoLayers ? 1 : 0;

    const result = await this.prisma.$transaction(async (tx) => {
      await this.lockCampaign(tx, participation.campaignId);
      const changed = await tx.payment.updateMany({
        where: { id: payment.id, status: 'PROOF_SUBMITTED', approvalCount: expectedApprovalCount },
        data: {
          status: partial ? 'PARTIAL' : 'APPROVED',
          amount: received,
          approvedAmount: received,
          confirmedById: actor.sub,
          confirmedAt: now,
          receivedAt: payment.proofs[0]?.transferredAt ?? now,
          requiresSecondApproval: needsTwoLayers,
          approvalCount: needsTwoLayers ? 2 : 1,
          ...(needsTwoLayers
            ? { secondApprovedById: actor.sub, secondApprovedAt: now }
            : {
                firstApprovedById: actor.sub,
                firstApprovedAt: now,
                firstApprovedAmount: received,
              }),
          note: input.note ?? payment.note,
        },
      });
      if (changed.count === 0) {
        throw this.conflict('INVALID_PAYMENT_STATE', 'Yêu cầu vừa được xử lý bởi người khác.');
      }

      const ledger = await this.ledger.post(tx, {
        type: 'PAYMENT',
        refType: 'participation_payment',
        refId: payment.id,
        currency: payment.currency,
        createdById: actor.sub,
        note: `Duyệt thanh toán tham gia lô ${payment.paymentNo}`,
        idempotencyKey: `participation-payment:${payment.id}`,
        lines: [
          {
            accountCode: 'CVC-BANK',
            accountName: 'Tiền gửi ngân hàng CVC',
            accountType: 'ASSET',
            side: 'DEBIT',
            amount: received,
          },
          {
            accountCode: `CUS-${participation.userId}`,
            accountName: `Người tham gia lô ${participation.userId}`,
            accountType: 'LIABILITY',
            side: 'CREDIT',
            amount: received,
          },
        ],
      });
      if (ledger.alreadyPosted) {
        throw this.conflict('PAYMENT_ALREADY_POSTED', 'Khoản này đã được ghi sổ cái.');
      }
      await tx.wallet.updateMany({
        where: { userId: participation.userId },
        data: { balance: { increment: received } },
      });

      // paid -> active only when the lot share is fully covered.
      const totalPaid = participation.amountPaid.plus(received);
      const activated = !partial && !totalPaid.lt(payable);
      const slot = await tx.participation.updateMany({
        where: { id: participation.id, status: participation.status },
        data: {
          amountPaid: totalPaid,
          ...(activated ? { status: 'ACTIVE' as const, paidAt: now } : {}),
        },
      });
      if (slot.count === 0) {
        throw this.conflict('PARTICIPATION_CHANGED', 'Lượt tham gia vừa thay đổi trạng thái.');
      }

      let followUpId: string | null = null;
      if (partial) {
        const account = await this.receivingAccounts.resolveActiveForPurpose('PURCHASE', tx);
        if (!account) {
          throw this.conflict(
            'NO_RECEIVING_ACCOUNT',
            'Chưa có tài khoản nhận tiền đang hoạt động.',
          );
        }
        const followUp = await tx.payment.create({
          data: {
            paymentNo: await this.uniqueValue('paymentNo', () => `CVC-PAY-${hex(6)}`, tx),
            userId: participation.userId,
            purposeType: 'participation',
            purposeId: participation.id,
            kind: 'DEPOSIT',
            amount: missing,
            requestedAmount: missing,
            referenceCode: await this.uniqueReference(tx),
            receivingAccountId: account.id,
            currency: payment.currency,
            status: 'AWAITING_PROOF',
            dueAt: new Date(now.getTime() + paymentDueDays * 86_400_000),
            note: `Phần còn thiếu của ${payment.paymentNo}`,
          },
          select: { id: true },
        });
        followUpId = followUp.id;
      }

      await tx.campaignStageLog.create({
        data: {
          campaignId: participation.campaignId,
          stage: participation.campaign.stage,
          actorId: actor.sub,
          note: `Duyệt thanh toán ${received} VND cho ${participation.unitsBought} đơn vị${
            partial ? ` (còn thiếu ${missing}).` : ', lượt tham gia đã kích hoạt.'
          }`,
        },
      });
      return {
        ledgerTransactionId: ledger.transactionId,
        followUpId,
        activated,
        received,
        missing,
      };
    });

    // P4.25 rule: money moved, so re-check conservation right after the commit.
    await this.conservation.runAfter('participation_payment.approve');

    await this.notifications.emit('participation.paid', participation.userId, {
      campaignName: participation.campaign.name,
      amountPaid: result.received.toString(),
      status: result.activated ? 'ACTIVE' : 'PENDING_PAYMENT',
    });
    if (result.followUpId) {
      await this.notifications.emit('participation.payment_follow_up', participation.userId, {
        campaignName: participation.campaign.name,
        missingAmount: result.missing.toString(),
      });
    }
    this.logger.log(
      { participationId, received: result.received.toString(), activated: result.activated },
      'participation payment approved',
    );
    const fresh = await this.loadParticipation(participationId);
    return {
      participationId,
      status: fresh.status,
      amountPaid: fresh.amountPaid.toString(),
      ledgerTransactionId: result.ledgerTransactionId,
      followUpPaymentId: result.followUpId,
    };
  }

  // POST /admin/participations/:id/reject — proof rejected, buyer may retry.
  async rejectPayment(
    actor: AccessPayload,
    participationId: string,
    input: RejectParticipationPaymentInput,
  ) {
    const participation = await this.loadParticipation(participationId);
    const payment = await this.prisma.payment.findFirst({
      where: {
        purposeType: 'participation',
        purposeId: participation.id,
        status: 'PROOF_SUBMITTED',
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    if (!payment) {
      throw this.conflict('INVALID_PAYMENT_STATE', 'Chỉ từ chối được minh chứng đang chờ duyệt.');
    }
    await this.prisma.payment.update({
      where: { id: payment.id },
      data: {
        status: 'REJECTED',
        confirmedById: actor.sub,
        confirmedAt: new Date(),
        requiresSecondApproval: false,
        approvalCount: 0,
        firstApprovedById: null,
        firstApprovedAt: null,
        firstApprovedAmount: null,
        secondApprovedById: null,
        secondApprovedAt: null,
        note: input.reason,
      },
    });
    await this.notifications.emit('participation.payment_rejected', participation.userId, {
      campaignName: participation.campaign.name,
      reason: input.reason,
    });
    this.logger.log({ participationId, paymentId: payment.id }, 'participation proof rejected');
    return { participationId, paymentId: payment.id, status: 'REJECTED' as const };
  }

  // ------------------------------------------------------------------ cancel

  // POST /participations/:id/cancel — only while no money has been received.
  // Paid slots go through the lot close (P4.33) or the 45-day return (P4.36).
  async cancel(actor: AccessPayload, participationId: string, input: CancelParticipationInput) {
    const participation = await this.loadParticipation(participationId);
    const owner = participation.userId === actor.sub;
    if (!owner && actor.role !== Role.Admin) {
      throw new ForbiddenException('Chỉ người tham gia hoặc admin mới hủy lượt tham gia.');
    }
    if (hasParticipationPaid(participation.status) || participation.amountPaid.gt(0)) {
      throw this.conflict(
        'PARTICIPATION_HAS_PAYMENT',
        'Lượt tham gia đã thanh toán; chỉ hủy được khi lô bị hủy hoặc hoàn hàng.',
      );
    }
    this.assertTransition(participation.status, 'CANCELLED', owner ? 'buyer' : actorRole(actor));

    const outcome = await this.settleRelease(participation.id, {
      to: 'CANCELLED',
      actorId: actor.sub,
      reason: input.reason ?? 'Người tham gia hủy',
      note: 'Hủy lượt tham gia, đã nhả hạn mức.',
    });
    await this.notifications.emit('participation.cancelled', participation.userId, {
      campaignName: participation.campaign.name,
      refunded: outcome.refunded,
      reason: input.reason ?? 'Người tham gia hủy',
    });
    return { participationId, status: 'CANCELLED' as const, ...outcome };
  }

  // ------------------------------------------------------- allowance release

  // One release per participation: the conditional update is what makes a
  // second run (double cron tick, cancel + expire race) a no-op.
  async settleRelease(
    participationId: string,
    opts: {
      to: 'CANCELLED' | 'EXPIRED';
      actorId: string | null;
      reason: string;
      note: string;
      tx?: Prisma.TransactionClient;
    },
  ): Promise<ReleaseOutcome & { refunded: number }> {
    const run = async (tx: Prisma.TransactionClient): Promise<ReleaseOutcome> => {
      const row = await tx.participation.findUnique({
        where: { id: participationId },
        select: {
          id: true,
          campaignId: true,
          userId: true,
          amountPaid: true,
          currency: true,
          status: true,
          allowanceReleasedAt: true,
          campaign: { select: { stage: true } },
        },
      });
      if (!row) throw new NotFoundException(PARTICIPATION_NOT_FOUND);
      if (!holdsParticipationCapacity(row.status) || row.allowanceReleasedAt) {
        return { released: false, refunded: 0, alreadyReleased: true };
      }
      const now = new Date();
      const changed = await tx.participation.updateMany({
        where: {
          id: participationId,
          status: row.status,
          allowanceReleasedAt: null,
        },
        data: {
          status: opts.to,
          allowanceReleasedAt: now,
          ...(opts.to === 'EXPIRED' ? { expiredAt: now } : {}),
        },
      });
      if (changed.count === 0) {
        // Another runner released it first (or the state moved on).
        return { released: false, refunded: 0, alreadyReleased: true };
      }
      const refunded = await this.refundPaidAmount(
        tx,
        row,
        opts.actorId ?? (await this.systemActorId(tx)),
        opts.reason,
      );
      await tx.campaignStageLog.create({
        data: {
          campaignId: row.campaignId,
          stage: row.campaign.stage,
          actorId: opts.actorId,
          note: `${opts.note} (${refunded > 0 ? `hoàn ${formatVnd(refunded)} VND` : 'chưa thanh toán'})`,
        },
      });
      return { released: true, refunded, alreadyReleased: false };
    };
    return opts.tx ? run(opts.tx) : this.prisma.$transaction(run);
  }

  // P4.33/P4.34 — cancel every live slot of a lot at once (threshold miss, or
  // an admin cancelling after registration). settleRelease keeps the guarantee
  // that one slot releases and refunds only once.
  async releaseAllForCampaign(
    tx: Prisma.TransactionClient,
    campaignId: string,
    opts: { actorId: string | null; reason: string; note: string },
  ): Promise<{
    released: number;
    refundedAmount: number;
    refunds: Array<{ userId: string; amount: number }>;
    refundedSlotIds: string[];
  }> {
    const slots = await tx.participation.findMany({
      where: { campaignId, status: { notIn: ['CANCELLED', 'EXPIRED'] } },
      select: { id: true, userId: true },
      orderBy: { joinedAt: 'asc' },
    });
    let released = 0;
    let refundedAmount = 0;
    const refunds: Array<{ userId: string; amount: number }> = [];
    const refundedSlotIds: string[] = [];
    for (const slot of slots) {
      const outcome = await this.settleRelease(slot.id, {
        to: 'CANCELLED',
        actorId: opts.actorId,
        reason: opts.reason,
        note: opts.note,
        tx,
      });
      if (!outcome.released) continue;
      released += 1;
      if (outcome.refunded > 0) {
        refundedAmount += outcome.refunded;
        refunds.push({ userId: slot.userId, amount: outcome.refunded });
        refundedSlotIds.push(slot.id);
      }
    }
    return { released, refundedAmount, refunds, refundedSlotIds };
  }

  // Reversal entries for money already in the bank. refType/refId is the
  // participation, so a retried refund cannot post a second reversal.
  private async refundPaidAmount(
    tx: Prisma.TransactionClient,
    participation: { id: string; userId: string; amountPaid: Prisma.Decimal; currency: string },
    actorId: string,
    reason: string,
  ): Promise<number> {
    const amount = participation.amountPaid;
    if (amount.lte(0)) return 0;
    const ledger = await this.ledger.post(tx, {
      type: 'REFUND',
      refType: 'participation_refund',
      refId: participation.id,
      currency: participation.currency,
      createdById: actorId,
      note: `Hoàn tiền tham gia lô: ${reason}`,
      idempotencyKey: `participation-refund:${participation.id}`,
      lines: [
        {
          accountCode: `CUS-${participation.userId}`,
          accountName: `Người tham gia lô ${participation.userId}`,
          accountType: 'LIABILITY',
          side: 'DEBIT',
          amount,
        },
        {
          accountCode: 'CVC-BANK',
          accountName: 'Tiền gửi ngân hàng CVC',
          accountType: 'ASSET',
          side: 'CREDIT',
          amount,
        },
      ],
    });
    await tx.payment.updateMany({
      where: {
        purposeType: 'participation',
        purposeId: participation.id,
        status: { in: PAID_PAYMENT_STATUSES },
      },
      data: { status: 'REFUNDED' },
    });
    await tx.payment.updateMany({
      where: {
        purposeType: 'participation',
        purposeId: participation.id,
        status: { in: ACTIVE_PAYMENT_STATUSES },
      },
      data: { status: 'EXPIRED', expiredAt: new Date() },
    });
    if (!ledger.alreadyPosted) {
      await tx.wallet.updateMany({
        where: { userId: participation.userId },
        data: { balance: { decrement: amount } },
      });
    }
    return ledger.alreadyPosted ? 0 : amount.toNumber();
  }

  // ------------------------------------------------------------------- sweep

  // Cron + lazy: signed slots past their payment deadline lose the allowance.
  async expireDue(now = new Date()): Promise<{ expired: number; refunded: number }> {
    const due = await this.prisma.participation.findMany({
      where: { status: 'PENDING_PAYMENT', payDueAt: { lt: now } },
      select: { id: true },
      take: 200,
    });
    let expired = 0;
    let refunded = 0;
    for (const row of due) {
      const outcome = await this.expireOne(row.id);
      if (outcome.released) {
        expired += 1;
        refunded += outcome.refunded;
      }
    }
    if (expired > 0) this.logger.log({ expired, refunded }, 'participations expired');
    return { expired, refunded };
  }

  private async expireOne(participationId: string): Promise<ReleaseOutcome> {
    const outcome = await this.settleRelease(participationId, {
      to: 'EXPIRED',
      actorId: null,
      reason: 'Quá hạn thanh toán',
      note: 'Quá hạn thanh toán, đã nhả hạn mức.',
    });
    if (!outcome.released) return outcome;
    const fresh = await this.prisma.participation.findUnique({
      where: { id: participationId },
      select: { userId: true, campaign: { select: { name: true } }, payDueAt: true },
    });
    if (fresh) {
      await this.notifications.emit('participation.payment_expired', fresh.userId, {
        campaignName: fresh.campaign.name,
        payDueDate: fresh.payDueAt ? formatDateVn(fresh.payDueAt) : '',
      });
    }
    return outcome;
  }

  // ----------------------------------------------------------------- listings

  async detail(actor: AccessPayload, participationId: string) {
    const participation = await this.loadParticipation(participationId);
    this.assertCanView(participation, actor);
    const contract = await this.prisma.contract.findFirst({
      where: { ownerType: 'participation', ownerId: participationId },
      orderBy: { createdAt: 'desc' },
      select: { id: true, providerRef: true, status: true, templateVersion: true },
    });
    const payments = await this.prisma.payment.findMany({
      where: { purposeType: 'participation', purposeId: participationId },
      orderBy: { createdAt: 'desc' },
      include: PAYMENT_INCLUDE,
    });
    const payable = this.payableAmount(participation);
    return {
      ...this.participationView(participation, payable),
      campaignName: participation.campaign.name,
      contract,
      isOwner: participation.userId === actor.sub,
      payments: payments.map((payment) => this.paymentView(payment)),
    };
  }

  // GET /participations — the caller's own slots.
  async listMine(actor: AccessPayload, query: ListParticipationsQueryInput) {
    const where: Prisma.ParticipationWhereInput = { userId: actor.sub };
    if (query.status) where.status = query.status;
    if (query.campaignId) where.campaignId = query.campaignId;
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.participation.count({ where }),
      this.prisma.participation.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          campaignId: true,
          userId: true,
          unitsBought: true,
          amountPaid: true,
          currency: true,
          status: true,
          signedAt: true,
          payDueAt: true,
          paidAt: true,
          expiredAt: true,
          allowanceReleasedAt: true,
          campaign: {
            select: { name: true, stage: true, status: true, deadline: true, costPrice: true },
          },
        },
      }),
    ]);
    return {
      items: rows.map((row) => ({
        ...row,
        amountPayable: (row.unitsBought * this.toNumber(row.campaign.costPrice ?? 0)).toFixed(0),
      })),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  // GET /admin/participations?status=PENDING_PAYMENT — finance work queue.
  async listForAdmin(query: ListParticipationsQueryInput) {
    const where: Prisma.ParticipationWhereInput = {};
    if (query.status) where.status = query.status;
    if (query.campaignId) where.campaignId = query.campaignId;
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.participation.count({ where }),
      this.prisma.participation.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: {
          campaign: { select: { name: true, costPrice: true } },
          user: { select: { email: true, profile: { select: { displayName: true } } } },
        },
      }),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id,
        campaignId: row.campaignId,
        campaignName: row.campaign.name,
        userId: row.userId,
        userEmail: row.user.email,
        userName: row.user.profile?.displayName ?? row.user.email,
        unitsBought: row.unitsBought,
        amountPaid: row.amountPaid.toString(),
        amountPayable: (row.unitsBought * this.toNumber(row.campaign.costPrice)).toFixed(0),
        currency: row.currency,
        status: row.status,
        signedAt: row.signedAt,
        payDueAt: row.payDueAt,
        allowanceReleasedAt: row.allowanceReleasedAt,
      })),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  // ---------------------------------------------------------------- internals

  private async loadParticipation(participationId: string) {
    const participation = await this.prisma.participation.findUnique({
      where: { id: participationId },
      include: {
        campaign: {
          select: {
            id: true,
            name: true,
            stage: true,
            status: true,
            capacity: true,
            deadline: true,
            costPrice: true,
            returnAfterDays: true,
            returnBonusRate: true,
          },
        },
        user: { select: { email: true, profile: { select: { displayName: true } } } },
      },
    });
    if (!participation) throw new NotFoundException(PARTICIPATION_NOT_FOUND);
    return participation;
  }

  private assertCanView(participation: { userId: string }, actor: AccessPayload): void {
    if (participation.userId === actor.sub) return;
    if (actor.role === Role.Admin || actor.role === Role.Sales) return;
    throw new NotFoundException(PARTICIPATION_NOT_FOUND);
  }

  private assertTransition(
    from: ParticipationStatusCode,
    to: ParticipationStatusCode,
    role: ParticipationActorRole,
  ): void {
    const result = participationTransition({ status: from }, to, { role });
    if (!result.ok) {
      throw result.code === 'FORBIDDEN'
        ? new ForbiddenException(result.message)
        : this.conflict('INVALID_PARTICIPATION_STATE', result.message);
    }
  }

  // Units x cost price is what the buyer owes for this slot. Prices are locked
  // once anyone joins (P4.29), so the cached campaign row stays correct.
  private payableAmount(participation: {
    unitsBought: number;
    campaign: { costPrice: Prisma.Decimal };
  }): Prisma.Decimal {
    return new Prisma.Decimal(participation.campaign.costPrice).times(participation.unitsBought);
  }

  private async templateVars(participation: {
    id: string;
    userId: string;
    unitsBought: number;
    currency: string;
    campaign: {
      id: string;
      name: string;
      costPrice: Prisma.Decimal;
      returnAfterDays: number;
      returnBonusRate: Prisma.Decimal;
    };
    user: { email: string; profile: { displayName: string; taxId?: string | null } | null };
  }): Promise<ContractVariables> {
    const paymentDueDays = await this.paymentDueDays();
    const unitPrice = this.toNumber(participation.campaign.costPrice);
    return {
      signedDate: formatDateVn(new Date()),
      participantId: participation.userId,
      participantName: participation.user.profile?.displayName ?? participation.user.email,
      participantTaxId: participation.user.profile?.taxId ?? '',
      campaignId: participation.campaign.id,
      campaignName: participation.campaign.name,
      units: participation.unitsBought,
      unitPrice: formatVnd(unitPrice),
      totalAmount: formatVnd(participation.unitsBought * unitPrice),
      currency: participation.currency,
      paymentDueDays,
      returnAfterDays: participation.campaign.returnAfterDays,
      returnBonusPercent: (this.toNumber(participation.campaign.returnBonusRate) * 100)
        .toFixed(2)
        .replace(/\.00$/, ''),
      riskWarning: DEFAULT_RISK_WARNING,
    };
  }

  private async loadTemplate() {
    const template = await this.prisma.contractTemplate.findFirst({
      where: { type: ContractType.PARTICIPATION, isActive: true },
      orderBy: { version: 'desc' },
    });
    if (!template) {
      throw this.conflict(
        'PARTICIPATION_TEMPLATE_MISSING',
        'Chưa có mẫu thỏa thuận tham gia; liên hệ admin (P5.4).',
      );
    }
    return template;
  }

  private async paymentDueDays(): Promise<number> {
    const days = await this.settings.get<number>('campaigns.paymentDueDays');
    return days && days > 0 ? days : 3;
  }

  private async assertProofFile(
    actor: AccessPayload,
    paymentId: string,
    input: ParticipationProofInput,
  ): Promise<{
    sha256: string;
    mime: string;
    sizeBytes: number;
    width: number | null;
    height: number | null;
  }> {
    const file = await this.prisma.fileObject.findUnique({
      where: { id: input.fileObjectId },
      select: {
        ownerId: true,
        status: true,
        scanStatus: true,
        sha256: true,
        detectedMime: true,
        declaredMime: true,
        sizeBytes: true,
        width: true,
        height: true,
      },
    });
    if (!file) throw new NotFoundException('Tệp minh chứng không tồn tại.');
    if (file.ownerId !== actor.sub) {
      throw new ForbiddenException('Bạn chỉ được dùng tệp do mình tải lên.');
    }
    if (file.status !== 'READY' || file.scanStatus === 'INFECTED') {
      throw this.conflict('FILE_NOT_READY', 'Tệp minh chứng chưa sẵn sàng hoặc không an toàn.');
    }
    if (!file.sha256) {
      throw this.conflict('PROOF_FILE_UNHASHED', 'Tệp minh chứng thiếu mã băm để chống trùng.');
    }
    const [usedImage, usedProofFile] = await Promise.all([
      this.prisma.paymentProof.findFirst({
        where: { sha256: file.sha256 },
        select: { id: true },
      }),
      this.prisma.paymentProofFile.findFirst({
        where: { sha256: file.sha256 },
        select: { id: true },
      }),
    ]);
    if (usedImage || usedProofFile) {
      throw this.conflict(
        'DUPLICATE_PROOF_IMAGE',
        'Ảnh minh chứng này đã được dùng cho giao dịch khác.',
      );
    }
    const [claimedRef, usedRef] = await Promise.all([
      this.prisma.paymentProofRef.findUnique({
        where: { transactionRef: input.transactionRef },
        select: { paymentId: true },
      }),
      this.prisma.paymentProof.findFirst({
        where: { transactionRef: input.transactionRef, paymentId: { not: paymentId } },
        select: { id: true },
      }),
    ]);
    if ((claimedRef && claimedRef.paymentId !== paymentId) || usedRef) {
      throw this.conflict(
        'DUPLICATE_TRANSACTION_REF',
        'Mã giao dịch đã được dùng cho giao dịch khác.',
      );
    }
    return {
      sha256: file.sha256,
      mime: file.detectedMime ?? file.declaredMime,
      sizeBytes: file.sizeBytes,
      width: file.width,
      height: file.height,
    };
  }

  // The row lock keeps approve/cancel/close serialized per lot.
  // The sweep runs without a request user, but ledger postings need a real
  // user row, so refunds are attributed to the first admin account.
  private async systemActorId(tx: Prisma.TransactionClient): Promise<string> {
    const admin = await tx.userRole.findFirst({
      where: { role: { in: ['admin_super', 'admin_finance', 'admin'] } },
      select: { userId: true },
      orderBy: { createdAt: 'asc' },
    });
    if (admin) return admin.userId;
    const fallback = await tx.user.findFirst({
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    if (!fallback) {
      throw this.conflict('NO_SYSTEM_ACTOR', 'Không có tài khoản hệ thống để ghi sổ hoàn tiền.');
    }
    return fallback.id;
  }

  private async lockCampaign(tx: Prisma.TransactionClient, campaignId: string): Promise<void> {
    await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM campaigns WHERE id = ${campaignId} AND deletedAt IS NULL FOR UPDATE
    `;
  }

  private async uniqueReference(tx?: Prisma.TransactionClient): Promise<string> {
    const client = tx ?? this.prisma;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code = `PAR${hex(6)}`;
      const exists = await client.payment.findUnique({
        where: { referenceCode: code },
        select: { id: true },
      });
      if (!exists) return code;
    }
    throw this.conflict('REFERENCE_GENERATION_FAILED', 'Không tạo được mã tham chiếu, thử lại.');
  }

  private async uniqueValue(
    field: 'paymentNo',
    make: () => string,
    tx?: Prisma.TransactionClient,
  ): Promise<string> {
    const client = tx ?? this.prisma;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const value = make();
      const exists = await client.payment.findUnique({
        where: { [field]: value } as Prisma.PaymentWhereUniqueInput,
        select: { id: true },
      });
      if (!exists) return value;
    }
    throw this.conflict('REFERENCE_GENERATION_FAILED', 'Không tạo được mã thanh toán, thử lại.');
  }

  private participationView(participation: ParticipationRef, payable: Prisma.Decimal) {
    return {
      id: participation.id,
      campaignId: participation.campaignId,
      unitsBought: participation.unitsBought,
      currency: participation.currency,
      status: participation.status,
      amountPayable: payable.toFixed(0),
      amountPaid: participation.amountPaid.toFixed(0),
      remaining: remainingToPay(participation, payable),
      signedAt: participation.signedAt,
      payDueAt: participation.payDueAt,
      paidAt: participation.paidAt,
      expiredAt: participation.expiredAt,
      allowanceReleasedAt: participation.allowanceReleasedAt,
      capacityHeld: holdsParticipationCapacity(participation.status),
      canSign: participation.status === 'PENDING_SIGN' || participation.status === 'PENDING',
      canPay: participation.status === 'PENDING_PAYMENT',
      canCancel:
        !hasParticipationPaid(participation.status) &&
        participation.amountPaid.lte(0) &&
        holdsParticipationCapacity(participation.status),
    };
  }

  private paymentView(payment: PaymentWithRelations) {
    const accountNo = this.receivingAccounts.decryptAccountNoSafe(
      payment.receivingAccount.accountNoEnc,
    );
    const bankBin =
      payment.receivingAccount.bankBin ??
      resolveBankBin({
        bankCode: payment.receivingAccount.bankCode,
        bankName: payment.receivingAccount.bankName,
      });
    const qrResult = this.vietQr.buildForPayment(payment);
    const isExpired =
      payment.status === 'EXPIRED' ||
      (payment.status === 'AWAITING_PROOF' &&
        Boolean(payment.dueAt && payment.dueAt.getTime() < Date.now()));
    return {
      id: payment.id,
      paymentNo: payment.paymentNo,
      referenceCode: payment.referenceCode,
      transferContent: payment.referenceCode,
      amount: payment.amount.toString(),
      requestedAmount: payment.requestedAmount?.toString() ?? null,
      currency: payment.currency,
      status: payment.status,
      statusLabel: PAYMENT_STATUS_LABELS[payment.status] ?? payment.status,
      isExpired,
      requiresProof: true,
      hasProof: payment.proofs.length > 0,
      canMarkPaid: false,
      dueAt: payment.dueAt,
      proofSubmittedAt: payment.proofSubmittedAt,
      receivingAccount: {
        bankName: payment.receivingAccount.bankName,
        holderName: payment.receivingAccount.holderName,
        accountNo,
        accountNoLast4: payment.receivingAccount.accountNoLast4,
        accountNoMasked: `****${payment.receivingAccount.accountNoLast4}`,
        bankCode: payment.receivingAccount.bankCode,
        bankBin,
      },
      transferInstructions: {
        bankName: payment.receivingAccount.bankName,
        bankCode: payment.receivingAccount.bankCode,
        bankBin,
        holderName: payment.receivingAccount.holderName,
        accountNo,
        accountNoMasked: `****${payment.receivingAccount.accountNoLast4}`,
        amount: (payment.requestedAmount ?? payment.amount).toString(),
        currency: payment.currency,
        transferContent: payment.referenceCode,
        warning: RECEIVING_ACCOUNT_WARNING,
        officialSourceOnly: true,
        expired: isExpired,
      },
      vietQr: qrResult.qr,
      proofs: payment.proofs.map((proof) => ({
        id: proof.id,
        fileObjectId: proof.fileObjectId,
        amount: proof.amount?.toString() ?? null,
        transactionRef: proof.transactionRef,
        senderBank: proof.senderBank,
        transferredAt: proof.transferredAt,
        createdAt: proof.createdAt,
      })),
    };
  }

  private async notifyAdmins(event: string, data: Record<string, unknown>): Promise<void> {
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
    for (const userId of new Set(rows.map((row) => row.userId))) {
      await this.notifications.emit(event, userId, data);
    }
  }

  private toNumber(value: Prisma.Decimal | number | null | undefined): number {
    if (value === null || value === undefined) return 0;
    return value instanceof Prisma.Decimal ? value.toNumber() : value;
  }

  private conflict(code: string, message: string): ConflictException {
    return new ConflictException({ code, message });
  }
}

function actorRole(actor: AccessPayload): ParticipationActorRole {
  return actor.role === Role.Admin ? 'admin' : 'buyer';
}

function remainingToPay(
  participation: { amountPaid: Prisma.Decimal },
  payable: Prisma.Decimal,
): string {
  const remaining = payable.minus(participation.amountPaid);
  return (remaining.lt(0) ? new Prisma.Decimal(0) : remaining).toFixed(0);
}

function hex(bytes: number): string {
  return randomBytes(bytes).toString('hex').toUpperCase();
}
