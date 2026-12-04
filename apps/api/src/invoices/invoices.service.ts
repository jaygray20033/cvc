import { randomBytes } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { type Invoice, type InvoiceKind, type InvoiceStatus, Prisma } from '@prisma/client';

import { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { MailService } from '../common/mail/mail.service';
import { FilesService } from '../files/files.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { buildReportCsv, buildReportXlsx, type ReportDocument } from '../reports/report-export';
import { INVOICE_PROVIDER, type InvoiceProvider } from './invoice-provider';
import type {
  AdjustInvoiceInput,
  CreateManualInvoiceInput,
  ExportInvoicesQueryInput,
  ListInvoicesQueryInput,
  MarkInvoiceExemptionInput,
} from './invoices.dto';

const INVOICE_INCLUDE = Prisma.validator<Prisma.InvoiceInclude>()({
  fileObject: {
    select: {
      id: true,
      declaredMime: true,
      detectedMime: true,
      sizeBytes: true,
      status: true,
      scanStatus: true,
    },
  },
  xmlFileObject: {
    select: {
      id: true,
      declaredMime: true,
      detectedMime: true,
      sizeBytes: true,
      status: true,
      scanStatus: true,
    },
  },
  parentInvoice: {
    select: {
      id: true,
      invoiceNo: true,
      serialNo: true,
      externalInvoiceNo: true,
      kind: true,
      status: true,
      amount: true,
      currency: true,
      issuedAt: true,
    },
  },
  childInvoices: {
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      invoiceNo: true,
      serialNo: true,
      externalInvoiceNo: true,
      kind: true,
      status: true,
      amount: true,
      currency: true,
      reason: true,
      issuedAt: true,
      createdAt: true,
    },
  },
  createdBy: {
    select: {
      id: true,
      email: true,
      profile: { select: { displayName: true } },
    },
  },
});

type InvoiceRow = Prisma.InvoiceGetPayload<{ include: typeof INVOICE_INCLUDE }>;

const COLLECTED_PAYMENT_STATUSES = ['APPROVED', 'PARTIAL', 'CONFIRMED'] as const;
const ACTIVE_INVOICE_STATUSES: InvoiceStatus[] = ['ISSUED', 'PAID', 'ADJUSTED'];

