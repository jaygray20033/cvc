import { randomBytes } from 'node:crypto';

import {
  formatOrderPaymentReference,
  PAYMENT_STATUS_LABELS,
  RECEIVING_ACCOUNT_WARNING,
  type ReceivingAccountPurposeValue,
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
import { type OrderPaymentKind, type PaymentStatus, Prisma } from '@prisma/client';

import { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { ConservationService } from '../common/ledger/conservation.service';
import { LedgerService } from '../common/ledger/ledger.service';
import { holderNameMatches } from '../common/utils/validators';
import { FILE_MIME_TYPES, isImageMime } from '../files/files.dto';
import { FilesService } from '../files/files.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { SystemSettingsService } from '../settings/system-settings.service';
import { WalletService } from '../wallet/wallet.service';
import type {
  ApprovePaymentInput,
  CreateOrderPaymentInput,
  ListAdminPaymentsInput,
  ListMyPaymentsInput,
  PaymentQrQueryInput,
  PaymentVerificationChecklistInput,
  RejectPaymentInput,
  ReopenExpiredPaymentInput,
  RequestMorePaymentInput,
  ReverseApprovedPaymentInput,
  SubmitPaymentProofInput,
} from './payments.dto';
import { ReceivingAccountsService } from './receiving-accounts.service';
import { VietQrService } from './vietqr.service';

// P4.19 / P5.10 / P5.11 — manual P2P payments (D1/D3/D13).
// Each payment has a unique transfer reference code (e.g. CVC-ORD-000123-C1),
// a server-generated VietQR (EMVCo/NAPAS 247), a configurable proof deadline,
// and 1..N immutable proof files with SHA-256 dedupe + cross-payment ref locking.
// The ledger is written ONLY on admin_finance/admin_super approval.
const PAYMENT_NOT_FOUND = 'Yêu cầu thanh toán không tồn tại.';
const ORDER_NOT_FOUND = 'Đơn hàng không tồn tại.';
const ACTIVE_STATUSES: PaymentStatus[] = ['AWAITING_PROOF', 'PROOF_SUBMITTED'];
const SUBMITTABLE_STATUSES: PaymentStatus[] = ['AWAITING_PROOF', 'PROOF_SUBMITTED', 'REJECTED'];
const PAID_STATUSES: PaymentStatus[] = ['CONFIRMED', 'APPROVED', 'PARTIAL'];
const PAYMENT_LEDGER_REF_TYPES = ['payment', 'participation_payment', 'retail_deposit'] as const;
const ALLOWED_PROOF_MIMES = new Set<string>(FILE_MIME_TYPES);

const PAYMENT_INCLUDE = Prisma.validator<Prisma.PaymentInclude>()({
  receivingAccount: true,
  proofs: {
    orderBy: { createdAt: 'desc' },
    include: {
      files: {
        orderBy: { sortOrder: 'asc' },
        include: {
          fileObject: {
            select: { id: true, thumbnailKey: true, scanStatus: true, status: true },
          },
        },
      },
      fileObject: {
        select: {
          id: true,
          detectedMime: true,
          declaredMime: true,
          sizeBytes: true,
          width: true,
          height: true,
          thumbnailKey: true,
          scanStatus: true,
          status: true,
        },
      },
    },
  },
  user: {
    select: {
      id: true,
      email: true,
      profile: { select: { displayName: true, representativeName: true } },
    },
  },
});

const CHECKLIST_TEMPLATE = [
  { key: 'correctReceivingAccount', label: 'Đúng tài khoản nhận tiền của CVC' },
  { key: 'correctAmount', label: 'Đúng số tiền chuyển khoản' },
  { key: 'correctReference', label: 'Đúng nội dung / mã tham chiếu chuyển khoản' },
  { key: 'validTransferTime', label: 'Thời điểm chuyển khoản hợp lệ' },
  { key: 'uniqueProofImage', label: 'Ảnh minh chứng không trùng lặp / không chỉnh sửa' },
  { key: 'settledInBankStatement', label: 'Tiền đã về trong sao kê ngân hàng' },
] as const;

const ORDER_SELECT = {
  id: true,
  orderNo: true,
  buyerId: true,
  supplierId: true,
  status: true,
  currency: true,
  totalAmount: true,
  depositAmount: true,
} as const;

type OrderRef = Prisma.OrderGetPayload<{ select: typeof ORDER_SELECT }>;
type PaymentWithRelations = Prisma.PaymentGetPayload<{ include: typeof PAYMENT_INCLUDE }>;
type ViewerRole = 'buyer' | 'payer' | 'supplier' | 'staff';

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SystemSettingsService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
    private readonly ledger: LedgerService,
    private readonly conservation: ConservationService,
    private readonly receivingAccounts: ReceivingAccountsService,
    private readonly vietQr: VietQrService,
    private readonly files: FilesService,
    private readonly wallet: WalletService,
    private readonly audit: AuditService,
  ) {}

  // POST /orders/:id/payments
  async create(actor: AccessPayload, orderId: string, input: CreateOrderPaymentInput) {
    const order = await this.loadOrder(orderId);
    const role = await this.resolveOrderRole(order, actor);
    if (!role) throw new NotFoundException(ORDER_NOT_FOUND);
    if (role !== 'buyer') {
      throw new ForbiddenException('Chỉ khách hàng của đơn được tạo yêu cầu thanh toán.');
    }

    // Expire overdue requests before checking whether an active one can be reused.
    await this.expireDue();

    const allowed =
      input.kind === 'DEPOSIT'
        ? ['CONTRACT', 'DEPOSIT']
        : input.kind === 'SAMPLE_FEE'
          ? ['SAMPLING']
          : ['FINAL_PAYMENT'];
    if (!allowed.includes(order.status)) {
      throw this.conflict(
        'ORDER_NOT_READY_FOR_PAYMENT',
        input.kind === 'DEPOSIT'
          ? 'Đơn chưa ở bước hợp đồng/đặt cọc.'
          : input.kind === 'SAMPLE_FEE'
            ? 'Đơn chưa ở bước mẫu thử.'
            : 'Đơn chưa ở bước thanh toán còn lại.',
      );
    }

    const existing = await this.prisma.payment.findFirst({
      where: {
        purposeType: 'order',
        purposeId: order.id,
        kind: input.kind,
        status: { in: ACTIVE_STATUSES },
      },
      include: PAYMENT_INCLUDE,
    });
    if (existing) return { ...this.view(existing, order, role), reused: true };

    const remaining = await this.computeOrderRemaining(order, input.kind);
    if (remaining.lte(0)) {
      throw this.conflict(
        'PAYMENT_ALREADY_COVERED',
        input.kind === 'DEPOSIT'
          ? 'Khoản đặt cọc đã được thanh toán đủ.'
          : input.kind === 'SAMPLE_FEE'
            ? 'Khoản phí mẫu thử không cần thanh toán thêm.'
            : 'Đơn đã thanh toán đủ.',
      );
    }

    const accountPurpose = this.receivingPurposeForKind(input.kind);
    const receivingAccount = await this.receivingAccounts.resolveActiveForPurpose(accountPurpose);
    if (!receivingAccount) {
      throw this.conflict(
        'NO_RECEIVING_ACCOUNT',
        'Chưa có tài khoản nhận tiền đang hoạt động; liên hệ admin.',
      );
    }

    const dueAt = await this.computeProofDueAt();
    const paymentNo = await this.uniqueValue('paymentNo', () => `CVC-PAY-${hex(6)}`);
    const referenceCode = await this.uniqueOrderReference(order.id, order.orderNo, input.kind);

    const payment = await this.prisma.$transaction(async (tx) => {
      const created = await tx.payment.create({
        data: {
          paymentNo,
          userId: actor.sub,
          purposeType: 'order',
          purposeId: order.id,
          kind: input.kind,
          amount: remaining,
          requestedAmount: remaining,
          referenceCode,
          receivingAccountId: receivingAccount.id,
          currency: order.currency,
          status: 'AWAITING_PROOF',
          dueAt,
          note: input.note ?? null,
        },
        include: PAYMENT_INCLUDE,
      });
      await tx.orderEvent.create({
        data: {
          orderId: order.id,
          type: 'payment.requested',
          actorId: actor.sub,
          message: `Yêu cầu thanh toán ${input.kind.toLowerCase()} ${remaining} ${order.currency} (mã ${referenceCode}).`,
          data: {
            paymentId: created.id,
            paymentNo: created.paymentNo,
            kind: input.kind,
            amount: remaining.toString(),
            referenceCode,
            dueAt: dueAt.toISOString(),
          },
        },
      });
      return created;
    });

    this.logger.log(
      { orderId, paymentId: payment.id, kind: input.kind, amount: remaining.toString() },
      'payment requested',
    );
    return { ...this.view(payment, order, role), reused: false };
  }

  // GET /orders/:id/payments
  async listForOrder(actor: AccessPayload, orderId: string) {
    const order = await this.loadOrder(orderId);
    const role = await this.resolveOrderRole(order, actor);
    if (!role) throw new NotFoundException(ORDER_NOT_FOUND);
    if (role === 'supplier') {
      throw new ForbiddenException('Nhà cung cấp không được xem thông tin thanh toán của khách.');
    }
    await this.expireDue();

    const rows = await this.prisma.payment.findMany({
      where: { purposeType: 'order', purposeId: order.id },
      orderBy: { createdAt: 'desc' },
      include: PAYMENT_INCLUDE,
    });
    return { orderId, items: rows.map((row) => this.view(row, order, role)) };
  }

  // GET /me/payments — payer views all of their own payment requests and proof status.
  async listMine(actor: AccessPayload, query: ListMyPaymentsInput) {
    await this.expireDue();
    const where: Prisma.PaymentWhereInput = { userId: actor.sub };
    if (query.status) where.status = query.status as PaymentStatus;
    if (query.purposeType) where.purposeType = query.purposeType;

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.payment.count({ where }),
      this.prisma.payment.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: PAYMENT_INCLUDE,
      }),
    ]);

    return {
      items: rows.map((row) => this.view(row, null, 'payer')),
      page: query.page,
      limit: query.limit,
      total,
    };
  }

  // GET /payments/:id — works for order payments and any payment owned by actor/staff.
  async detail(actor: AccessPayload, paymentId: string) {
    const { payment, order, role } = await this.loadAccessiblePayment(actor, paymentId);
    const fresh = await this.expireOne(payment);
    return this.view(fresh, order, role);
  }

  // GET /payments/:id/qr?format=json|svg|png — P5.10 server-side VietQR.
  // Refuses expired or already-settled payments so users never transfer to invalid requests.
  async getQr(actor: AccessPayload, paymentId: string, query: PaymentQrQueryInput) {
    const { payment } = await this.loadAccessiblePayment(actor, paymentId);
    const fresh = await this.expireOne(payment, true);

    if (fresh.status === 'EXPIRED') {
      throw this.conflict(
        'PAYMENT_EXPIRED',
        'Yêu cầu thanh toán đã hết hạn, không thể tạo mã VietQR.',
      );
    }
    if (
      fresh.status !== 'AWAITING_PROOF' &&
      fresh.status !== 'PROOF_SUBMITTED' &&
      fresh.status !== 'REJECTED' &&
      fresh.status !== 'PENDING'
    ) {
      throw this.conflict(
        'INVALID_PAYMENT_STATE',
        'Yêu cầu thanh toán không còn ở trạng thái cần chuyển khoản.',
      );
    }

    const qrResult = this.vietQr.buildForPayment(fresh);
    if (!qrResult.qr) {
      throw this.conflict(
        'VIETQR_UNAVAILABLE',
        qrResult.unavailableReason ?? 'Không thể tạo mã VietQR cho yêu cầu này.',
      );
    }

    if (query.format === 'svg') {
      return { contentType: 'image/svg+xml; charset=utf-8', body: qrResult.qr.svg };
    }
    if (query.format === 'png') {
      const png = await this.vietQr.renderPngForPayload(qrResult.qr.payload, query.size);
      return { contentType: 'image/png', body: png };
    }

    return {
      contentType: 'application/json',
      body: {
        paymentId: fresh.id,
        paymentNo: fresh.paymentNo,
        status: fresh.status,
        statusLabel: PAYMENT_STATUS_LABELS[fresh.status] ?? fresh.status,
        dueAt: fresh.dueAt,
        referenceCode: fresh.referenceCode,
        transferContent: fresh.referenceCode,
        warning: RECEIVING_ACCOUNT_WARNING,
        officialSourceOnly: true,
        vietQr: qrResult.qr,
      },
    };
  }

  // GET /payments/:id/proof-files/:fileId/download?variant=original|thumbnail
  async downloadProofFile(
    actor: AccessPayload,
    paymentId: string,
    fileId: string,
    variant: 'original' | 'thumbnail' = 'original',
  ) {
    const { payment } = await this.loadAccessiblePayment(actor, paymentId);
    const linked = payment.proofs.some(
      (proof) =>
        proof.fileObjectId === fileId ||
        proof.files.some((attachment) => attachment.fileObjectId === fileId),
    );
    if (!linked) {
      throw new NotFoundException('Ảnh minh chứng không thuộc yêu cầu thanh toán này.');
    }
    return this.files.presignAuthorized(actor, fileId, variant);
  }

  // POST /payments/:id/proofs — P5.11: submit 1..N proof images/PDFs.
  // Never edits or deletes prior proofs: submitting again appends a NEW PaymentProof record.
  async submitProof(actor: AccessPayload, paymentId: string, input: SubmitPaymentProofInput) {
    const { payment, order, role } = await this.loadAccessiblePayment(actor, paymentId);
    if (role !== 'buyer' && role !== 'payer') {
      throw new ForbiddenException('Chỉ người thanh toán được nộp minh chứng.');
    }

    if (payment.status === 'EXPIRED' || (payment.dueAt && payment.dueAt < new Date())) {
      await this.expireOne(payment, true);
      throw this.conflict('PAYMENT_EXPIRED', 'Yêu cầu thanh toán đã quá hạn nộp minh chứng.');
    }
    if (!SUBMITTABLE_STATUSES.includes(payment.status)) {
      throw this.conflict(
        'INVALID_PAYMENT_STATE',
        'Yêu cầu này không còn nhận minh chứng thanh toán.',
      );
    }
    if (payment.status === 'PROOF_SUBMITTED' && payment.approvalCount > 0) {
      throw this.conflict(
        'PAYMENT_UNDER_REVIEW',
        'Minh chứng đang trong quá trình duyệt hai lớp; không thể nộp chèn thêm ảnh.',
      );
    }

    const fileIds = collectProofFileIds(input);
    const [maxFiles, maxImageMb, maxPdfMb] = await Promise.all([
      this.settings.get<number>('payments.proofMaxFilesPerSubmission'),
      this.settings.get<number>('payments.proofMaxImageMb'),
      this.settings.get<number>('payments.proofMaxPdfMb'),
    ]);
    if (fileIds.length === 0) {
      throw new BadRequestException({
        code: 'PROOF_FILE_REQUIRED',
        message: 'Vui lòng tải lên ít nhất 1 ảnh hoặc tệp PDF minh chứng chuyển khoản.',
      });
    }
    if (fileIds.length > maxFiles) {
      throw new BadRequestException({
        code: 'TOO_MANY_PROOF_FILES',
        message: `Mỗi lần nộp chỉ tối đa ${maxFiles} tệp minh chứng.`,
      });
    }

    const fileRows = await this.prisma.fileObject.findMany({
      where: { id: { in: fileIds } },
      select: {
        id: true,
        ownerId: true,
        declaredMime: true,
        detectedMime: true,
        sizeBytes: true,
        width: true,
        height: true,
        status: true,
        scanStatus: true,
        sha256: true,
      },
    });
    const byId = new Map(fileRows.map((row) => [row.id, row]));
    const orderedFiles = fileIds.map((id) => {
      const row = byId.get(id);
      if (!row) throw new NotFoundException('Tệp minh chứng không tồn tại.');
      return row;
    });

    const batchHashes = new Set<string>();
    for (const file of orderedFiles) {
      if (file.ownerId !== actor.sub) {
        throw new ForbiddenException('Bạn chỉ được dùng tệp do mình tải lên.');
      }
      if (file.status !== 'READY' || file.scanStatus === 'INFECTED') {
        throw this.conflict('FILE_NOT_READY', 'Tệp minh chứng chưa sẵn sàng hoặc không an toàn.');
      }
      const effectiveMime = file.detectedMime ?? file.declaredMime;
      if (!ALLOWED_PROOF_MIMES.has(effectiveMime)) {
        throw new BadRequestException({
          code: 'INVALID_PROOF_MIME',
          message: 'Chỉ chấp nhận tệp ảnh JPG, PNG, WebP hoặc PDF làm minh chứng.',
        });
      }
      const limitMb = isImageMime(effectiveMime) ? maxImageMb : maxPdfMb;
      if (file.sizeBytes > limitMb * 1024 * 1024) {
        throw new BadRequestException({
          code: 'PROOF_FILE_TOO_LARGE',
          message: `Tệp minh chứng vượt quá dung lượng tối đa ${limitMb}MB.`,
        });
      }
      if (!file.sha256) {
        throw this.conflict('PROOF_FILE_UNHASHED', 'Tệp minh chứng thiếu mã băm để chống trùng.');
      }
      if (batchHashes.has(file.sha256)) {
        throw this.conflict(
          'DUPLICATE_PROOF_IMAGE',
          'Có ảnh minh chứng trùng lặp trong cùng lần nộp.',
        );
      }
      batchHashes.add(file.sha256);
    }

    const hashes = [...batchHashes];
    const [usedLegacyProof, usedProofFile, usedPayoutProof, usedWithdrawalProof] =
      await Promise.all([
        this.prisma.paymentProof.findFirst({
          where: { sha256: { in: hashes } },
          select: { id: true, paymentId: true },
        }),
        this.prisma.paymentProofFile.findFirst({
          where: { sha256: { in: hashes } },
          select: { id: true, paymentId: true },
        }),
        this.prisma.payoutProof.findFirst({
          where: { sha256: { in: hashes } },
          select: { id: true },
        }),
        this.prisma.withdrawal.findFirst({
          where: { proofSha256: { in: hashes } },
          select: { id: true },
        }),
      ]);
    if (usedLegacyProof || usedProofFile || usedPayoutProof || usedWithdrawalProof) {
      throw this.conflict(
        'DUPLICATE_PROOF_IMAGE',
        'Ảnh minh chứng này đã được dùng cho một giao dịch khác hoặc đã nộp trước đó.',
      );
    }

    // Cross-payment & cross-disbursement transactionRef lock: another payment or payout
    // CANNOT reuse the same ref, while appending an additional proof record to THIS payment is allowed.
    const [claimedRef, legacyOtherRef, usedPayoutRef, usedPayoutProofRef, usedWithdrawalRef] =
      await Promise.all([
        this.prisma.paymentProofRef.findUnique({
          where: { transactionRef: input.transactionRef },
          select: { paymentId: true },
        }),
        this.prisma.paymentProof.findFirst({
          where: { transactionRef: input.transactionRef, paymentId: { not: payment.id } },
          select: { id: true },
        }),
        this.prisma.payout.findUnique({
          where: { transactionRef: input.transactionRef },
          select: { id: true },
        }),
        this.prisma.payoutProof.findFirst({
          where: { transactionRef: input.transactionRef },
          select: { id: true },
        }),
        this.prisma.withdrawal.findUnique({
          where: { transactionRef: input.transactionRef },
          select: { id: true },
        }),
      ]);
    if (
      (claimedRef && claimedRef.paymentId !== payment.id) ||
      legacyOtherRef ||
      usedPayoutRef ||
      usedPayoutProofRef ||
      usedWithdrawalRef
    ) {
      throw this.conflict(
        'DUPLICATE_TRANSACTION_REF',
        'Mã giao dịch đã được dùng cho giao dịch khác.',
      );
    }

    const isAdditional = payment.proofs.length > 0;
    const primary = orderedFiles[0];
    const now = new Date();

    let updated: PaymentWithRelations;
    try {
      updated = await this.prisma.$transaction(async (tx) => {
        const changed = await tx.payment.updateMany({
          where: { id: payment.id, status: { in: SUBMITTABLE_STATUSES }, approvalCount: 0 },
          data: {
            status: 'PROOF_SUBMITTED',
            proofSubmittedAt: now,
            requiresSecondApproval: false,
            firstApprovedById: null,
            firstApprovedAt: null,
            firstApprovedAmount: null,
            secondApprovedById: null,
            secondApprovedAt: null,
          },
        });
        if (changed.count === 0) {
          throw this.conflict('INVALID_PAYMENT_STATE', 'Yêu cầu vừa thay đổi trạng thái.');
        }

        // Lock transactionRef to this payment atomically (handles concurrent race).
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
            fileObjectId: primary.id,
            sha256: primary.sha256 as string,
            amount: input.amount,
            transferredAt: input.transferredAt,
            senderBank: input.senderBank,
            senderName: input.senderName ?? null,
            transactionRef: input.transactionRef,
            note: input.note ?? null,
            uploadedById: actor.sub,
          },
          select: { id: true },
        });

        await tx.paymentProofFile.createMany({
          data: orderedFiles.map((file, index) => ({
            proofId: createdProof.id,
            paymentId: payment.id,
            fileObjectId: file.id,
            sha256: file.sha256 as string,
            mime: file.detectedMime ?? file.declaredMime,
            sizeBytes: file.sizeBytes,
            width: file.width,
            height: file.height,
            sortOrder: index,
          })),
        });

        if (order) {
          await tx.orderEvent.create({
            data: {
              orderId: order.id,
              type: 'payment.proof_submitted',
              actorId: actor.sub,
              message: isAdditional
                ? `Khách đã nộp bổ sung ${orderedFiles.length} ảnh minh chứng (${input.amount} ${payment.currency}).`
                : `Khách đã nộp ${orderedFiles.length} ảnh minh chứng ${input.amount} ${payment.currency}.`,
              data: {
                paymentId: payment.id,
                paymentNo: payment.paymentNo,
                proofId: createdProof.id,
                fileCount: orderedFiles.length,
                isAdditional,
                amount: input.amount,
                transactionRef: input.transactionRef,
                senderBank: input.senderBank,
                senderName: input.senderName ?? null,
                transferredAt: input.transferredAt.toISOString(),
              },
            },
          });
        }

        return tx.payment.findUniqueOrThrow({
          where: { id: payment.id },
          include: PAYMENT_INCLUDE,
        });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const target = String(error.meta?.target ?? '');
        if (target.includes('sha256')) {
          throw this.conflict(
            'DUPLICATE_PROOF_IMAGE',
            'Ảnh minh chứng này đã được dùng cho một giao dịch khác hoặc đã nộp trước đó.',
          );
        }
        if (target.includes('transactionRef') || target.includes('PRIMARY')) {
          throw this.conflict(
            'DUPLICATE_TRANSACTION_REF',
            'Mã giao dịch đã được dùng cho giao dịch khác.',
          );
        }
      }
      throw error;
    }

    await this.notifyAdmins('payment.proof_submitted', {
      paymentNo: payment.paymentNo,
      orderNo: order?.orderNo ?? payment.purposeId ?? '',
      referenceCode: payment.referenceCode,
      amount: input.amount,
      currency: payment.currency,
      fileCount: orderedFiles.length,
      isAdditional,
    });
    if (order) {
      this.emitRealtime(order.id, {
        paymentId: payment.id,
        status: 'PROOF_SUBMITTED',
        proofCount: updated.proofs.length,
      });
    }
    this.logger.log(
      { paymentId, actor: actor.sub, fileCount: orderedFiles.length, isAdditional },
      'payment proof submitted',
    );
    return this.view(updated, order, role);
  }

  // GET /admin/payments/:id — finance review workbench (zoomable proof + request context + checklist).
  async detailForAdmin(actor: AccessPayload, paymentId: string) {
    const initial = await this.loadAdminPayment(paymentId);
    const fresh = await this.expireOne(initial);
    const now = new Date();
    const [slaHours, thresholdNumber] = await Promise.all([
      this.settings.get<number>('payments.reviewSlaHours'),
      this.settings.get<number>('payments.dualApprovalThreshold'),
    ]);
    const context = await this.loadPaymentContext(fresh);
    const requested = new Prisma.Decimal(fresh.requestedAmount ?? fresh.amount);
    const latestProof = fresh.proofs[0] ?? null;
    const latestDeclared = latestProof?.amount ? new Prisma.Decimal(latestProof.amount) : requested;
    const threshold = new Prisma.Decimal(thresholdNumber);
    const dualRequired =
      fresh.requiresSecondApproval ||
      (threshold.gt(0) && Prisma.Decimal.max(requested, latestDeclared).gte(threshold));
    const awaitingSecondApproval =
      fresh.status === 'PROOF_SUBMITTED' &&
      fresh.requiresSecondApproval &&
      fresh.approvalCount === 1;

    // Presign zoomable & thumbnail URLs for every READY + CLEAN proof attachment.
    const baseProofs = this.proofViews(fresh);
    const proofs = await Promise.all(
      baseProofs.map(async (proof) => {
        const enrichedFiles = await Promise.all(
          proof.files.map(async (item) => {
            let zoomUrl: string | null = null;
            let thumbnailUrl: string | null = null;
            if (item.fileObjectId && item.scanStatus === 'CLEAN') {
              const orig = await this.files
                .presignAuthorized(actor, item.fileObjectId, 'original')
                .catch(() => null);
              zoomUrl = orig?.url ?? null;
              if (item.hasThumbnail) {
                const thumb = await this.files
                  .presignAuthorized(actor, item.fileObjectId, 'thumbnail')
                  .catch(() => null);
                thumbnailUrl = thumb?.url ?? null;
              }
            }
            return { ...item, zoomUrl, thumbnailUrl: thumbnailUrl ?? zoomUrl };
          }),
        );
        return { ...proof, files: enrichedFiles, zoomUrl: enrichedFiles[0]?.zoomUrl ?? null };
      }),
    );

    const bankStatementMatch = await this.lookupBankStatementMatch(fresh);
    const validTransferTime = Boolean(
      latestProof?.transferredAt &&
      latestProof.transferredAt.getTime() <= now.getTime() + 10 * 60_000 &&
      latestProof.transferredAt.getTime() >= fresh.createdAt.getTime() - 24 * 3_600_000,
    );
    const profileNames = [
      fresh.user.profile?.displayName,
      fresh.user.profile?.representativeName,
    ].filter((name): name is string => Boolean(name && name.trim().length > 0));
    const senderMatchesPayerProfile = latestProof?.senderName
      ? profileNames.length > 0
        ? holderNameMatches(latestProof.senderName, profileNames)
        : null
      : null;
    const thirdPartySender = senderMatchesPayerProfile === false;

    return {
      ...this.view(fresh, context.order, 'staff'),
      payer: fresh.user,
      context: {
        order: context.order
          ? {
              id: context.order.id,
              orderNo: context.order.orderNo,
              status: context.order.status,
              totalAmount: context.order.totalAmount,
              depositAmount: context.order.depositAmount,
              currency: context.order.currency,
            }
          : null,
        participation: context.participation,
        retailRegistration: context.retailRegistration,
      },
      reviewSla: this.computeReviewSla(fresh, slaHours, now),
      dualApproval: {
        threshold: threshold.toString(),
        required: dualRequired,
        approvalCount: fresh.approvalCount,
        awaitingSecondApproval,
        firstApprovedById: fresh.firstApprovedById,
        firstApprovedAt: fresh.firstApprovedAt,
        firstApprovedAmount: fresh.firstApprovedAmount,
        secondApprovedById: fresh.secondApprovedById,
        secondApprovedAt: fresh.secondApprovedAt,
        canCurrentAdminApprove:
          fresh.status === 'PROOF_SUBMITTED' &&
          !(awaitingSecondApproval && fresh.firstApprovedById === actor.sub),
      },
      checklistTemplate: CHECKLIST_TEMPLATE,
      autoVerification: {
        declaredAmountMatchesRequested: Boolean(
          latestProof?.amount && new Prisma.Decimal(latestProof.amount).eq(requested),
        ),
        validTransferTime,
        uniqueProofImage: true,
        senderName: latestProof?.senderName ?? null,
        senderMatchesPayerProfile,
        thirdPartySender,
        bankStatementMatch,
      },
      proofs,
    };
  }

  // POST /admin/payments/:id/approve — records the amount seen in the bank,
  // enforces the 6-item checklist & 2-layer approval above threshold, and
  // posts to the ledger idempotently once final approval completes.
  async approve(actor: AccessPayload, paymentId: string, input: ApprovePaymentInput) {
    const initial = await this.loadAdminPayment(paymentId);
    await this.expireOne(initial);
    const fresh = await this.loadAdminPayment(paymentId);
    if (fresh.status !== 'PROOF_SUBMITTED') {
      throw this.conflict(
        'INVALID_PAYMENT_STATE',
        'Yêu cầu chưa có minh chứng hoặc đã được xử lý.',
      );
    }
    const proofs = fresh.proofs;
    if (proofs.length === 0) {
      throw this.conflict('PROOF_REQUIRED', 'Chưa có ảnh minh chứng để duyệt.');
    }

    const received = new Prisma.Decimal(input.receivedAmount);
    const requested = new Prisma.Decimal(fresh.requestedAmount ?? fresh.amount);
    if (
      (fresh.purposeType === 'participation' || fresh.purposeType === 'retail_registration') &&
      received.gt(requested)
    ) {
      throw new BadRequestException({
        code: 'RECEIVED_ABOVE_REQUESTED',
        message: `Số tiền nhận (${received}) lớn hơn số cần thanh toán (${requested}).`,
      });
    }

    const partial = received.lt(requested);
    const missing = partial ? requested.minus(received) : new Prisma.Decimal(0);
    this.assertChecklistComplete(input.checklist, partial);

    const now = new Date();
    const checklistRecord = input.checklist
      ? {
          source: 'manual_checklist',
          items: input.checklist,
          checkedById: actor.sub,
          checkedAt: now.toISOString(),
        }
      : {
          source: 'api_direct',
          checkedById: actor.sub,
          checkedAt: now.toISOString(),
        };

    const thresholdNumber = await this.settings.get<number>('payments.dualApprovalThreshold');
    const threshold = new Prisma.Decimal(thresholdNumber);
    const needsTwoLayers =
      fresh.requiresSecondApproval ||
      (threshold.gt(0) && Prisma.Decimal.max(requested, received).gte(threshold));

    // Layer 1 of two-layer approval: record first approver, do NOT post ledger yet.
    if (needsTwoLayers && fresh.approvalCount === 0) {
      const context = await this.loadPaymentContext(fresh);
      const changed = await this.prisma.payment.updateMany({
        where: { id: fresh.id, status: 'PROOF_SUBMITTED', approvalCount: 0 },
        data: {
          requiresSecondApproval: true,
          approvalCount: 1,
          firstApprovedById: actor.sub,
          firstApprovedAt: now,
          firstApprovedAmount: received,
          verificationChecklist: { layer1: checklistRecord } as Prisma.InputJsonValue,
          note: input.note ?? fresh.note,
        },
      });
      if (changed.count === 0) {
        throw this.conflict('INVALID_PAYMENT_STATE', 'Yêu cầu vừa được xử lý bởi người khác.');
      }

      await this.audit.log({
        actorId: actor.sub,
        actorRole: actor.role,
        action: 'payment.approved_layer1',
        entityType: 'payment',
        entityId: fresh.id,
        after: {
          paymentNo: fresh.paymentNo,
          purposeType: fresh.purposeType,
          purposeId: fresh.purposeId,
          receivedAmount: received.toString(),
          threshold: threshold.toString(),
          checklist: checklistRecord,
        },
      });

      await this.notifyAdmins(
        'payment.second_approval_needed',
        {
          paymentNo: fresh.paymentNo,
          referenceCode: fresh.referenceCode,
          amount: received.toString(),
          currency: fresh.currency,
        },
        actor.sub,
      );

      const savedLayer1 = await this.loadAdminPayment(fresh.id);
      return {
        payment: this.view(savedLayer1, context.order, 'staff'),
        followUp: null,
        ledgerTransactionId: null,
        awaitingSecondApproval: true,
      };
    }

    if (needsTwoLayers && fresh.approvalCount === 1) {
      if (fresh.firstApprovedById === actor.sub) {
        throw this.conflict(
          'PAYMENT_SECOND_APPROVER_REQUIRED',
          'Khoản thanh toán trên ngưỡng bắt buộc hai admin tài chính khác nhau duyệt hai lớp.',
        );
      }
      if (fresh.firstApprovedAmount && !received.eq(fresh.firstApprovedAmount)) {
        throw this.conflict(
          'APPROVAL_AMOUNT_MISMATCH',
          `Số tiền duyệt lớp 2 (${received}) không khớp với số tiền đã xác nhận ở lớp 1 (${fresh.firstApprovedAmount}).`,
        );
      }
    }

    const latestProof = proofs[0];
    const receivedAt = latestProof.transferredAt ?? now;
    const followUpDueAt = await this.computeProofDueAt(now);
    const existingChecklist =
      fresh.verificationChecklist &&
      typeof fresh.verificationChecklist === 'object' &&
      !Array.isArray(fresh.verificationChecklist)
        ? (fresh.verificationChecklist as Record<string, unknown>)
        : {};
    const mergedChecklist = needsTwoLayers
      ? { ...existingChecklist, layer2: checklistRecord }
      : { layer1: checklistRecord };

    if (fresh.purposeType === 'participation') {
      return this.finalizeParticipationApproval(actor, fresh, {
        received,
        requested,
        partial,
        missing,
        now,
        receivedAt,
        needsTwoLayers,
        mergedChecklist,
        checklistRecord,
        note: input.note,
      });
    }
    if (fresh.purposeType === 'retail_registration') {
      return this.finalizeRetailDepositApproval(actor, fresh, {
        received,
        requested,
        partial,
        missing,
        now,
        receivedAt,
        needsTwoLayers,
        mergedChecklist,
        checklistRecord,
        note: input.note,
      });
    }

    // Default: order payment ('order')
    const order = await this.loadOrder(fresh.purposeId ?? '');
    const expectedApprovalCount = needsTwoLayers ? 1 : 0;

    const result = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.payment.updateMany({
        where: {
          id: fresh.id,
          status: 'PROOF_SUBMITTED',
          approvalCount: expectedApprovalCount,
        },
        data: {
          status: partial ? 'PARTIAL' : 'APPROVED',
          amount: received,
          approvedAmount: received,
          confirmedById: actor.sub,
          confirmedAt: now,
          receivedAt,
          requiresSecondApproval: needsTwoLayers,
          approvalCount: needsTwoLayers ? 2 : 1,
          ...(needsTwoLayers
            ? { secondApprovedById: actor.sub, secondApprovedAt: now }
            : {
                firstApprovedById: actor.sub,
                firstApprovedAt: now,
                firstApprovedAmount: received,
              }),
          verificationChecklist: mergedChecklist as Prisma.InputJsonValue,
          note: input.note ?? fresh.note,
        },
      });
      if (changed.count === 0) {
        throw this.conflict('INVALID_PAYMENT_STATE', 'Yêu cầu vừa được xử lý bởi người khác.');
      }

      const ledger = await this.ledger.post(tx, {
        type: 'PAYMENT',
        refType: 'payment',
        refId: fresh.id,
        currency: fresh.currency,
        createdById: actor.sub,
        note: `Duyệt thanh toán ${fresh.paymentNo}`,
        idempotencyKey: `payment:${fresh.id}`,
        lines: [
          {
            accountCode: 'CVC-BANK',
            accountName: 'Tiền gửi ngân hàng CVC',
            accountType: 'ASSET',
            side: 'DEBIT',
            amount: received,
          },
          {
            accountCode: `CUS-${order.buyerId}`,
            accountName: `Khách hàng ${order.buyerId}`,
            accountType: 'LIABILITY',
            side: 'CREDIT',
            amount: received,
          },
        ],
      });
      if (ledger.alreadyPosted) {
        throw this.conflict('PAYMENT_ALREADY_POSTED', 'Thanh toán này đã được ghi sổ cái.');
      }
      await tx.wallet.updateMany({
        where: { userId: order.buyerId },
        data: { balance: { increment: received } },
      });

      let followUpId: string | null = null;
      if (partial) {
        const receivable = await this.receivingAccounts.resolveActiveForPurpose(
          this.receivingPurposeForKind(fresh.kind),
          tx,
        );
        if (!receivable) {
          throw this.conflict(
            'NO_RECEIVING_ACCOUNT',
            'Chưa có tài khoản nhận tiền đang hoạt động.',
          );
        }
        const paymentNo = await this.uniqueValue('paymentNo', () => `CVC-PAY-${hex(6)}`, tx);
        const referenceCode = await this.uniqueOrderReference(
          order.id,
          order.orderNo,
          fresh.kind,
          tx,
        );
        const followUp = await tx.payment.create({
          data: {
            paymentNo,
            userId: order.buyerId,
            purposeType: 'order',
            purposeId: order.id,
            kind: fresh.kind,
            amount: missing,
            requestedAmount: missing,
            referenceCode,
            receivingAccountId: receivable.id,
            currency: fresh.currency,
            status: 'AWAITING_PROOF',
            dueAt: followUpDueAt,
            note: `Phần còn thiếu của ${fresh.paymentNo}`,
          },
          select: { id: true },
        });
        followUpId = followUp.id;
      }

      await tx.orderEvent.create({
        data: {
          orderId: order.id,
          type: partial ? 'payment.partial' : 'payment.approved',
          actorId: actor.sub,
          message: partial
            ? `Duyệt một phần ${received} ${fresh.currency}; còn thiếu ${missing}.`
            : `Đã duyệt thanh toán ${received} ${fresh.currency}.`,
          data: {
            paymentId: fresh.id,
            paymentNo: fresh.paymentNo,
            receivedAmount: received.toString(),
            requestedAmount: requested.toString(),
            missingAmount: missing.toString(),
            followUpId,
            ledgerTransactionId: ledger.transactionId,
          },
        },
      });
      return { ledgerTransactionId: ledger.transactionId, followUpId };
    });

    // P4.25: verify money conservation after the approval commits.
    await this.conservation.runAfter('payment.approve');

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: partial ? 'payment.partial_approved' : 'payment.approved',
      entityType: 'payment',
      entityId: fresh.id,
      after: {
        paymentNo: fresh.paymentNo,
        purposeType: 'order',
        purposeId: order.id,
        receivedAmount: received.toString(),
        requestedAmount: requested.toString(),
        partial,
        approvalCount: needsTwoLayers ? 2 : 1,
        firstApprovedById: needsTwoLayers ? fresh.firstApprovedById : actor.sub,
        secondApprovedById: needsTwoLayers ? actor.sub : null,
        ledgerTransactionId: result.ledgerTransactionId,
        checklist: checklistRecord,
      },
    });

    await this.notifications.emit(partial ? 'payment.partial' : 'payment.approved', order.buyerId, {
      orderNo: order.orderNo,
      paymentNo: fresh.paymentNo,
      amount: received.toString(),
      missingAmount: missing.toString(),
      currency: fresh.currency,
    });
    if (result.followUpId) {
      await this.notifications.emit('payment.follow_up_created', order.buyerId, {
        orderNo: order.orderNo,
        amount: missing.toString(),
        currency: fresh.currency,
      });
    }
    this.emitRealtime(order.id, {
      paymentId: fresh.id,
      status: partial ? 'PARTIAL' : 'APPROVED',
      amount: received.toString(),
    });

    const saved = await this.loadAdminPayment(fresh.id);
    const followUp = result.followUpId
      ? await this.prisma.payment.findUniqueOrThrow({
          where: { id: result.followUpId },
          include: PAYMENT_INCLUDE,
        })
      : null;
    this.logger.log(
      { paymentId, received: received.toString(), partial, ledger: result.ledgerTransactionId },
      'payment approved',
    );
    return {
      payment: this.view(saved, order, 'staff'),
      followUp: followUp ? this.view(followUp, order, 'staff') : null,
      ledgerTransactionId: result.ledgerTransactionId,
      awaitingSecondApproval: false,
    };
  }

  // POST /admin/payments/:id/reject
  async reject(actor: AccessPayload, paymentId: string, input: RejectPaymentInput) {
    const payment = await this.loadAdminPayment(paymentId);
    const context = await this.loadPaymentContext(payment);
    if (payment.status !== 'PROOF_SUBMITTED') {
      throw this.conflict('INVALID_PAYMENT_STATE', 'Chỉ từ chối được yêu cầu đã có minh chứng.');
    }
    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.payment.updateMany({
        where: { id: payment.id, status: 'PROOF_SUBMITTED' },
        data: {
          status: 'REJECTED',
          confirmedById: actor.sub,
          confirmedAt: now,
          requiresSecondApproval: false,
          approvalCount: 0,
          firstApprovedById: null,
          firstApprovedAt: null,
          firstApprovedAmount: null,
          secondApprovedById: null,
          secondApprovedAt: null,
          exceptionCode: input.exceptionCode ?? payment.exceptionCode,
          note: input.reason,
        },
      });
      if (changed.count === 0) {
        throw this.conflict('INVALID_PAYMENT_STATE', 'Yêu cầu vừa được xử lý bởi người khác.');
      }
      if (context.order) {
        await tx.orderEvent.create({
          data: {
            orderId: context.order.id,
            type: 'payment.rejected',
            actorId: actor.sub,
            message: `Từ chối minh chứng thanh toán: ${input.reason}`,
            data: {
              paymentId: payment.id,
              paymentNo: payment.paymentNo,
              reason: input.reason,
              exceptionCode: input.exceptionCode ?? null,
            },
          },
        });
      }
      return tx.payment.findUniqueOrThrow({ where: { id: payment.id }, include: PAYMENT_INCLUDE });
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'payment.rejected',
      entityType: 'payment',
      entityId: payment.id,
      after: {
        paymentNo: payment.paymentNo,
        purposeType: payment.purposeType,
        purposeId: payment.purposeId,
        reason: input.reason,
        exceptionCode: input.exceptionCode ?? null,
      },
    });

    if (context.order) {
      await this.notifications.emit('payment.rejected', context.order.buyerId, {
        orderNo: context.order.orderNo,
        paymentNo: payment.paymentNo,
        reason: input.reason,
      });
      this.emitRealtime(context.order.id, { paymentId: payment.id, status: 'REJECTED' });
    } else if (context.participation) {
      await this.notifications.emit('participation.payment_rejected', payment.userId, {
        campaignName: context.participation.campaignName,
        reason: input.reason,
      });
    } else if (context.retailRegistration) {
      await this.notifications.emit('retail.deposit_rejected', payment.userId, {
        productName: context.retailRegistration.productName,
        reason: input.reason,
      });
    } else {
      await this.notifications.emit('payment.rejected', payment.userId, {
        orderNo: payment.purposeId ?? '',
        paymentNo: payment.paymentNo,
        reason: input.reason,
      });
    }
    return this.view(updated, context.order, 'staff');
  }

  // POST /admin/payments/:id/request-more
  async requestMore(actor: AccessPayload, paymentId: string, input: RequestMorePaymentInput) {
    const payment = await this.loadAdminPayment(paymentId);
    const context = await this.loadPaymentContext(payment);
    if (!['PROOF_SUBMITTED', 'AWAITING_PROOF'].includes(payment.status)) {
      throw this.conflict('INVALID_PAYMENT_STATE', 'Yêu cầu này không thể yêu cầu bổ sung.');
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.payment.updateMany({
        where: { id: payment.id, status: payment.status },
        data: {
          status: 'AWAITING_PROOF',
          proofSubmittedAt: null,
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
      if (changed.count === 0) {
        throw this.conflict('INVALID_PAYMENT_STATE', 'Yêu cầu vừa thay đổi trạng thái.');
      }
      if (context.order) {
        await tx.orderEvent.create({
          data: {
            orderId: context.order.id,
            type: 'payment.more_requested',
            actorId: actor.sub,
            message: `Yêu cầu bổ sung minh chứng: ${input.reason}`,
            data: { paymentId: payment.id, paymentNo: payment.paymentNo, reason: input.reason },
          },
        });
      }
      return tx.payment.findUniqueOrThrow({ where: { id: payment.id }, include: PAYMENT_INCLUDE });
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'payment.more_requested',
      entityType: 'payment',
      entityId: payment.id,
      after: {
        paymentNo: payment.paymentNo,
        purposeType: payment.purposeType,
        purposeId: payment.purposeId,
        reason: input.reason,
      },
    });

    await this.notifications.emit('payment.more_requested', payment.userId, {
      orderNo:
        context.order?.orderNo ??
        context.participation?.campaignName ??
        context.retailRegistration?.registrationNo ??
        payment.purposeId ??
        '',
      paymentNo: payment.paymentNo,
      reason: input.reason,
    });
    return this.view(updated, context.order, 'staff');
  }

  // POST /admin/payments/:id/reopen-expired (P5.16) — customer transferred money
  // after or near deadline and submitted proof late; admin reopens the expired
  // payment request for a bounded window so the payer can attach their proof.
  async reopenExpired(actor: AccessPayload, paymentId: string, input: ReopenExpiredPaymentInput) {
    const initial = await this.loadAdminPayment(paymentId);
    const payment = await this.expireOne(initial, true);
    if (payment.status !== 'EXPIRED') {
      throw this.conflict(
        'PAYMENT_NOT_EXPIRED',
        'Chỉ mở lại được yêu cầu thanh toán đang ở trạng thái Hết hạn (EXPIRED).',
      );
    }

    if (payment.purposeType && payment.purposeId) {
      const superseding = await this.prisma.payment.findFirst({
        where: {
          purposeType: payment.purposeType,
          purposeId: payment.purposeId,
          kind: payment.kind,
          id: { not: payment.id },
          status: { in: [...ACTIVE_STATUSES, ...PAID_STATUSES] },
        },
        select: { id: true, paymentNo: true, status: true },
      });
      if (superseding) {
        throw this.conflict(
          'PAYMENT_ALREADY_SUPERSEDED',
          `Đã có yêu cầu thanh toán mới (${superseding.paymentNo}, ${superseding.status}) cho cùng hạng mục; không mở lại yêu cầu cũ.`,
        );
      }
    }

    const context = await this.loadPaymentContext(payment);
    const now = new Date();
    const newDueAt = new Date(now.getTime() + input.extendHours * 3_600_000);

    const updated = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.payment.updateMany({
        where: { id: payment.id, status: 'EXPIRED' },
        data: {
          status: 'AWAITING_PROOF',
          dueAt: newDueAt,
          expiredAt: null,
          exceptionCode: 'LATE_REOPENED',
          note: input.reason,
        },
      });
      if (changed.count === 0) {
        throw this.conflict('INVALID_PAYMENT_STATE', 'Yêu cầu vừa thay đổi trạng thái.');
      }
      if (context.order) {
        await tx.orderEvent.create({
          data: {
            orderId: context.order.id,
            type: 'payment.reopened_expired',
            actorId: actor.sub,
            message: `Đã mở lại yêu cầu thanh toán quá hạn thêm ${input.extendHours} giờ: ${input.reason}`,
            data: {
              paymentId: payment.id,
              paymentNo: payment.paymentNo,
              extendHours: input.extendHours,
              dueAt: newDueAt.toISOString(),
              reason: input.reason,
            },
          },
        });
      }
      return tx.payment.findUniqueOrThrow({ where: { id: payment.id }, include: PAYMENT_INCLUDE });
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'payment.reopened_expired',
      entityType: 'payment',
      entityId: payment.id,
      after: {
        paymentNo: payment.paymentNo,
        extendHours: input.extendHours,
        dueAt: newDueAt.toISOString(),
        reason: input.reason,
      },
    });

    await this.notifications.emit('payment.reopened_for_late_proof', payment.userId, {
      paymentNo: payment.paymentNo,
      referenceCode: payment.referenceCode ?? '',
      dueAt: newDueAt.toISOString(),
    });
    return this.view(updated, context.order, 'staff');
  }

  // POST /admin/payments/:id/reverse (P5.16) — mistaken approval or fake proof
  // discovered after approval: posts an immutable mirrored ADJUSTMENT ledger
  // entry, rolls back wallet cache & follow-up/slot state, resolves any open
  // reconciliation item on this payment, and sends a mandatory notification.
  async reverseApproval(
    actor: AccessPayload,
    paymentId: string,
    input: ReverseApprovedPaymentInput,
  ) {
    const payment = await this.loadAdminPayment(paymentId);
    if (!PAID_STATUSES.includes(payment.status)) {
      throw this.conflict(
        'PAYMENT_NOT_APPROVED',
        'Chỉ đảo bút toán được cho khoản thanh toán đã duyệt (APPROVED / PARTIAL / CONFIRMED).',
      );
    }

    const context = await this.loadPaymentContext(payment);
    const now = new Date();
    const payerWalletOwnerId = context.order?.buyerId ?? payment.userId;

    const result = await this.prisma.$transaction(async (tx) => {
      const original = await tx.ledgerTransaction.findFirst({
        where: {
          refType: { in: [...PAYMENT_LEDGER_REF_TYPES] },
          refId: payment.id,
        },
        include: { entries: { include: { account: true } } },
      });
      if (!original) {
        throw this.conflict(
          'PAYMENT_NO_LEDGER_ENTRY',
          'Không tìm thấy bút toán sổ cái gốc của thanh toán này để đảo.',
        );
      }

      const walletRow = await tx.wallet.findUnique({
        where: { userId: payerWalletOwnerId },
        select: { balance: true, heldBalance: true },
      });
      if (walletRow && walletRow.balance.minus(walletRow.heldBalance).lt(payment.amount)) {
        throw this.conflict(
          'WALLET_INSUFFICIENT_FOR_REVERSAL',
          'Số dư khả dụng trong ví người dùng không đủ để đảo bút toán tự động (đã phát sinh rút/chi). Vui lòng đóng băng ví và xử lý thủ công theo Runbook.',
        );
      }

      const posted = await this.ledger.post(tx, {
        type: 'ADJUSTMENT',
        refType: 'reversal',
        refId: original.id,
        currency: original.currency,
        createdById: actor.sub,
        note: `Đảo bút toán duyệt nhầm (${payment.paymentNo}): ${input.reason}`,
        idempotencyKey: `reversal:${original.id}`,
        lines: original.entries.map((entry) => ({
          accountCode: entry.account.code,
          accountName: entry.account.name,
          accountType: entry.account.type,
          side: entry.side === 'DEBIT' ? 'CREDIT' : 'DEBIT',
          amount: entry.amount,
          note: `Đảo ${entry.id}`,
        })),
      });

      const changed = await tx.payment.updateMany({
        where: { id: payment.id, status: payment.status },
        data: {
          status: 'REJECTED',
          exceptionCode: 'APPROVAL_REVERSED',
          reversedAt: now,
          reversedById: actor.sub,
          reversalReason: input.reason,
          reversalLedgerTxId: posted.transactionId,
          note: `Đảo duyệt nhầm: ${input.reason}`.slice(0, 500),
        },
      });
      if (changed.count === 0) {
        throw this.conflict('INVALID_PAYMENT_STATE', 'Thanh toán vừa thay đổi trạng thái.');
      }

      if (payment.purposeType && payment.purposeId) {
        await tx.payment.updateMany({
          where: {
            purposeType: payment.purposeType,
            purposeId: payment.purposeId,
            id: { not: payment.id },
            status: 'AWAITING_PROOF',
            note: { contains: payment.paymentNo },
          },
          data: {
            status: 'EXPIRED',
            expiredAt: now,
            note: `Hủy tự động do đảo thanh toán gốc ${payment.paymentNo}`.slice(0, 500),
          },
        });

        if (payment.purposeType === 'participation') {
          const part = await tx.participation.findUnique({
            where: { id: payment.purposeId },
            select: { id: true, amountPaid: true, status: true },
          });
          if (part) {
            const nextPaid = Prisma.Decimal.max(
              new Prisma.Decimal(0),
              part.amountPaid.minus(payment.amount),
            );
            await tx.participation.update({
              where: { id: part.id },
              data: {
                amountPaid: nextPaid,
                ...(part.status === 'ACTIVE' ? { status: 'PENDING_PAYMENT', paidAt: null } : {}),
              },
            });
          }
        } else if (payment.purposeType === 'retail_registration') {
          await tx.retailRegistration.updateMany({
            where: { id: payment.purposeId, status: 'ACTIVE' },
            data: { status: 'PENDING_DEPOSIT', depositPaidAt: null, activatedAt: null },
          });
        }
      }

      await tx.reconciliationItem.updateMany({
        where: { refType: 'payment', refId: payment.id, status: 'OPEN' },
        data: { status: 'RESOLVED', resolvedById: actor.sub, resolvedAt: now },
      });

      if (context.order) {
        await tx.orderEvent.create({
          data: {
            orderId: context.order.id,
            type: 'payment.reversed',
            actorId: actor.sub,
            message: `Đảo kết quả duyệt thanh toán ${payment.paymentNo}: ${input.reason}`,
            data: {
              paymentId: payment.id,
              paymentNo: payment.paymentNo,
              amount: payment.amount.toString(),
              originalLedgerTxId: original.id,
              reversalLedgerTxId: posted.transactionId,
              reason: input.reason,
            },
          },
        });
      }

      return {
        originalTransactionId: original.id,
        reversalTransactionId: posted.transactionId,
        alreadyReversed: posted.alreadyPosted,
      };
    });

    await this.wallet.syncCache(payerWalletOwnerId);
    if (payment.userId !== payerWalletOwnerId) {
      await this.wallet.syncCache(payment.userId);
    }
    await this.conservation.runAfter('payment.reverse');

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'payment.reversed',
      entityType: 'payment',
      entityId: payment.id,
      after: {
        paymentNo: payment.paymentNo,
        amount: payment.amount.toString(),
        currency: payment.currency,
        reason: input.reason,
        ...result,
      },
    });

    await this.notifications.emit('payment.approval_reversed', payerWalletOwnerId, {
      paymentNo: payment.paymentNo,
      amount: payment.amount.toFixed(2),
      currency: payment.currency,
      reason: input.reason,
    });
    if (context.order) {
      this.emitRealtime(context.order.id, {
        paymentId: payment.id,
        status: 'REJECTED',
        reversed: true,
      });
    }

    const saved = await this.loadAdminPayment(payment.id);
    return {
      payment: this.view(saved, context.order, 'staff'),
      ...result,
    };
  }

  // GET /admin/payments — finance queue with SLA, red overdue indicator, and 2-layer status.
  async listForAdmin(query: ListAdminPaymentsInput) {
    await this.expireDue();
    const now = new Date();
    const slaHours = await this.settings.get<number>('payments.reviewSlaHours');
    const overdueCutoff = new Date(now.getTime() - slaHours * 3_600_000);

    const andConditions: Prisma.PaymentWhereInput[] = [];
    if (query.status) andConditions.push({ status: query.status as PaymentStatus });
    if (query.purposeType) andConditions.push({ purposeType: query.purposeType });
    if (query.orderId) {
      andConditions.push({ purposeType: 'order', purposeId: query.orderId });
    }
    if (query.overdueOnly) {
      if (!query.status) andConditions.push({ status: 'PROOF_SUBMITTED' });
      andConditions.push({
        OR: [
          { proofSubmittedAt: { lt: overdueCutoff } },
          { proofSubmittedAt: null, createdAt: { lt: overdueCutoff } },
        ],
      });
    }
    if (query.awaitingSecondApproval) {
      andConditions.push({
        status: 'PROOF_SUBMITTED',
        requiresSecondApproval: true,
        approvalCount: 1,
      });
    }
    const where: Prisma.PaymentWhereInput = andConditions.length > 0 ? { AND: andConditions } : {};

    const overdueWhere: Prisma.PaymentWhereInput = {
      status: 'PROOF_SUBMITTED',
      OR: [
        { proofSubmittedAt: { lt: overdueCutoff } },
        { proofSubmittedAt: null, createdAt: { lt: overdueCutoff } },
      ],
    };

    const [total, rows, overdueCount, awaitingSecondApprovalCount, pendingReviewCount] =
      await this.prisma.$transaction([
        this.prisma.payment.count({ where }),
        this.prisma.payment.findMany({
          where,
          orderBy: [{ proofSubmittedAt: 'asc' }, { createdAt: 'desc' }],
          skip: (query.page - 1) * query.limit,
          take: query.limit,
          include: PAYMENT_INCLUDE,
        }),
        this.prisma.payment.count({ where: overdueWhere }),
        this.prisma.payment.count({
          where: { status: 'PROOF_SUBMITTED', requiresSecondApproval: true, approvalCount: 1 },
        }),
        this.prisma.payment.count({ where: { status: 'PROOF_SUBMITTED' } }),
      ]);

    const orderIds = [
      ...new Set(
        rows
          .filter((row) => row.purposeType === 'order' && row.purposeId)
          .map((row) => row.purposeId as string),
      ),
    ];
    const participationIds = [
      ...new Set(
        rows
          .filter((row) => row.purposeType === 'participation' && row.purposeId)
          .map((row) => row.purposeId as string),
      ),
    ];
    const retailIds = [
      ...new Set(
        rows
          .filter((row) => row.purposeType === 'retail_registration' && row.purposeId)
          .map((row) => row.purposeId as string),
      ),
    ];

    const [orders, participations, retailRegs] = await Promise.all([
      orderIds.length > 0
        ? this.prisma.order.findMany({
            where: { id: { in: orderIds } },
            select: { id: true, orderNo: true, status: true },
          })
        : Promise.resolve([]),
      participationIds.length > 0
        ? this.prisma.participation.findMany({
            where: { id: { in: participationIds } },
            select: {
              id: true,
              status: true,
              unitsBought: true,
              campaign: { select: { id: true, name: true, stage: true } },
            },
          })
        : Promise.resolve([]),
      retailIds.length > 0
        ? this.prisma.retailRegistration.findMany({
            where: { id: { in: retailIds } },
            select: {
              id: true,
              registrationNo: true,
              status: true,
              quantity: true,
              listing: { select: { product: { select: { name: true } } } },
              store: { select: { id: true, name: true } },
            },
          })
        : Promise.resolve([]),
    ]);

    const orderById = new Map(orders.map((order) => [order.id, order]));
    const participationById = new Map(participations.map((row) => [row.id, row]));
    const retailById = new Map(retailRegs.map((row) => [row.id, row]));

    return {
      items: rows.map((row) => {
        const order = orderById.get(row.purposeId ?? '') ?? null;
        const participation = participationById.get(row.purposeId ?? '') ?? null;
        const retail = retailById.get(row.purposeId ?? '') ?? null;
        return {
          ...this.baseView(row),
          order: order ? { id: order.id, orderNo: order.orderNo, status: order.status } : null,
          participation: participation
            ? {
                id: participation.id,
                status: participation.status,
                unitsBought: participation.unitsBought,
                campaignId: participation.campaign.id,
                campaignName: participation.campaign.name,
                campaignStage: participation.campaign.stage,
              }
            : null,
          retailRegistration: retail
            ? {
                id: retail.id,
                registrationNo: retail.registrationNo,
                status: retail.status,
                quantity: retail.quantity,
                productName: retail.listing.product.name,
                storeName: retail.store.name,
              }
            : null,
          payer: row.user,
          reviewSla: this.computeReviewSla(row, slaHours, now),
          proofs: this.proofViews(row),
        };
      }),
      summary: {
        pendingReviewCount,
        overdueCount,
        awaitingSecondApprovalCount,
        slaHours,
      },
      page: query.page,
      limit: query.limit,
      total,
    };
  }

  // Cron sweep: remind finance admins when PROOF_SUBMITTED items breach reviewSlaHours.
  async remindOverdueReviews(now = new Date()): Promise<{ reminded: number }> {
    const slaHours = await this.settings.get<number>('payments.reviewSlaHours');
    const cutoff = new Date(now.getTime() - slaHours * 3_600_000);
    const cooldown = new Date(now.getTime() - 12 * 3_600_000);

    const overdue = await this.prisma.payment.findMany({
      where: {
        status: 'PROOF_SUBMITTED',
        AND: [
          {
            OR: [
              { proofSubmittedAt: { lt: cutoff } },
              { proofSubmittedAt: null, createdAt: { lt: cutoff } },
            ],
          },
          {
            OR: [{ lastSlaRemindedAt: null }, { lastSlaRemindedAt: { lt: cooldown } }],
          },
        ],
      },
      select: { id: true, paymentNo: true },
      orderBy: { proofSubmittedAt: 'asc' },
      take: 50,
    });
    if (overdue.length === 0) return { reminded: 0 };

    await this.prisma.payment.updateMany({
      where: { id: { in: overdue.map((row) => row.id) } },
      data: { lastSlaRemindedAt: now },
    });
    await this.notifyAdmins('payment.review_overdue', {
      count: overdue.length,
      slaHours,
      paymentNos: overdue
        .slice(0, 10)
        .map((row) => row.paymentNo)
        .join(', '),
    });
    this.logger.log({ reminded: overdue.length, slaHours }, 'overdue payment reviews reminded');
    return { reminded: overdue.length };
  }

  // ------------------------------------------------------------- expiration

  // Lazy + cron sweep: unpaid requests past dueAt become EXPIRED.
  async expireDue(now = new Date()): Promise<number> {
    const result = await this.prisma.payment.updateMany({
      where: { status: 'AWAITING_PROOF', dueAt: { lt: now } },
      data: { status: 'EXPIRED', expiredAt: now },
    });
    return result.count;
  }

  private async expireOne(
    payment: PaymentWithRelations,
    includeRejected = false,
  ): Promise<PaymentWithRelations> {
    const expirable: PaymentStatus[] = includeRejected
      ? ['AWAITING_PROOF', 'REJECTED']
      : ['AWAITING_PROOF'];
    if (!expirable.includes(payment.status) || !payment.dueAt || payment.dueAt >= new Date()) {
      return payment;
    }
    await this.prisma.payment.updateMany({
      where: { id: payment.id, status: payment.status },
      data: { status: 'EXPIRED', expiredAt: new Date() },
    });
    return this.prisma.payment.findUniqueOrThrow({
      where: { id: payment.id },
      include: PAYMENT_INCLUDE,
    });
  }

  // ---------------------------------------------------------------- helpers

  private async loadAccessiblePayment(
    actor: AccessPayload,
    paymentId: string,
  ): Promise<{ payment: PaymentWithRelations; order: OrderRef | null; role: ViewerRole }> {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: PAYMENT_INCLUDE,
    });
    if (!payment) throw new NotFoundException(PAYMENT_NOT_FOUND);

    if (payment.purposeType === 'order') {
      const order = await this.loadOrder(payment.purposeId ?? '');
      const role = await this.resolveOrderRole(order, actor);
      if (!role) throw new NotFoundException(PAYMENT_NOT_FOUND);
      if (role === 'supplier') {
        throw new ForbiddenException('Nhà cung cấp không được xem thông tin thanh toán của khách.');
      }
      return { payment, order, role };
    }

    if (payment.userId === actor.sub) {
      return { payment, order: null, role: 'payer' };
    }
    if (actor.role === Role.Admin || actor.role === Role.Sales || actor.role === Role.Inspector) {
      return { payment, order: null, role: 'staff' };
    }
    throw new NotFoundException(PAYMENT_NOT_FOUND);
  }

  private async loadAdminPayment(paymentId: string): Promise<PaymentWithRelations> {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: PAYMENT_INCLUDE,
    });
    if (!payment) {
      throw new NotFoundException(PAYMENT_NOT_FOUND);
    }
    return payment;
  }

  private async loadOrderPayment(paymentId: string): Promise<PaymentWithRelations> {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: PAYMENT_INCLUDE,
    });
    if (!payment || payment.purposeType !== 'order') {
      throw new NotFoundException(PAYMENT_NOT_FOUND);
    }
    return payment;
  }

  private async loadPaymentContext(payment: PaymentWithRelations): Promise<{
    order: OrderRef | null;
    participation: {
      id: string;
      status: string;
      unitsBought: number;
      campaignId: string;
      campaignName: string;
      campaignStage: string;
    } | null;
    retailRegistration: {
      id: string;
      registrationNo: string;
      status: string;
      quantity: number;
      productName: string;
      storeName: string;
    } | null;
  }> {
    if (payment.purposeType === 'order') {
      const order = await this.loadOrder(payment.purposeId ?? '');
      return { order, participation: null, retailRegistration: null };
    }
    if (payment.purposeType === 'participation' && payment.purposeId) {
      const row = await this.prisma.participation.findUnique({
        where: { id: payment.purposeId },
        select: {
          id: true,
          status: true,
          unitsBought: true,
          campaign: { select: { id: true, name: true, stage: true } },
        },
      });
      return {
        order: null,
        participation: row
          ? {
              id: row.id,
              status: row.status,
              unitsBought: row.unitsBought,
              campaignId: row.campaign.id,
              campaignName: row.campaign.name,
              campaignStage: row.campaign.stage,
            }
          : null,
        retailRegistration: null,
      };
    }
    if (payment.purposeType === 'retail_registration' && payment.purposeId) {
      const row = await this.prisma.retailRegistration.findUnique({
        where: { id: payment.purposeId },
        select: {
          id: true,
          registrationNo: true,
          status: true,
          quantity: true,
          listing: { select: { product: { select: { name: true } } } },
          store: { select: { name: true } },
        },
      });
      return {
        order: null,
        participation: null,
        retailRegistration: row
          ? {
              id: row.id,
              registrationNo: row.registrationNo,
              status: row.status,
              quantity: row.quantity,
              productName: row.listing.product.name,
              storeName: row.store.name,
            }
          : null,
      };
    }
    return { order: null, participation: null, retailRegistration: null };
  }

  private assertChecklistComplete(
    checklist: PaymentVerificationChecklistInput | undefined,
    partial: boolean,
  ): void {
    if (!checklist) return;
    const missingItems: string[] = [];
    if (!checklist.correctReceivingAccount) missingItems.push('correctReceivingAccount');
    if (!partial && !checklist.correctAmount) missingItems.push('correctAmount');
    if (!checklist.correctReference) missingItems.push('correctReference');
    if (!checklist.validTransferTime) missingItems.push('validTransferTime');
    if (!checklist.uniqueProofImage) missingItems.push('uniqueProofImage');
    if (!checklist.settledInBankStatement) missingItems.push('settledInBankStatement');
    if (missingItems.length > 0) {
      throw new BadRequestException({
        code: 'CHECKLIST_INCOMPLETE',
        message: `Cần xác nhận đầy đủ checklist đối chiếu trước khi duyệt (thiếu: ${missingItems.join(', ')}).`,
        details: { missingItems },
      });
    }
  }

  private computeReviewSla(payment: PaymentWithRelations, slaHours: number, now: Date) {
    const anchor = payment.proofSubmittedAt ?? payment.createdAt;
    const slaDueAt = new Date(anchor.getTime() + slaHours * 3_600_000);
    const isPendingReview = payment.status === 'PROOF_SUBMITTED';
    const diffMs = now.getTime() - slaDueAt.getTime();
    const isOverdue = isPendingReview && diffMs > 0;
    return {
      slaHours,
      anchorAt: anchor,
      slaDueAt,
      isOverdue,
      overdueMinutes: isOverdue ? Math.ceil(diffMs / 60_000) : 0,
      remainingMinutes: isPendingReview && diffMs < 0 ? Math.ceil(-diffMs / 60_000) : 0,
      highlight: isOverdue
        ? ('danger' as const)
        : isPendingReview
          ? ('warning' as const)
          : ('normal' as const),
      overdueColor: isOverdue ? ('red' as const) : null,
    };
  }

  private async lookupBankStatementMatch(payment: PaymentWithRelations) {
    const orFilters: Prisma.BankStatementLineWhereInput[] = [{ matchedPaymentId: payment.id }];
    if (payment.referenceCode) {
      orFilters.push({
        amount: { gt: 0 },
        OR: [
          { reference: payment.referenceCode },
          { description: { contains: payment.referenceCode } },
        ],
      });
    }
    const line = await this.prisma.bankStatementLine.findFirst({
      where: { OR: orFilters },
      orderBy: [{ matchedPaymentId: 'desc' }, { transactionDate: 'desc' }],
      select: {
        id: true,
        status: true,
        amount: true,
        transactionDate: true,
        description: true,
        reference: true,
        matchedPaymentId: true,
      },
    });
    if (!line) {
      return {
        matched: false,
        lineId: null,
        status: null,
        amount: null,
        transactionDate: null,
        description: null,
      };
    }
    return {
      matched: true,
      lineId: line.id,
      status: line.status,
      amount: line.amount.toString(),
      transactionDate: line.transactionDate,
      description: line.description,
    };
  }

  private async finalizeParticipationApproval(
    actor: AccessPayload,
    fresh: PaymentWithRelations,
    params: {
      received: Prisma.Decimal;
      requested: Prisma.Decimal;
      partial: boolean;
      missing: Prisma.Decimal;
      now: Date;
      receivedAt: Date;
      needsTwoLayers: boolean;
      mergedChecklist: Record<string, unknown>;
      checklistRecord: Record<string, unknown>;
      note?: string;
    },
  ) {
    const participation = await this.prisma.participation.findUnique({
      where: { id: fresh.purposeId ?? '' },
      include: { campaign: true },
    });
    if (!participation) throw new NotFoundException('Lượt tham gia lô không tồn tại.');
    if (participation.status !== 'PENDING_PAYMENT') {
      throw this.conflict('INVALID_PARTICIPATION_STATE', 'Lượt tham gia không chờ thanh toán.');
    }

    const payable = new Prisma.Decimal(participation.campaign.costPrice).times(
      participation.unitsBought,
    );
    const paymentDueDays = (await this.settings.get<number>('campaigns.paymentDueDays')) || 3;
    const expectedApprovalCount = params.needsTwoLayers ? 1 : 0;

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM campaigns WHERE id = ${participation.campaignId} AND deletedAt IS NULL FOR UPDATE
      `;
      const changed = await tx.payment.updateMany({
        where: {
          id: fresh.id,
          status: 'PROOF_SUBMITTED',
          approvalCount: expectedApprovalCount,
        },
        data: {
          status: params.partial ? 'PARTIAL' : 'APPROVED',
          amount: params.received,
          approvedAmount: params.received,
          confirmedById: actor.sub,
          confirmedAt: params.now,
          receivedAt: params.receivedAt,
          requiresSecondApproval: params.needsTwoLayers,
          approvalCount: params.needsTwoLayers ? 2 : 1,
          ...(params.needsTwoLayers
            ? { secondApprovedById: actor.sub, secondApprovedAt: params.now }
            : {
                firstApprovedById: actor.sub,
                firstApprovedAt: params.now,
                firstApprovedAmount: params.received,
              }),
          verificationChecklist: params.mergedChecklist as Prisma.InputJsonValue,
          note: params.note ?? fresh.note,
        },
      });
      if (changed.count === 0) {
        throw this.conflict('INVALID_PAYMENT_STATE', 'Yêu cầu vừa được xử lý bởi người khác.');
      }

      const ledger = await this.ledger.post(tx, {
        type: 'PAYMENT',
        refType: 'participation_payment',
        refId: fresh.id,
        currency: fresh.currency,
        createdById: actor.sub,
        note: `Duyệt thanh toán tham gia lô ${fresh.paymentNo}`,
        idempotencyKey: `participation-payment:${fresh.id}`,
        lines: [
          {
            accountCode: 'CVC-BANK',
            accountName: 'Tiền gửi ngân hàng CVC',
            accountType: 'ASSET',
            side: 'DEBIT',
            amount: params.received,
          },
          {
            accountCode: `CUS-${participation.userId}`,
            accountName: `Người tham gia lô ${participation.userId}`,
            accountType: 'LIABILITY',
            side: 'CREDIT',
            amount: params.received,
          },
        ],
      });
      if (ledger.alreadyPosted) {
        throw this.conflict('PAYMENT_ALREADY_POSTED', 'Khoản này đã được ghi sổ cái.');
      }
      await tx.wallet.updateMany({
        where: { userId: participation.userId },
        data: { balance: { increment: params.received } },
      });

      const totalPaid = participation.amountPaid.plus(params.received);
      const activated = !params.partial && !totalPaid.lt(payable);
      const slot = await tx.participation.updateMany({
        where: { id: participation.id, status: participation.status },
        data: {
          amountPaid: totalPaid,
          ...(activated ? { status: 'ACTIVE' as const, paidAt: params.now } : {}),
        },
      });
      if (slot.count === 0) {
        throw this.conflict('PARTICIPATION_CHANGED', 'Lượt tham gia vừa thay đổi trạng thái.');
      }

      let followUpId: string | null = null;
      if (params.partial) {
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
            amount: params.missing,
            requestedAmount: params.missing,
            referenceCode: await this.uniqueGenericReference('PAR', tx),
            receivingAccountId: account.id,
            currency: fresh.currency,
            status: 'AWAITING_PROOF',
            dueAt: new Date(params.now.getTime() + paymentDueDays * 86_400_000),
            note: `Phần còn thiếu của ${fresh.paymentNo}`,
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
          note: `Duyệt thanh toán ${params.received} VND cho ${participation.unitsBought} đơn vị${
            params.partial ? ` (còn thiếu ${params.missing}).` : ', lượt tham gia đã kích hoạt.'
          }`,
        },
      });
      return { ledgerTransactionId: ledger.transactionId, followUpId, activated };
    });

    await this.conservation.runAfter('participation_payment.approve');
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: params.partial ? 'payment.partial_approved' : 'payment.approved',
      entityType: 'payment',
      entityId: fresh.id,
      after: {
        paymentNo: fresh.paymentNo,
        purposeType: 'participation',
        purposeId: participation.id,
        receivedAmount: params.received.toString(),
        requestedAmount: params.requested.toString(),
        partial: params.partial,
        activated: result.activated,
        approvalCount: params.needsTwoLayers ? 2 : 1,
        firstApprovedById: params.needsTwoLayers ? fresh.firstApprovedById : actor.sub,
        secondApprovedById: params.needsTwoLayers ? actor.sub : null,
        ledgerTransactionId: result.ledgerTransactionId,
        checklist: params.checklistRecord,
      },
    });
    await this.notifications.emit('participation.paid', participation.userId, {
      campaignName: participation.campaign.name,
      amountPaid: params.received.toString(),
      status: result.activated ? 'ACTIVE' : 'PENDING_PAYMENT',
    });
    if (result.followUpId) {
      await this.notifications.emit('participation.payment_follow_up', participation.userId, {
        campaignName: participation.campaign.name,
        missingAmount: params.missing.toString(),
      });
    }

    const saved = await this.loadAdminPayment(fresh.id);
    const followUp = result.followUpId
      ? await this.prisma.payment.findUniqueOrThrow({
          where: { id: result.followUpId },
          include: PAYMENT_INCLUDE,
        })
      : null;
    return {
      payment: this.view(saved, null, 'staff'),
      followUp: followUp ? this.view(followUp, null, 'staff') : null,
      ledgerTransactionId: result.ledgerTransactionId,
      awaitingSecondApproval: false,
      participationStatus: result.activated ? 'ACTIVE' : 'PENDING_PAYMENT',
    };
  }

  private async finalizeRetailDepositApproval(
    actor: AccessPayload,
    fresh: PaymentWithRelations,
    params: {
      received: Prisma.Decimal;
      requested: Prisma.Decimal;
      partial: boolean;
      missing: Prisma.Decimal;
      now: Date;
      receivedAt: Date;
      needsTwoLayers: boolean;
      mergedChecklist: Record<string, unknown>;
      checklistRecord: Record<string, unknown>;
      note?: string;
    },
  ) {
    const registration = await this.prisma.retailRegistration.findUnique({
      where: { id: fresh.purposeId ?? '' },
      include: {
        listing: { include: { product: { select: { name: true } } } },
        store: { select: { name: true } },
      },
    });
    if (!registration) throw new NotFoundException('Đăng ký nhận bán không tồn tại.');
    if (registration.status !== 'PENDING_DEPOSIT') {
      throw this.conflict('RETAIL_NOT_AWAITING_DEPOSIT', 'Đăng ký không ở trạng thái chờ đặt cọc.');
    }

    const followUpDueAt = await this.computeProofDueAt(params.now);
    const expectedApprovalCount = params.needsTwoLayers ? 1 : 0;

    const result = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.payment.updateMany({
        where: {
          id: fresh.id,
          status: 'PROOF_SUBMITTED',
          approvalCount: expectedApprovalCount,
        },
        data: {
          status: params.partial ? 'PARTIAL' : 'APPROVED',
          amount: params.received,
          approvedAmount: params.received,
          confirmedById: actor.sub,
          confirmedAt: params.now,
          receivedAt: params.receivedAt,
          requiresSecondApproval: params.needsTwoLayers,
          approvalCount: params.needsTwoLayers ? 2 : 1,
          ...(params.needsTwoLayers
            ? { secondApprovedById: actor.sub, secondApprovedAt: params.now }
            : {
                firstApprovedById: actor.sub,
                firstApprovedAt: params.now,
                firstApprovedAmount: params.received,
              }),
          verificationChecklist: params.mergedChecklist as Prisma.InputJsonValue,
          note: params.note ?? fresh.note,
        },
      });
      if (changed.count === 0) {
        throw this.conflict('INVALID_PAYMENT_STATE', 'Yêu cầu vừa được xử lý bởi người khác.');
      }

      const ledger = await this.ledger.post(tx, {
        type: 'PAYMENT',
        refType: 'retail_deposit',
        refId: fresh.id,
        currency: fresh.currency,
        createdById: actor.sub,
        note: `Duyệt đặt cọc nhận bán ${registration.registrationNo}`,
        idempotencyKey: `retail-deposit:${fresh.id}`,
        lines: [
          {
            accountCode: 'CVC-BANK',
            accountName: 'Tiền gửi ngân hàng CVC',
            accountType: 'ASSET',
            side: 'DEBIT',
            amount: params.received,
          },
          {
            accountCode: `CUS-${registration.userId}`,
            accountName: `Điểm bán nhận hàng ${registration.userId}`,
            accountType: 'LIABILITY',
            side: 'CREDIT',
            amount: params.received,
          },
        ],
      });
      if (ledger.alreadyPosted) {
        throw this.conflict('PAYMENT_ALREADY_POSTED', 'Khoản đặt cọc này đã được ghi sổ cái.');
      }
      await tx.wallet.updateMany({
        where: { userId: registration.userId },
        data: { balance: { increment: params.received } },
      });

      let followUpId: string | null = null;
      if (params.partial) {
        const account = await this.receivingAccounts.resolveActiveForPurpose('DEPOSIT', tx);
        if (!account) {
          throw this.conflict(
            'NO_RECEIVING_ACCOUNT',
            'Chưa có tài khoản nhận tiền đang hoạt động.',
          );
        }
        const followUp = await tx.payment.create({
          data: {
            paymentNo: await this.uniqueValue('paymentNo', () => `CVC-PAY-${hex(6)}`, tx),
            userId: registration.userId,
            purposeType: 'retail_registration',
            purposeId: registration.id,
            kind: 'DEPOSIT',
            amount: params.missing,
            requestedAmount: params.missing,
            referenceCode: await this.uniqueGenericReference('RTL', tx),
            receivingAccountId: account.id,
            currency: fresh.currency,
            status: 'AWAITING_PROOF',
            dueAt: followUpDueAt,
            note: `Phần đặt cọc còn thiếu của ${fresh.paymentNo}`,
          },
          select: { id: true },
        });
        followUpId = followUp.id;
      } else {
        const activated = await tx.retailRegistration.updateMany({
          where: { id: registration.id, status: 'PENDING_DEPOSIT' },
          data: { status: 'ACTIVE', depositPaidAt: params.now, activatedAt: params.now },
        });
        if (activated.count === 0) {
          throw this.conflict('RETAIL_CHANGED', 'Đăng ký vừa thay đổi trạng thái.');
        }
      }
      return { ledgerTransactionId: ledger.transactionId, followUpId };
    });

    await this.conservation.runAfter('retail_deposit.approve');
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: params.partial ? 'payment.partial_approved' : 'payment.approved',
      entityType: 'payment',
      entityId: fresh.id,
      after: {
        paymentNo: fresh.paymentNo,
        purposeType: 'retail_registration',
        purposeId: registration.id,
        receivedAmount: params.received.toString(),
        requestedAmount: params.requested.toString(),
        partial: params.partial,
        approvalCount: params.needsTwoLayers ? 2 : 1,
        firstApprovedById: params.needsTwoLayers ? fresh.firstApprovedById : actor.sub,
        secondApprovedById: params.needsTwoLayers ? actor.sub : null,
        ledgerTransactionId: result.ledgerTransactionId,
        checklist: params.checklistRecord,
      },
    });
    await this.notifications.emit('retail.deposit_approved', registration.userId, {
      productName: registration.listing.product.name,
      storeName: registration.store.name,
      amountPaid: params.received.toString(),
      status: params.partial ? 'PENDING_DEPOSIT' : 'ACTIVE',
    });
    if (result.followUpId) {
      await this.notifications.emit('retail.deposit_follow_up', registration.userId, {
        productName: registration.listing.product.name,
        missingAmount: params.missing.toString(),
      });
    }

    const saved = await this.loadAdminPayment(fresh.id);
    const followUp = result.followUpId
      ? await this.prisma.payment.findUniqueOrThrow({
          where: { id: result.followUpId },
          include: PAYMENT_INCLUDE,
        })
      : null;
    return {
      payment: this.view(saved, null, 'staff'),
      followUp: followUp ? this.view(followUp, null, 'staff') : null,
      ledgerTransactionId: result.ledgerTransactionId,
      awaitingSecondApproval: false,
      registrationStatus: params.partial ? 'PENDING_DEPOSIT' : 'ACTIVE',
    };
  }

  private async uniqueGenericReference(
    prefix: string,
    tx?: Prisma.TransactionClient,
  ): Promise<string> {
    const client = tx ?? this.prisma;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code = `${prefix}${hex(6)}`;
      const exists = await client.payment.findUnique({
        where: { referenceCode: code },
        select: { id: true },
      });
      if (!exists) return code;
    }
    throw this.conflict('REFERENCE_GENERATION_FAILED', 'Không tạo được mã tham chiếu, thử lại.');
  }

  private async loadOrder(orderId: string): Promise<OrderRef> {
    const order = orderId
      ? await this.prisma.order.findUnique({ where: { id: orderId }, select: ORDER_SELECT })
      : null;
    if (!order) throw new NotFoundException(ORDER_NOT_FOUND);
    return order;
  }

  private async resolveOrderRole(
    order: OrderRef,
    actor: AccessPayload,
  ): Promise<ViewerRole | null> {
    if (order.buyerId === actor.sub) return 'buyer';
    const supplierId = await this.supplierIdFor(actor.sub);
    if (supplierId && supplierId === order.supplierId) return 'supplier';
    if (actor.role === Role.Admin || actor.role === Role.Sales || actor.role === Role.Inspector) {
      return 'staff';
    }
    return null;
  }

  private async supplierIdFor(userId: string): Promise<string | null> {
    const account = await this.prisma.supplierAccount.findUnique({
      where: { userId },
      select: { supplierId: true },
    });
    return account?.supplierId ?? null;
  }

  private async computeOrderRemaining(
    order: OrderRef,
    kind: OrderPaymentKind,
  ): Promise<Prisma.Decimal> {
    if (kind === 'SAMPLE_FEE') {
      const sample = await this.prisma.sample.findFirst({
        where: { orderId: order.id, feeAmount: { not: null } },
        orderBy: { createdAt: 'desc' },
        select: { feeAmount: true },
      });
      const target = sample?.feeAmount
        ? new Prisma.Decimal(sample.feeAmount)
        : new Prisma.Decimal(0);
      const paidSample = await this.paidTotalByKind(order.id, order.currency, 'SAMPLE_FEE');
      return target.minus(paidSample);
    }
    const paid = await this.paidTotal(order.id, order.currency);
    const target =
      kind === 'DEPOSIT'
        ? new Prisma.Decimal(order.depositAmount ?? order.totalAmount)
        : new Prisma.Decimal(order.totalAmount);
    return target.minus(paid);
  }

  private async paidTotal(orderId: string, currency: string): Promise<Prisma.Decimal> {
    const result = await this.prisma.payment.aggregate({
      where: {
        purposeType: 'order',
        purposeId: orderId,
        kind: { in: ['DEPOSIT', 'FINAL'] },
        status: { in: PAID_STATUSES },
        currency,
      },
      _sum: { amount: true },
    });
    return result._sum.amount ?? new Prisma.Decimal(0);
  }

  private async paidTotalByKind(
    orderId: string,
    currency: string,
    kind: OrderPaymentKind,
  ): Promise<Prisma.Decimal> {
    const result = await this.prisma.payment.aggregate({
      where: {
        purposeType: 'order',
        purposeId: orderId,
        kind,
        status: { in: PAID_STATUSES },
        currency,
      },
      _sum: { amount: true },
    });
    return result._sum.amount ?? new Prisma.Decimal(0);
  }

  private receivingPurposeForKind(kind: OrderPaymentKind): ReceivingAccountPurposeValue {
    if (kind === 'DEPOSIT') return 'DEPOSIT';
    if (kind === 'SAMPLE_FEE') return 'FEE';
    return 'OTHER';
  }

  // P5.10: configurable deadline — `payments.proofDueHours` (> 0) overrides `payments.proofDueDays`.
  private async computeProofDueAt(now = new Date()): Promise<Date> {
    const [dueHours, dueDays] = await Promise.all([
      this.settings.get<number>('payments.proofDueHours'),
      this.settings.get<number>('payments.proofDueDays'),
    ]);
    const ms = dueHours > 0 ? dueHours * 3_600_000 : dueDays * 86_400_000;
    return new Date(now.getTime() + ms);
  }

  // P5.10: structured, bank-friendly unique reference code (e.g. CVC-ORD-000123-C1).
  private async uniqueOrderReference(
    orderId: string,
    orderNo: string,
    kind: OrderPaymentKind,
    tx?: Prisma.TransactionClient,
  ): Promise<string> {
    const client = tx ?? this.prisma;
    const existingCount = await client.payment.count({
      where: { purposeType: 'order', purposeId: orderId, kind },
    });
    for (let offset = 1; offset <= 20; offset += 1) {
      const code =
        offset <= 12
          ? formatOrderPaymentReference(orderNo, kind, existingCount + offset)
          : `CVC-PAY-${hex(6)}-${offset}`;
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

  private view(payment: PaymentWithRelations, order: OrderRef | null, role: ViewerRole) {
    const isExpired =
      payment.status === 'EXPIRED' ||
      (payment.status === 'AWAITING_PROOF' &&
        Boolean(payment.dueAt && payment.dueAt.getTime() < Date.now()));
    const canSubmit =
      (role === 'buyer' || role === 'payer') &&
      !isExpired &&
      SUBMITTABLE_STATUSES.includes(payment.status) &&
      !(payment.status === 'PROOF_SUBMITTED' && payment.approvalCount > 0);

    return {
      ...this.baseView(payment),
      order: order ? { id: order.id, orderNo: order.orderNo, status: order.status } : null,
      viewerRole: role,
      isExpired,
      requiresProof: true,
      hasProof: payment.proofs.length > 0,
      proofCount: payment.proofs.length,
      // P5.11: users NEVER have a "mark as paid" button without uploading proof
      // and waiting for finance verification.
      canMarkPaid: false,
      canSubmitProof: canSubmit,
      proofs: this.proofViews(payment),
    };
  }

  private baseView(payment: PaymentWithRelations) {
    const now = new Date();
    const isExpired =
      payment.status === 'EXPIRED' ||
      (payment.status === 'AWAITING_PROOF' &&
        Boolean(payment.dueAt && payment.dueAt.getTime() < now.getTime()));
    const accountNo = this.receivingAccounts.decryptAccountNoSafe(
      payment.receivingAccount.accountNoEnc,
    );
    const bankBin =
      payment.receivingAccount.bankBin ??
      resolveBankBin({
        bankCode: payment.receivingAccount.bankCode,
        bankName: payment.receivingAccount.bankName,
      });
    const qrResult = this.vietQr.buildForPayment(payment, now);
    const displayAmount = (payment.requestedAmount ?? payment.amount).toString();

    return {
      id: payment.id,
      paymentNo: payment.paymentNo,
      purposeType: payment.purposeType,
      purposeId: payment.purposeId,
      kind: payment.kind,
      status: payment.status,
      statusLabel: PAYMENT_STATUS_LABELS[payment.status] ?? payment.status,
      currency: payment.currency,
      amount: payment.amount,
      requestedAmount: payment.requestedAmount,
      approvedAmount: payment.approvedAmount,
      referenceCode: payment.referenceCode,
      transferContent: payment.referenceCode,
      dueAt: payment.dueAt,
      proofSubmittedAt: payment.proofSubmittedAt,
      expiredAt: payment.expiredAt,
      receivedAt: payment.receivedAt,
      confirmedAt: payment.confirmedAt,
      approval: {
        requiresSecondApproval: payment.requiresSecondApproval,
        approvalCount: payment.approvalCount,
        firstApprovedById: payment.firstApprovedById,
        firstApprovedAt: payment.firstApprovedAt,
        firstApprovedAmount: payment.firstApprovedAmount,
        secondApprovedById: payment.secondApprovedById,
        secondApprovedAt: payment.secondApprovedAt,
        awaitingSecondApproval:
          payment.status === 'PROOF_SUBMITTED' &&
          payment.requiresSecondApproval &&
          payment.approvalCount === 1,
      },
      verificationChecklist: payment.verificationChecklist,
      exceptionCode: payment.exceptionCode,
      fakeProofAlertedAt: payment.fakeProofAlertedAt,
      reversal: payment.reversedAt
        ? {
            reversedAt: payment.reversedAt,
            reversedById: payment.reversedById,
            reversalReason: payment.reversalReason,
            reversalLedgerTxId: payment.reversalLedgerTxId,
          }
        : null,
      note: payment.note,
      receivingAccount: {
        id: payment.receivingAccount.id,
        bankName: payment.receivingAccount.bankName,
        holderName: payment.receivingAccount.holderName,
        accountNo,
        accountNoMasked: `****${payment.receivingAccount.accountNoLast4}`,
        bankCode: payment.receivingAccount.bankCode,
        bankBin,
        purpose: payment.receivingAccount.purpose,
        branch: payment.receivingAccount.branch,
      },
      // P5.9 + P5.10: copy-friendly transfer instructions & official-account warning.
      transferInstructions: {
        bankName: payment.receivingAccount.bankName,
        bankCode: payment.receivingAccount.bankCode,
        bankBin,
        holderName: payment.receivingAccount.holderName,
        accountNo,
        accountNoMasked: `****${payment.receivingAccount.accountNoLast4}`,
        amount: displayAmount,
        currency: payment.currency,
        transferContent: payment.referenceCode,
        warning: RECEIVING_ACCOUNT_WARNING,
        officialSourceOnly: true,
        expired: isExpired,
      },
      vietQr: qrResult.qr,
      vietQrUnavailableReason: qrResult.unavailableReason,
      createdAt: payment.createdAt,
      updatedAt: payment.updatedAt,
    };
  }

  private proofViews(payment: PaymentWithRelations) {
    return payment.proofs.map((proof) => {
      const files =
        proof.files.length > 0
          ? proof.files.map((item) => ({
              id: item.id,
              fileObjectId: item.fileObjectId,
              mime: item.mime,
              sizeBytes: item.sizeBytes,
              width: item.width,
              height: item.height,
              hasThumbnail: Boolean(item.fileObject?.thumbnailKey),
              scanStatus: item.fileObject?.scanStatus ?? null,
              downloadPath: item.fileObjectId
                ? `/api/v1/payments/${payment.id}/proof-files/${item.fileObjectId}/download`
                : null,
            }))
          : proof.fileObjectId
            ? [
                {
                  id: proof.id,
                  fileObjectId: proof.fileObjectId,
                  mime: proof.fileObject?.detectedMime ?? proof.fileObject?.declaredMime ?? null,
                  sizeBytes: proof.fileObject?.sizeBytes ?? null,
                  width: proof.fileObject?.width ?? null,
                  height: proof.fileObject?.height ?? null,
                  hasThumbnail: Boolean(proof.fileObject?.thumbnailKey),
                  scanStatus: proof.fileObject?.scanStatus ?? null,
                  downloadPath: `/api/v1/payments/${payment.id}/proof-files/${proof.fileObjectId}/download`,
                },
              ]
            : [];

      return {
        id: proof.id,
        fileObjectId: proof.fileObjectId,
        files,
        amount: proof.amount,
        transferredAt: proof.transferredAt,
        senderBank: proof.senderBank,
        senderName: proof.senderName,
        transactionRef: proof.transactionRef,
        note: proof.note,
        uploadedById: proof.uploadedById,
        createdAt: proof.createdAt,
      };
    });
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

  private emitRealtime(orderId: string, payload: Record<string, unknown>): void {
    void this.prisma.dealRoom
      .findUnique({ where: { orderId }, select: { id: true } })
      .then((room) => {
        if (!room) return;
        this.realtime.toDealRoom(room.id, 'payment.status', { orderId, ...payload });
      })
      .catch(() => undefined);
  }

  private conflict(code: string, message: string): ConflictException {
    return new ConflictException({ code, message });
  }
}

function collectProofFileIds(input: SubmitPaymentProofInput): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  if (input.fileObjectId) {
    seen.add(input.fileObjectId);
    result.push(input.fileObjectId);
  }
  for (const id of input.fileObjectIds ?? []) {
    if (!seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

function hex(bytes: number): string {
  return randomBytes(bytes).toString('hex').toUpperCase();
}
