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

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { ConservationService } from '../common/ledger/conservation.service';
import { LedgerService } from '../common/ledger/ledger.service';
import { FILE_MIME_TYPES, isImageMime } from '../files/files.dto';
import { FilesService } from '../files/files.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { SystemSettingsService } from '../settings/system-settings.service';
import type {
  ApprovePaymentInput,
  CreateOrderPaymentInput,
  ListMyPaymentsInput,
  PaymentQrQueryInput,
  RejectPaymentInput,
  RequestMorePaymentInput,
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
  user: { select: { id: true, email: true } },
});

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
    const [usedLegacyProof, usedProofFile] = await Promise.all([
      this.prisma.paymentProof.findFirst({
        where: { sha256: { in: hashes } },
        select: { id: true, paymentId: true },
      }),
      this.prisma.paymentProofFile.findFirst({
        where: { sha256: { in: hashes } },
        select: { id: true, paymentId: true },
      }),
    ]);
    if (usedLegacyProof || usedProofFile) {
      throw this.conflict(
        'DUPLICATE_PROOF_IMAGE',
        'Ảnh minh chứng này đã được dùng cho một giao dịch khác hoặc đã nộp trước đó.',
      );
    }

    // Cross-payment transactionRef lock: another payment CANNOT reuse the same ref,
    // while appending an additional proof record to THIS payment with the same ref is allowed.
    const [claimedRef, legacyOtherRef] = await Promise.all([
      this.prisma.paymentProofRef.findUnique({
        where: { transactionRef: input.transactionRef },
        select: { paymentId: true },
      }),
      this.prisma.paymentProof.findFirst({
        where: { transactionRef: input.transactionRef, paymentId: { not: payment.id } },
        select: { id: true },
      }),
    ]);
    if ((claimedRef && claimedRef.paymentId !== payment.id) || legacyOtherRef) {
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
          where: { id: payment.id, status: { in: SUBMITTABLE_STATUSES } },
          data: { status: 'PROOF_SUBMITTED', proofSubmittedAt: now },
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

  // POST /admin/payments/:id/approve — records the amount seen in the bank.
  async approve(actor: AccessPayload, paymentId: string, input: ApprovePaymentInput) {
    const payment = await this.loadOrderPayment(paymentId);
    const order = await this.loadOrder(payment.purposeId ?? '');
    await this.expireOne(payment);
    const fresh = await this.loadOrderPayment(paymentId);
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
    const partial = received.lt(requested);
    const missing = requested.minus(received);
    const latestProof = proofs[0];
    const receivedAt = latestProof.transferredAt ?? new Date();
    const followUpDueAt = await this.computeProofDueAt();

    const result = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.payment.updateMany({
        where: { id: fresh.id, status: 'PROOF_SUBMITTED' },
        data: {
          status: partial ? 'PARTIAL' : 'APPROVED',
          amount: received,
          approvedAmount: received,
          confirmedById: actor.sub,
          confirmedAt: new Date(),
          receivedAt,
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

    const saved = await this.loadOrderPayment(fresh.id);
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
    };
  }

  // POST /admin/payments/:id/reject
  async reject(actor: AccessPayload, paymentId: string, input: RejectPaymentInput) {
    const payment = await this.loadOrderPayment(paymentId);
    const order = await this.loadOrder(payment.purposeId ?? '');
    if (payment.status !== 'PROOF_SUBMITTED') {
      throw this.conflict('INVALID_PAYMENT_STATE', 'Chỉ từ chối được yêu cầu đã có minh chứng.');
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.payment.updateMany({
        where: { id: payment.id, status: 'PROOF_SUBMITTED' },
        data: { status: 'REJECTED', confirmedById: actor.sub, note: input.reason },
      });
      if (changed.count === 0) {
        throw this.conflict('INVALID_PAYMENT_STATE', 'Yêu cầu vừa được xử lý bởi người khác.');
      }
      await tx.orderEvent.create({
        data: {
          orderId: order.id,
          type: 'payment.rejected',
          actorId: actor.sub,
          message: `Từ chối minh chứng thanh toán: ${input.reason}`,
          data: { paymentId: payment.id, paymentNo: payment.paymentNo, reason: input.reason },
        },
      });
      return tx.payment.findUniqueOrThrow({ where: { id: payment.id }, include: PAYMENT_INCLUDE });
    });
    await this.notifications.emit('payment.rejected', order.buyerId, {
      orderNo: order.orderNo,
      paymentNo: payment.paymentNo,
      reason: input.reason,
    });
    this.emitRealtime(order.id, { paymentId: payment.id, status: 'REJECTED' });
    return this.view(updated, order, 'staff');
  }

  // POST /admin/payments/:id/request-more
  async requestMore(actor: AccessPayload, paymentId: string, input: RequestMorePaymentInput) {
    const payment = await this.loadOrderPayment(paymentId);
    const order = await this.loadOrder(payment.purposeId ?? '');
    if (!['PROOF_SUBMITTED', 'AWAITING_PROOF'].includes(payment.status)) {
      throw this.conflict('INVALID_PAYMENT_STATE', 'Yêu cầu này không thể yêu cầu bổ sung.');
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.payment.updateMany({
        where: { id: payment.id, status: payment.status },
        data: { status: 'AWAITING_PROOF', proofSubmittedAt: null, note: input.reason },
      });
      if (changed.count === 0) {
        throw this.conflict('INVALID_PAYMENT_STATE', 'Yêu cầu vừa thay đổi trạng thái.');
      }
      await tx.orderEvent.create({
        data: {
          orderId: order.id,
          type: 'payment.more_requested',
          actorId: actor.sub,
          message: `Yêu cầu bổ sung minh chứng: ${input.reason}`,
          data: { paymentId: payment.id, paymentNo: payment.paymentNo, reason: input.reason },
        },
      });
      return tx.payment.findUniqueOrThrow({ where: { id: payment.id }, include: PAYMENT_INCLUDE });
    });
    await this.notifications.emit('payment.more_requested', order.buyerId, {
      orderNo: order.orderNo,
      paymentNo: payment.paymentNo,
      reason: input.reason,
    });
    return this.view(updated, order, 'staff');
  }

  // GET /admin/payments — finance queue, newest proofs first.
  async listForAdmin(query: { status?: string; orderId?: string; page: number; limit: number }) {
    await this.expireDue();
    const where: Prisma.PaymentWhereInput = {};
    if (query.status) where.status = query.status as PaymentStatus;
    if (query.orderId) {
      where.purposeType = 'order';
      where.purposeId = query.orderId;
    }
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.payment.count({ where }),
      this.prisma.payment.findMany({
        where,
        orderBy: [{ proofSubmittedAt: 'desc' }, { createdAt: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: PAYMENT_INCLUDE,
      }),
    ]);
    const orderIds = [...new Set(rows.map((row) => row.purposeId).filter(Boolean))] as string[];
    const orders = await this.prisma.order.findMany({
      where: { id: { in: orderIds } },
      select: { id: true, orderNo: true, status: true },
    });
    const byId = new Map(orders.map((order) => [order.id, order]));
    return {
      items: rows.map((row) => {
        const order = byId.get(row.purposeId ?? '') ?? null;
        return {
          ...this.baseView(row),
          order: order ? { id: order.id, orderNo: order.orderNo, status: order.status } : null,
          payer: row.user,
          proofs: this.proofViews(row),
        };
      }),
      page: query.page,
      limit: query.limit,
      total,
    };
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
      SUBMITTABLE_STATUSES.includes(payment.status);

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
        transactionRef: proof.transactionRef,
        note: proof.note,
        uploadedById: proof.uploadedById,
        createdAt: proof.createdAt,
      };
    });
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
    const ids = new Set(rows.map((row) => row.userId));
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