@Injectable()
export class InvoicesService {
  private readonly logger = new Logger(InvoicesService.name);
  private readonly appUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly notifications: NotificationsService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
    @Inject(INVOICE_PROVIDER) private readonly provider: InvoiceProvider,
    config: ConfigService,
  ) {
    this.appUrl = config.get<string>('app.appUrl', 'http://localhost:5173').replace(/\/+$/, '');
  }

  // POST /admin/invoices — record an externally-issued manual tax invoice.
  async createManualInvoice(actor: AccessPayload, input: CreateManualInvoiceInput) {
    const existingNumber = await this.prisma.invoice.findUnique({
      where: {
        serialNo_externalInvoiceNo: {
          serialNo: input.serialNo,
          externalInvoiceNo: input.externalInvoiceNo,
        },
      },
      select: { id: true, invoiceNo: true },
    });
    if (existingNumber) {
      throw new ConflictException({
        code: 'DUPLICATE_INVOICE_NUMBER',
        message: `Hóa đơn ký hiệu ${input.serialNo} số ${input.externalInvoiceNo} đã tồn tại (${existingNumber.invoiceNo}).`,
      });
    }

    const context = await this.resolveBillingContext(input);
    if (input.pdfFileObjectId) {
      await this.assertFileReady(input.pdfFileObjectId, 'application/pdf', 'tệp PDF hóa đơn');
    }
    if (input.xmlFileObjectId) {
      await this.assertFileReady(input.xmlFileObjectId, 'application/xml', 'tệp XML hóa đơn');
    }

    const invoiceNo = this.generateInvoiceNo();
    const amountDec = new Prisma.Decimal(input.amount.toFixed(2));
    const subtotalDec =
      input.subtotalAmount !== undefined
        ? new Prisma.Decimal(input.subtotalAmount.toFixed(2))
        : null;
    const taxRateDec =
      input.taxRate !== undefined ? new Prisma.Decimal(input.taxRate.toFixed(2)) : null;
    const taxAmountDec =
      input.taxAmount !== undefined ? new Prisma.Decimal(input.taxAmount.toFixed(2)) : null;

    const providerResult = await this.provider.recordIssued({
      invoiceNo,
      serialNo: input.serialNo,
      externalInvoiceNo: input.externalInvoiceNo,
      buyerName: input.buyerName,
      buyerTaxCode: input.buyerTaxCode ?? null,
      amount: amountDec.toFixed(2),
      currency: input.currency,
      lookupCode: input.lookupCode ?? null,
      lookupUrl: input.lookupUrl ?? null,
    });

    const issuedAt = input.issuedAt ?? new Date();
    let created: InvoiceRow;
    try {
      created = await this.prisma.$transaction(async (tx) => {
        // Remove any prior exemption on the same payment/settlement if finance now issues an invoice.
        if (context.paymentId) {
          await tx.invoiceExemption.deleteMany({
            where: { sourceType: 'payment', sourceId: context.paymentId },
          });
        }
        if (context.settlementId) {
          await tx.invoiceExemption.deleteMany({
            where: { sourceType: 'settlement', sourceId: context.settlementId },
          });
        }

        return tx.invoice.create({
          data: {
            invoiceNo,
            provider: providerResult.provider,
            kind: 'ORIGINAL',
            serialNo: input.serialNo,
            externalInvoiceNo: input.externalInvoiceNo,
            lookupCode: providerResult.lookupCode,
            lookupUrl: providerResult.lookupUrl,
            buyerName: input.buyerName,
            buyerTaxCode: input.buyerTaxCode ?? null,
            buyerAddress: input.buyerAddress ?? null,
            buyerEmail: input.buyerEmail ?? context.recipientEmail ?? null,
            ownerType: context.ownerType,
            ownerId: context.ownerId,
            orderId: context.orderId,
            paymentId: context.paymentId,
            settlementId: context.settlementId,
            subtotalAmount: subtotalDec,
            taxRate: taxRateDec,
            taxAmount: taxAmountDec,
            amount: amountDec,
            currency: input.currency,
            status: 'ISSUED',
            issuedAt,
            fileObjectId: input.pdfFileObjectId ?? null,
            xmlFileObjectId: input.xmlFileObjectId ?? null,
            createdById: actor.sub,
            note: input.note ?? null,
          },
          include: INVOICE_INCLUDE,
        });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException({
          code: 'DUPLICATE_INVOICE_NUMBER',
          message: `Hóa đơn ký hiệu ${input.serialNo} số ${input.externalInvoiceNo} đã tồn tại.`,
        });
      }
      throw error;
    }

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'invoice.issued_manual',
      entityType: 'invoice',
      entityId: created.id,
      after: {
        invoiceNo: created.invoiceNo,
        serialNo: created.serialNo,
        externalInvoiceNo: created.externalInvoiceNo,
        amount: created.amount.toFixed(2),
        currency: created.currency,
        paymentId: created.paymentId,
        settlementId: created.settlementId,
      },
    });

    await this.deliverInvoiceEmail(created, context.recipientUserId, context.recipientEmail).catch(
      (err) => {
        this.logger.error(
          { invoiceId: created.id, err: err instanceof Error ? err.message : String(err) },
          'invoice email enqueue failed (invoice preserved)',
        );
      },
    );
    const reloaded = await this.prisma.invoice.findUniqueOrThrow({
      where: { id: created.id },
      include: INVOICE_INCLUDE,
    });
    return this.view(reloaded);
  }

  // POST /admin/invoices/:id/adjust — cancel, adjust, or replace via a NEW Invoice row.
  // Never mutates the original invoice's serialNo / externalInvoiceNo / amount.
  async adjustInvoice(actor: AccessPayload, parentId: string, input: AdjustInvoiceInput) {
    const parent = await this.prisma.invoice.findUnique({
      where: { id: parentId },
      include: INVOICE_INCLUDE,
    });
    if (!parent) throw new NotFoundException('Hóa đơn không tồn tại.');

    if (parent.status === 'CANCELLED' || parent.status === 'REPLACED') {
      throw new ConflictException({
        code: 'INVOICE_NOT_ADJUSTABLE',
        message: `Hóa đơn đang ở trạng thái ${parent.status}, không thể hủy/thay thế/điều chỉnh tiếp.`,
      });
    }

    if (input.serialNo && input.externalInvoiceNo) {
      const dup = await this.prisma.invoice.findUnique({
        where: {
          serialNo_externalInvoiceNo: {
            serialNo: input.serialNo,
            externalInvoiceNo: input.externalInvoiceNo,
          },
        },
        select: { id: true, invoiceNo: true },
      });
      if (dup) {
        throw new ConflictException({
          code: 'DUPLICATE_INVOICE_NUMBER',
          message: `Hóa đơn ký hiệu ${input.serialNo} số ${input.externalInvoiceNo} đã tồn tại (${dup.invoiceNo}).`,
        });
      }
    }

    if (input.pdfFileObjectId) {
      await this.assertFileReady(input.pdfFileObjectId, 'application/pdf', 'tệp PDF hóa đơn');
    }
    if (input.xmlFileObjectId) {
      await this.assertFileReady(input.xmlFileObjectId, 'application/xml', 'tệp XML hóa đơn');
    }

    await this.provider.recordAdjustment({
      parentInvoiceNo: parent.invoiceNo,
      kind: input.kind,
      reason: input.reason,
    });

    const nextParentStatus: InvoiceStatus =
      input.kind === 'CANCELLATION'
        ? 'CANCELLED'
        : input.kind === 'REPLACEMENT'
          ? 'REPLACED'
          : 'ADJUSTED';
    const childStatus: InvoiceStatus = input.kind === 'CANCELLATION' ? 'CANCELLED' : 'ISSUED';
    const childAmount =
      input.amount !== undefined ? new Prisma.Decimal(input.amount.toFixed(2)) : parent.amount;

    let child: InvoiceRow;
    try {
      child = await this.prisma.$transaction(async (tx) => {
        const updatedParent = await tx.invoice.updateMany({
          where: { id: parent.id, status: parent.status },
          data: { status: nextParentStatus },
        });
        if (updatedParent.count === 0) {
          throw new ConflictException({
            code: 'INVOICE_STATE_CHANGED',
            message: 'Trạng thái hóa đơn vừa thay đổi, vui lòng tải lại.',
          });
        }

        return tx.invoice.create({
          data: {
            invoiceNo: this.generateInvoiceNo(input.kind),
            provider: parent.provider,
            kind: input.kind as InvoiceKind,
            serialNo: input.serialNo ?? null,
            externalInvoiceNo: input.externalInvoiceNo ?? null,
            lookupCode: input.lookupCode ?? null,
            lookupUrl: input.lookupUrl ?? null,
            buyerName: input.buyerName ?? parent.buyerName,
            buyerTaxCode: input.buyerTaxCode ?? parent.buyerTaxCode,
            buyerAddress: input.buyerAddress ?? parent.buyerAddress,
            buyerEmail: input.buyerEmail ?? parent.buyerEmail,
            ownerType: parent.ownerType,
            ownerId: parent.ownerId,
            orderId: parent.orderId,
            paymentId: parent.paymentId,
            settlementId: parent.settlementId,
            subtotalAmount:
              input.subtotalAmount !== undefined
                ? new Prisma.Decimal(input.subtotalAmount.toFixed(2))
                : parent.subtotalAmount,
            taxRate:
              input.taxRate !== undefined
                ? new Prisma.Decimal(input.taxRate.toFixed(2))
                : parent.taxRate,
            taxAmount:
              input.taxAmount !== undefined
                ? new Prisma.Decimal(input.taxAmount.toFixed(2))
                : parent.taxAmount,
            amount: childAmount,
            currency: parent.currency,
            status: childStatus,
            issuedAt: input.issuedAt ?? new Date(),
            fileObjectId: input.pdfFileObjectId ?? null,
            xmlFileObjectId: input.xmlFileObjectId ?? null,
            parentInvoiceId: parent.id,
            reason: input.reason,
            createdById: actor.sub,
            note: input.note ?? null,
          },
          include: INVOICE_INCLUDE,
        });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException({
          code: 'DUPLICATE_INVOICE_NUMBER',
          message: 'Ký hiệu và số hóa đơn mới bị trùng với bản ghi đã có.',
        });
      }
      throw error;
    }

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: `invoice.${input.kind.toLowerCase()}`,
      entityType: 'invoice',
      entityId: child.id,
      before: {
        parentInvoiceId: parent.id,
        parentStatus: parent.status,
      },
      after: {
        parentInvoiceId: parent.id,
        parentNextStatus: nextParentStatus,
        childInvoiceNo: child.invoiceNo,
        kind: child.kind,
        reason: child.reason,
        amount: child.amount.toFixed(2),
      },
    });

    await this.deliverAdjustmentEmail(parent, child).catch((err) => {
      this.logger.error(
        { invoiceId: child.id, err: err instanceof Error ? err.message : String(err) },
        'invoice adjustment email enqueue failed (invoice preserved)',
      );
    });
    const reloaded = await this.prisma.invoice.findUniqueOrThrow({
      where: { id: child.id },
      include: INVOICE_INCLUDE,
    });
    return this.view(reloaded);
  }

  // GET /admin/invoices
  async listAdmin(query: ListInvoicesQueryInput) {
    const where: Prisma.InvoiceWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.kind ? { kind: query.kind } : {}),
      ...(query.paymentId ? { paymentId: query.paymentId } : {}),
      ...(query.settlementId ? { settlementId: query.settlementId } : {}),
      ...(query.orderId ? { orderId: query.orderId } : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: query.from } : {}),
              ...(query.to ? { lte: query.to } : {}),
            },
          }
        : {}),
      ...(query.q
        ? {
            OR: [
              { invoiceNo: { contains: query.q } },
              { serialNo: { contains: query.q } },
              { externalInvoiceNo: { contains: query.q } },
              { buyerName: { contains: query.q } },
              { buyerTaxCode: { contains: query.q } },
              { lookupCode: { contains: query.q } },
            ],
          }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [total, rows] = await Promise.all([
      this.prisma.invoice.count({ where }),
      this.prisma.invoice.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
        include: INVOICE_INCLUDE,
      }),
    ]);

    return {
      provider: this.provider.name,
      page: query.page,
      limit: query.limit,
      total,
      items: rows.map((r) => this.view(r)),
    };
  }

  // GET /admin/invoices/unbilled — collected payments & settlements that still have
  // neither an active Invoice nor an InvoiceExemption ("chưa có hóa đơn").
  async listUnbilled() {
    const [payments, settlements, activeInvoices, exemptions] = await Promise.all([
      this.prisma.payment.findMany({
        where: {
          status: { in: [...COLLECTED_PAYMENT_STATUSES] },
          reversedAt: null,
        },
        orderBy: { confirmedAt: 'desc' },
        take: 500,
        include: {
          user: { select: { id: true, email: true, profile: { select: { displayName: true } } } },
        },
      }),
      this.prisma.settlement.findMany({
        where: {
          status: 'PAID',
          amount: { gt: 0 },
        },
        orderBy: { paidAt: 'desc' },
        take: 500,
      }),
      this.prisma.invoice.findMany({
        where: {
          status: { in: ACTIVE_INVOICE_STATUSES },
          OR: [{ paymentId: { not: null } }, { settlementId: { not: null } }],
        },
        select: { id: true, paymentId: true, settlementId: true },
      }),
      this.prisma.invoiceExemption.findMany({
        select: { id: true, sourceType: true, sourceId: true, reason: true, createdAt: true },
      }),
    ]);

    const invoicedPaymentIds = new Set(
      activeInvoices.map((i) => i.paymentId).filter((v): v is string => Boolean(v)),
    );
    const invoicedSettlementIds = new Set(
      activeInvoices.map((i) => i.settlementId).filter((v): v is string => Boolean(v)),
    );
    const exemptedPaymentIds = new Set(
      exemptions.filter((e) => e.sourceType === 'payment').map((e) => e.sourceId),
    );
    const exemptedSettlementIds = new Set(
      exemptions.filter((e) => e.sourceType === 'settlement').map((e) => e.sourceId),
    );

    const unbilledPayments = payments
      .filter((p) => !invoicedPaymentIds.has(p.id) && !exemptedPaymentIds.has(p.id))
      .map((p) => ({
        sourceType: 'payment' as const,
        sourceId: p.id,
        documentNo: p.paymentNo,
        referenceCode: p.referenceCode,
        purposeType: p.purposeType,
        purposeId: p.purposeId,
        amount: p.amount.toFixed(2),
        currency: p.currency,
        collectedAt: p.confirmedAt ?? p.updatedAt,
        payerUserId: p.userId,
        payerName: p.user?.profile?.displayName ?? p.user?.email ?? null,
        payerEmail: p.user?.email ?? null,
      }));

    const unbilledSettlements = settlements
      .filter((s) => !invoicedSettlementIds.has(s.id) && !exemptedSettlementIds.has(s.id))
      .map((s) => ({
        sourceType: 'settlement' as const,
        sourceId: s.id,
        documentNo: s.settlementNo,
        referenceCode: s.paymentTransactionRef,
        purposeType: 'settlement',
        purposeId: s.storeId,
        amount: s.amount.toFixed(2),
        currency: s.currency,
        collectedAt: s.paidAt ?? s.updatedAt,
        payerUserId: s.ownerType === 'user' ? s.ownerId : null,
        payerName: null,
        payerEmail: null,
      }));

    const items = [...unbilledPayments, ...unbilledSettlements];
    return {
      provider: this.provider.name,
      summary: {
        totalCollectedChecked: payments.length + settlements.length,
        invoicedCount: invoicedPaymentIds.size + invoicedSettlementIds.size,
        exemptedCount: exemptions.length,
        unbilledCount: items.length,
        unbilledPaymentsCount: unbilledPayments.length,
        unbilledSettlementsCount: unbilledSettlements.length,
      },
      items,
      exemptions,
    };
  }

  // POST /admin/invoices/exemptions — mark a collected item as "không xuất" with reason.
  async markExemption(actor: AccessPayload, input: MarkInvoiceExemptionInput) {
    if (input.sourceType === 'payment') {
      const payment = await this.prisma.payment.findUnique({
        where: { id: input.sourceId },
        select: { id: true, status: true, paymentNo: true },
      });
      if (!payment) throw new NotFoundException('Khoản thu (payment) không tồn tại.');
      if (!COLLECTED_PAYMENT_STATUSES.includes(payment.status as never)) {
        throw new BadRequestException({
          code: 'SOURCE_NOT_COLLECTED',
          message: 'Chỉ đánh dấu miễn xuất hóa đơn cho khoản thanh toán đã thu.',
        });
      }
      const activeInv = await this.prisma.invoice.findFirst({
        where: { paymentId: payment.id, status: { in: ACTIVE_INVOICE_STATUSES } },
        select: { invoiceNo: true },
      });
      if (activeInv) {
        throw new ConflictException({
          code: 'SOURCE_ALREADY_INVOICED',
          message: `Khoản thu này đã có hóa đơn hiệu lực (${activeInv.invoiceNo}).`,
        });
      }
    } else {
      const settlement = await this.prisma.settlement.findUnique({
        where: { id: input.sourceId },
        select: { id: true, status: true, settlementNo: true },
      });
      if (!settlement) throw new NotFoundException('Kỳ đối soát (settlement) không tồn tại.');
      if (settlement.status !== 'PAID') {
        throw new BadRequestException({
          code: 'SOURCE_NOT_COLLECTED',
          message: 'Chỉ đánh dấu miễn xuất hóa đơn cho kỳ đối soát đã nộp tiền (PAID).',
        });
      }
      const activeInv = await this.prisma.invoice.findFirst({
        where: { settlementId: settlement.id, status: { in: ACTIVE_INVOICE_STATUSES } },
        select: { invoiceNo: true },
      });
      if (activeInv) {
        throw new ConflictException({
          code: 'SOURCE_ALREADY_INVOICED',
          message: `Kỳ đối soát này đã có hóa đơn hiệu lực (${activeInv.invoiceNo}).`,
        });
      }
    }

    const row = await this.prisma.invoiceExemption.upsert({
      where: {
        sourceType_sourceId: {
          sourceType: input.sourceType,
          sourceId: input.sourceId,
        },
      },
      create: {
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        reason: input.reason,
        markedById: actor.sub,
      },
      update: {
        reason: input.reason,
        markedById: actor.sub,
      },
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'invoice.exemption_marked',
      entityType: 'invoice_exemption',
      entityId: row.id,
      after: {
        sourceType: row.sourceType,
        sourceId: row.sourceId,
        reason: row.reason,
      },
    });

    return row;
  }

  // GET /admin/invoices/export?format=xlsx|csv|json
  async exportRegister(query: ExportInvoicesQueryInput): Promise<
    | {
        filename: string;
        contentType: string;
        body: Buffer;
      }
    | {
        generatedAt: string;
        count: number;
        items: ReturnType<InvoicesService['view']>[];
        unbilledSummary: Awaited<ReturnType<InvoicesService['listUnbilled']>>['summary'];
      }
  > {
    const where: Prisma.InvoiceWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: query.from } : {}),
              ...(query.to ? { lte: query.to } : {}),
            },
          }
        : {}),
    };

    const [rows, unbilled] = await Promise.all([
      this.prisma.invoice.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: 2000,
        include: INVOICE_INCLUDE,
      }),
      this.listUnbilled(),
    ]);

    if (query.format === 'json') {
      return {
        generatedAt: new Date().toISOString(),
        count: rows.length,
        items: rows.map((r) => this.view(r)),
        unbilledSummary: unbilled.summary,
      };
    }

    const doc: ReportDocument = {
      title: 'Sổ hóa đơn điện tử CVC (Xuất thủ công)',
      subtitle: `Xuất lúc ${new Date().toISOString()} — Tổng hóa đơn: ${rows.length}, Chưa xuất: ${unbilled.summary.unbilledCount}, Miễn xuất: ${unbilled.summary.exemptedCount}`,
      tables: [
        {
          name: 'Danh sách hóa đơn',
          headers: [
            'Mã nội bộ',
            'Loại',
            'Trạng thái',
            'Ký hiệu',
            'Số hóa đơn',
            'Ngày lập',
            'Tên người mua',
            'MST người mua',
            'Tiền trước thuế',
            'Thuế suất (%)',
            'Tiền thuế',
            'Tổng tiền',
            'Loại tiền',
            'Mã tra cứu',
            'Link tra cứu',
            'Payment ID',
            'Settlement ID',
            'Hóa đơn gốc',
            'Lý do điều chỉnh/hủy',
          ],
          rows: rows.map((r) => [
            r.invoiceNo,
            r.kind,
            r.status,
            r.serialNo ?? '',
            r.externalInvoiceNo ?? '',
            r.issuedAt?.toISOString().slice(0, 10) ?? '',
            r.buyerName ?? '',
            r.buyerTaxCode ?? '',
            r.subtotalAmount ? r.subtotalAmount.toFixed(2) : '',
            r.taxRate ? r.taxRate.toFixed(2) : '',
            r.taxAmount ? r.taxAmount.toFixed(2) : '',
            r.amount.toFixed(2),
            r.currency,
            r.lookupCode ?? '',
            r.lookupUrl ?? '',
            r.paymentId ?? '',
            r.settlementId ?? '',
            r.parentInvoice?.invoiceNo ?? '',
            r.reason ?? '',
          ]),
        },
        {
          name: 'Khoản đã thu chưa xuất hóa đơn',
          headers: ['Nguồn', 'Mã chứng từ', 'Mã tham chiếu', 'Số tiền', 'Loại tiền', 'Người nộp'],
          rows: unbilled.items.map((u) => [
            u.sourceType,
            u.documentNo,
            u.referenceCode ?? '',
            u.amount,
            u.currency,
            u.payerName ?? u.payerEmail ?? '',
          ]),
        },
        {
          name: 'Khoản đánh dấu không xuất hóa đơn',
          headers: ['Nguồn', 'Source ID', 'Lý do không xuất', 'Thời điểm'],
          rows: unbilled.exemptions.map((e) => [
            e.sourceType,
            e.sourceId,
            e.reason,
            e.createdAt.toISOString(),
          ]),
        },
      ],
    };

    const stamp = new Date().toISOString().slice(0, 10);
    if (query.format === 'csv') {
      return {
        filename: `cvc-invoices-${stamp}.csv`,
        contentType: 'text/csv; charset=utf-8',
        body: buildReportCsv(doc),
      };
    }
    return {
      filename: `cvc-invoices-${stamp}.xlsx`,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      body: buildReportXlsx(doc),
    };
  }

  // GET /admin/invoices/:id
  async getAdminDetail(invoiceId: string) {
    const row = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: INVOICE_INCLUDE,
    });
    if (!row) throw new NotFoundException('Hóa đơn không tồn tại.');
    return this.view(row);
  }

  // GET /me/invoices
  async listMine(actor: AccessPayload) {
    const [myOrders, myPayments, mySettlements] = await Promise.all([
      this.prisma.order.findMany({
        where: { buyerId: actor.sub },
        select: { id: true },
      }),
      this.prisma.payment.findMany({
        where: { userId: actor.sub },
        select: { id: true },
      }),
      this.prisma.settlement.findMany({
        where: { ownerType: 'user', ownerId: actor.sub },
        select: { id: true },
      }),
    ]);

    const orderIds = myOrders.map((o) => o.id);
    const paymentIds = myPayments.map((p) => p.id);
    const settlementIds = mySettlements.map((s) => s.id);

    const orClauses: Prisma.InvoiceWhereInput[] = [{ ownerType: 'user', ownerId: actor.sub }];
    if (orderIds.length > 0) orClauses.push({ orderId: { in: orderIds } });
    if (paymentIds.length > 0) orClauses.push({ paymentId: { in: paymentIds } });
    if (settlementIds.length > 0) orClauses.push({ settlementId: { in: settlementIds } });

    const rows = await this.prisma.invoice.findMany({
      where: { OR: orClauses },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: INVOICE_INCLUDE,
    });

    return { items: rows.map((r) => this.view(r)) };
  }

  // GET /invoices/:id — owner or finance admin; outsiders get 404 (anti-IDOR).
  async getDetailForViewer(actor: AccessPayload, invoiceId: string) {
    const row = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: INVOICE_INCLUDE,
    });
    if (!row) throw new NotFoundException('Hóa đơn không tồn tại.');
    const allowed = await this.canView(actor, row);
    if (!allowed) throw new NotFoundException('Hóa đơn không tồn tại.');
    return this.view(row);
  }

  // GET /invoices/:id/files/:fileKind/download ('pdf' | 'xml')
  async downloadInvoiceFile(actor: AccessPayload, invoiceId: string, fileKind: 'pdf' | 'xml') {
    const row = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: INVOICE_INCLUDE,
    });
    if (!row) throw new NotFoundException('Hóa đơn không tồn tại.');
    const allowed = await this.canView(actor, row);
    if (!allowed) throw new NotFoundException('Hóa đơn không tồn tại.');

    const targetFileId = fileKind === 'xml' ? row.xmlFileObjectId : row.fileObjectId;
    if (!targetFileId) {
      throw new NotFoundException(
        fileKind === 'xml'
          ? 'Hóa đơn này chưa đính kèm tệp XML.'
          : 'Hóa đơn này chưa đính kèm tệp PDF.',
      );
    }
    return this.files.presignAuthorized(actor, targetFileId);
  }

  // Daily cron reminder for finance admins when collected items lack invoices.
  async remindUnbilled(): Promise<{ unbilledCount: number; notifiedAdmins: number }> {
    const unbilled = await this.listUnbilled();
    if (unbilled.summary.unbilledCount === 0) {
      return { unbilledCount: 0, notifiedAdmins: 0 };
    }
    const financeUsers = await this.prisma.userRole.findMany({
      where: { role: { in: ['admin_finance', 'admin_super'] } },
      select: { userId: true },
    });
    const adminIds = [...new Set(financeUsers.map((r) => r.userId))];
    for (const userId of adminIds) {
      await this.notifications.emit('invoice.unbilled_reminder', userId, {
        unbilledCount: unbilled.summary.unbilledCount,
        paymentsCount: unbilled.summary.unbilledPaymentsCount,
        settlementsCount: unbilled.summary.unbilledSettlementsCount,
      });
    }
    this.logger.log(
      { unbilledCount: unbilled.summary.unbilledCount, notifiedAdmins: adminIds.length },
      'reminded finance admins about unbilled collected items',
    );
    return {
      unbilledCount: unbilled.summary.unbilledCount,
      notifiedAdmins: adminIds.length,
    };
  }

  // ------------------------------------------------------------------ helpers

  private async resolveBillingContext(input: CreateManualInvoiceInput): Promise<{
    ownerType: string;
    ownerId: string;
    orderId: string | null;
    paymentId: string | null;
    settlementId: string | null;
    recipientUserId: string | null;
    recipientEmail: string | null;
  }> {
    let ownerType: string | null = input.ownerType ?? null;
    let ownerId: string | null = input.ownerId ?? null;
    let orderId = input.orderId ?? null;
    const paymentId = input.paymentId ?? null;
    const settlementId = input.settlementId ?? null;
    let recipientUserId: string | null = null;
    let recipientEmail: string | null = input.buyerEmail ?? null;

    if (paymentId) {
      const payment = await this.prisma.payment.findUnique({
        where: { id: paymentId },
        include: { user: { select: { id: true, email: true } } },
      });
      if (!payment) throw new NotFoundException('Khoản thanh toán gắn kèm không tồn tại.');
      if (!COLLECTED_PAYMENT_STATUSES.includes(payment.status as never)) {
        throw new BadRequestException({
          code: 'PAYMENT_NOT_COLLECTED',
          message: 'Chỉ xuất hóa đơn cho khoản thanh toán đã duyệt thu tiền.',
        });
      }
      const existingActive = await this.prisma.invoice.findFirst({
        where: { paymentId: payment.id, status: { in: ACTIVE_INVOICE_STATUSES } },
        select: { invoiceNo: true },
      });
      if (existingActive) {
        throw new ConflictException({
          code: 'SOURCE_ALREADY_INVOICED',
          message: `Khoản thanh toán này đã có hóa đơn hiệu lực (${existingActive.invoiceNo}). Vui lòng dùng chức năng điều chỉnh/thay thế.`,
        });
      }
      recipientUserId = payment.userId;
      recipientEmail = recipientEmail ?? payment.user?.email ?? null;
      ownerType = ownerType ?? 'user';
      ownerId = ownerId ?? payment.userId;
      if (!orderId && payment.purposeType === 'order' && payment.purposeId) {
        orderId = payment.purposeId;
      }
    }

    if (settlementId) {
      const settlement = await this.prisma.settlement.findUnique({
        where: { id: settlementId },
      });
      if (!settlement) throw new NotFoundException('Kỳ đối soát gắn kèm không tồn tại.');
      if (settlement.status !== 'PAID') {
        throw new BadRequestException({
          code: 'SETTLEMENT_NOT_PAID',
          message: 'Chỉ xuất hóa đơn cho kỳ đối soát đã nộp tiền (PAID).',
        });
      }
      const existingActive = await this.prisma.invoice.findFirst({
        where: { settlementId: settlement.id, status: { in: ACTIVE_INVOICE_STATUSES } },
        select: { invoiceNo: true },
      });
      if (existingActive) {
        throw new ConflictException({
          code: 'SOURCE_ALREADY_INVOICED',
          message: `Kỳ đối soát này đã có hóa đơn hiệu lực (${existingActive.invoiceNo}).`,
        });
      }
      ownerType = ownerType ?? settlement.ownerType;
      ownerId = ownerId ?? settlement.ownerId;
      if (settlement.ownerType === 'user') {
        recipientUserId = recipientUserId ?? settlement.ownerId;
      } else if (settlement.storeId) {
        const store = await this.prisma.store.findUnique({
          where: { id: settlement.storeId },
          select: { ownerId: true, owner: { select: { email: true } } },
        });
        if (store?.ownerId) {
          recipientUserId = recipientUserId ?? store.ownerId;
          recipientEmail = recipientEmail ?? store.owner?.email ?? null;
        }
      }
    }

    if (orderId) {
      const order = await this.prisma.order.findUnique({
        where: { id: orderId },
        select: { id: true, buyerId: true, buyer: { select: { email: true } } },
      });
      if (!order) throw new NotFoundException('Đơn hàng gắn kèm không tồn tại.');
      recipientUserId = recipientUserId ?? order.buyerId;
      recipientEmail = recipientEmail ?? order.buyer?.email ?? null;
      ownerType = ownerType ?? 'order';
      ownerId = ownerId ?? order.id;
    }

    if (!ownerType || !ownerId) {
      throw new BadRequestException({
        code: 'INVOICE_TARGET_REQUIRED',
        message:
          'Vui lòng gắn hóa đơn với khoản thu (paymentId / settlementId / orderId) hoặc chỉ định rõ ownerType và ownerId.',
      });
    }

    if (!recipientUserId && ownerType === 'user') {
      const user = await this.prisma.user.findUnique({
        where: { id: ownerId },
        select: { id: true, email: true },
      });
      if (user) {
        recipientUserId = user.id;
        recipientEmail = recipientEmail ?? user.email;
      }
    }

    return {
      ownerType,
      ownerId,
      orderId,
      paymentId,
      settlementId,
      recipientUserId,
      recipientEmail,
    };
  }

  private async assertFileReady(
    fileId: string,
    expectedMime: string,
    label: string,
  ): Promise<void> {
    const file = await this.prisma.fileObject.findUnique({
      where: { id: fileId },
      select: { id: true, status: true, scanStatus: true, detectedMime: true, declaredMime: true },
    });
    if (!file) throw new NotFoundException(`Không tìm thấy ${label}.`);
    if (file.status !== 'READY' || file.scanStatus === 'INFECTED') {
      throw new ConflictException({
        code: 'INVOICE_FILE_NOT_READY',
        message: `${label} chưa xác nhận hoặc không vượt qua kiểm tra an toàn.`,
      });
    }
    const mime = file.detectedMime ?? file.declaredMime;
    if (mime !== expectedMime) {
      throw new BadRequestException({
        code: 'INVOICE_FILE_MIME_INVALID',
        message: `${label} phải có định dạng ${expectedMime} (nhận được ${mime}).`,
      });
    }
  }

  private async deliverInvoiceEmail(
    invoice: Invoice,
    recipientUserId: string | null,
    recipientEmail: string | null,
  ): Promise<void> {
    const portalUrl = `${this.appUrl}/app/invoices/${invoice.id}`;
    const payload = {
      invoiceId: invoice.id,
      invoiceNo: invoice.invoiceNo,
      serialNo: invoice.serialNo ?? '',
      externalInvoiceNo: invoice.externalInvoiceNo ?? '',
      buyerName: invoice.buyerName ?? '',
      buyerTaxCode: invoice.buyerTaxCode ?? '',
      amount: invoice.amount.toFixed(2),
      currency: invoice.currency,
      lookupCode: invoice.lookupCode ?? '',
      lookupUrl: invoice.lookupUrl ?? '',
      portalUrl,
    };

    let sent = false;
    if (recipientUserId) {
      await this.notifications.emit('invoice.issued', recipientUserId, payload);
      sent = true;
    }

    // If buyerEmail is explicitly supplied and differs from the account email (e.g. corporate
    // accounting inbox), send a copy directly through MailService as well.
    let accountEmail: string | null = null;
    if (recipientUserId) {
      const user = await this.prisma.user.findUnique({
        where: { id: recipientUserId },
        select: { email: true },
      });
      accountEmail = user?.email ?? null;
    }
    if (
      recipientEmail &&
      (!accountEmail || accountEmail.toLowerCase() !== recipientEmail.toLowerCase())
    ) {
      await this.mail.send({
        to: recipientEmail,
        userId: recipientUserId ?? undefined,
        event: 'invoice.issued',
        category: 'MANDATORY',
        mandatory: true,
        subject: `CVC — Hóa đơn điện tử ${invoice.serialNo ?? ''}-${invoice.externalInvoiceNo ?? ''}`,
        html: `<p>CVC xin gửi thông tin hóa đơn điện tử ký hiệu <strong>${invoice.serialNo ?? ''}</strong> số <strong>${invoice.externalInvoiceNo ?? ''}</strong> (${invoice.amount.toFixed(2)} ${invoice.currency}).</p>${invoice.lookupCode ? `<p>Mã tra cứu: <code>${invoice.lookupCode}</code></p>` : ''}${invoice.lookupUrl ? `<p>Link tra cứu: <a href="${invoice.lookupUrl}">${invoice.lookupUrl}</a></p>` : ''}<p>Tải PDF/XML trên cổng CVC: <a href="${portalUrl}">${portalUrl}</a></p>`,
        text: `CVC gửi hóa đơn điện tử ${invoice.serialNo ?? ''}-${invoice.externalInvoiceNo ?? ''} (${invoice.amount.toFixed(2)} ${invoice.currency}).${invoice.lookupCode ? ` Mã tra cứu: ${invoice.lookupCode}.` : ''}${invoice.lookupUrl ? ` Link tra cứu: ${invoice.lookupUrl}` : ''}`,
      });
      sent = true;
    }

    if (sent) {
      await this.prisma.invoice.update({
        where: { id: invoice.id },
        data: { emailedAt: new Date() },
      });
    }
  }

  private async deliverAdjustmentEmail(parent: Invoice, child: Invoice): Promise<void> {
    const actionLabel =
      child.kind === 'CANCELLATION'
        ? 'hủy'
        : child.kind === 'REPLACEMENT'
          ? 'thay thế'
          : 'điều chỉnh';
    const parentDisplayNo =
      parent.serialNo && parent.externalInvoiceNo
        ? `${parent.serialNo}-${parent.externalInvoiceNo}`
        : parent.invoiceNo;
    const newDisplayNo =
      child.serialNo && child.externalInvoiceNo
        ? `${child.serialNo}-${child.externalInvoiceNo}`
        : '';

    let recipientUserId: string | null = null;
    if (child.ownerType === 'user') {
      recipientUserId = child.ownerId;
    } else if (child.paymentId) {
      const p = await this.prisma.payment.findUnique({
        where: { id: child.paymentId },
        select: { userId: true },
      });
      recipientUserId = p?.userId ?? null;
    } else if (child.orderId) {
      const o = await this.prisma.order.findUnique({
        where: { id: child.orderId },
        select: { buyerId: true },
      });
      recipientUserId = o?.buyerId ?? null;
    }

    if (recipientUserId) {
      await this.notifications.emit('invoice.updated', recipientUserId, {
        invoiceId: child.id,
        parentInvoiceId: parent.id,
        actionLabel,
        parentDisplayNo,
        newDisplayNo,
        reason: child.reason ?? '',
        lookupUrl: child.lookupUrl ?? '',
      });
      await this.prisma.invoice.update({
        where: { id: child.id },
        data: { emailedAt: new Date() },
      });
    } else if (child.buyerEmail) {
      await this.mail.send({
        to: child.buyerEmail,
        event: 'invoice.updated',
        category: 'MANDATORY',
        mandatory: true,
        subject: `CVC — Thông báo ${actionLabel} hóa đơn ${parentDisplayNo}`,
        html: `<p>Hóa đơn điện tử <strong>${parentDisplayNo}</strong> đã được <strong>${actionLabel}</strong>${newDisplayNo ? ` bằng hóa đơn <strong>${newDisplayNo}</strong>` : ''}. Lý do: ${child.reason ?? ''}.</p>`,
        text: `Hóa đơn ${parentDisplayNo} đã được ${actionLabel}. Lý do: ${child.reason ?? ''}.`,
      });
      await this.prisma.invoice.update({
        where: { id: child.id },
        data: { emailedAt: new Date() },
      });
    }
  }

  private async canView(actor: AccessPayload, row: InvoiceRow): Promise<boolean> {
    if (actor.role === 'admin') {
      const roles = await this.prisma.userRole.findMany({
        where: { userId: actor.sub },
        select: { role: true },
      });
      const groups = new Set(roles.map((r) => r.role));
      if (groups.has('admin_finance') || groups.has('admin_super')) return true;
    }
    if (row.ownerType === 'user' && row.ownerId === actor.sub) return true;
    if (row.paymentId) {
      const payment = await this.prisma.payment.findUnique({
        where: { id: row.paymentId },
        select: { userId: true },
      });
      if (payment?.userId === actor.sub) return true;
    }
    if (row.orderId) {
      const order = await this.prisma.order.findUnique({
        where: { id: row.orderId },
        select: { buyerId: true },
      });
      if (order?.buyerId === actor.sub) return true;
    }
    if (row.settlementId) {
      const settlement = await this.prisma.settlement.findUnique({
        where: { id: row.settlementId },
        select: { ownerType: true, ownerId: true, storeId: true },
      });
      if (settlement?.ownerType === 'user' && settlement.ownerId === actor.sub) return true;
      if (settlement?.storeId) {
        const store = await this.prisma.store.findUnique({
          where: { id: settlement.storeId },
          select: { ownerId: true },
        });
        if (store?.ownerId === actor.sub) return true;
      }
    }
    return false;
  }

  private generateInvoiceNo(kind: string = 'ORIGINAL'): string {
    const prefix =
      kind === 'CANCELLATION'
        ? 'CVC-INV-CAN-'
        : kind === 'REPLACEMENT'
          ? 'CVC-INV-REP-'
          : kind === 'ADJUSTMENT'
            ? 'CVC-INV-ADJ-'
            : 'CVC-INV-';
    return `${prefix}${Date.now().toString(36).toUpperCase()}-${randomBytes(3).toString('hex').toUpperCase()}`;
  }

  private view(row: InvoiceRow) {
    return {
      id: row.id,
      invoiceNo: row.invoiceNo,
      provider: row.provider,
      kind: row.kind,
      status: row.status,
      serialNo: row.serialNo,
      externalInvoiceNo: row.externalInvoiceNo,
      lookupCode: row.lookupCode,
      lookupUrl: row.lookupUrl,
      buyerName: row.buyerName,
      buyerTaxCode: row.buyerTaxCode,
      buyerAddress: row.buyerAddress,
      buyerEmail: row.buyerEmail,
      ownerType: row.ownerType,
      ownerId: row.ownerId,
      orderId: row.orderId,
      paymentId: row.paymentId,
      settlementId: row.settlementId,
      subtotalAmount: row.subtotalAmount ? row.subtotalAmount.toFixed(2) : null,
      taxRate: row.taxRate ? row.taxRate.toFixed(2) : null,
      taxAmount: row.taxAmount ? row.taxAmount.toFixed(2) : null,
      amount: row.amount.toFixed(2),
      currency: row.currency,
      issuedAt: row.issuedAt,
      emailedAt: row.emailedAt,
      reason: row.reason,
      note: row.note,
      hasPdf: Boolean(row.fileObjectId),
      hasXml: Boolean(row.xmlFileObjectId),
      pdfDownloadPath: row.fileObjectId ? `/api/v1/invoices/${row.id}/files/pdf/download` : null,
      xmlDownloadPath: row.xmlFileObjectId ? `/api/v1/invoices/${row.id}/files/xml/download` : null,
      parentInvoiceId: row.parentInvoiceId,
      parentInvoice: row.parentInvoice
        ? {
            ...row.parentInvoice,
            amount: row.parentInvoice.amount.toFixed(2),
          }
        : null,
      childInvoices: row.childInvoices.map((c) => ({
        ...c,
        amount: c.amount.toFixed(2),
      })),
      createdBy: row.createdBy
        ? {
            id: row.createdBy.id,
            email: row.createdBy.email,
            name: row.createdBy.profile?.displayName ?? null,
          }
        : null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}
