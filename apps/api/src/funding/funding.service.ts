import { randomBytes } from 'node:crypto';

import { Role } from '@cvc/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  type AddFundingDocumentsInput,
  type AdminListFundingApplicationsQueryInput,
  type CreateFundingApplicationInput,
  type DecideFundingApplicationInput,
  type ForwardFundingApplicationInput,
  FUNDING_DISCLAIMER,
  FUNDING_DISCLAIMER_VERSION,
  type FundingDocumentInput,
  type ListFundingApplicationsQueryInput,
  type ReviewFundingApplicationInput,
} from './funding.dto';

// P4.50 — funding referral.
//
// CVC is not a credit institution. An applicant submits a business profile and
// supporting documents; an admin reviews it, may ask for more documents, then
// forwards it to an appraisal partner and records that partner's decision. The
// disclaimer is copied onto the row at submission time and returned everywhere
// so it can never be lost from the record.
const APPLICATION_NOT_FOUND = 'Hồ sơ hỗ trợ vốn không tồn tại.';
const REVIEWABLE: string[] = ['SUBMITTED', 'REVIEWING', 'NEED_MORE_DOCS'];
const DOCUMENT_EDITABLE: string[] = ['SUBMITTED', 'NEED_MORE_DOCS'];

const DETAIL_INCLUDE = {
  user: { select: { id: true, email: true } },
  forwardedBy: { select: { id: true, email: true } },
  decidedBy: { select: { id: true, email: true } },
  reviewedBy: { select: { id: true, email: true } },
  documents: {
    orderBy: { createdAt: 'asc' },
    include: {
      fileObject: {
        select: { id: true, s3Key: true, declaredMime: true, sizeBytes: true },
      },
    },
  },
  events: {
    orderBy: { createdAt: 'asc' },
    include: { actor: { select: { id: true, email: true } } },
  },
} satisfies Prisma.FundingApplicationInclude;

type FundingDetail = Prisma.FundingApplicationGetPayload<{ include: typeof DETAIL_INCLUDE }>;

const LIST_INCLUDE = {
  user: { select: { id: true, email: true } },
  _count: { select: { documents: true } },
} satisfies Prisma.FundingApplicationInclude;

type FundingListRow = Prisma.FundingApplicationGetPayload<{ include: typeof LIST_INCLUDE }>;

@Injectable()
export class FundingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  // ------------------------------------------------------------ applicant

  async create(actor: AccessPayload, input: CreateFundingApplicationInput) {
    const documents = input.documents ?? [];
    await this.validateFiles(actor, documents);

    let linkedOrderNo: string | null = null;
    if (input.orderId) {
      const order = await this.prisma.order.findFirst({
        where: {
          id: input.orderId,
          ...(this.isAdmin(actor) ? {} : { buyerId: actor.sub }),
        },
        select: {
          id: true,
          orderNo: true,
          status: true,
          totalAmount: true,
          currency: true,
          LockedTerms: { select: { id: true } },
          dealRoom: {
            select: {
              offers: { where: { status: 'ACCEPTED' }, take: 1, select: { id: true } },
            },
          },
        },
      });
      if (!order) {
        throw new NotFoundException({
          code: 'ORDER_NOT_FOUND',
          message: 'Đơn hàng liên kết không tồn tại.',
        });
      }
      if (order.status === 'CANCELLED') {
        throw new ConflictException({
          code: 'ORDER_CANCELLED',
          message: 'Đơn hàng đã huỷ, không thể lập hồ sơ hỗ trợ vốn.',
        });
      }
      const hasAcceptedOffer = (order.dealRoom?.offers?.length ?? 0) > 0;
      const priceAgreed =
        order.totalAmount.gt(0) &&
        (order.status !== 'NEGOTIATING' || Boolean(order.LockedTerms) || hasAcceptedOffer);
      if (!priceAgreed) {
        throw new ConflictException({
          code: 'ORDER_PRICE_NOT_AGREED',
          message:
            'Đơn hàng chưa chốt giá thỏa thuận; cần chấp nhận báo giá hoặc khóa điều khoản trước khi đề nghị hỗ trợ vốn.',
        });
      }
      const requested = new Prisma.Decimal(input.amountRequested.toFixed(2));
      const own = new Prisma.Decimal((input.ownCapital ?? 0).toFixed(2));
      if (requested.gt(order.totalAmount) || requested.plus(own).gt(order.totalAmount)) {
        throw new BadRequestException({
          code: 'FUNDING_EXCEEDS_ORDER_VALUE',
          message: 'Số vốn đề nghị (cộng vốn tự có) không được vượt tổng giá trị đơn hàng đã chốt.',
        });
      }
      linkedOrderNo = order.orderNo;
    }

    const submittedNoteParts: string[] = [];
    if (input.orderId) {
      submittedNoteParts.push(
        `orderId=${input.orderId}${linkedOrderNo ? ` (${linkedOrderNo})` : ''}`,
      );
    }
    if (input.ownCapital !== undefined) {
      submittedNoteParts.push(`ownCapital=${input.ownCapital.toFixed(2)}`);
    }
    const submittedNote = submittedNoteParts.length > 0 ? submittedNoteParts.join('; ') : null;

    const applicationNo = `CVC-FND-${randomBytes(5).toString('hex').toUpperCase()}`;
    const application = await this.prisma.fundingApplication.create({
      data: {
        applicationNo,
        userId: actor.sub,
        businessName: input.businessName,
        businessType: this.clean(input.businessType),
        taxCode: this.clean(input.taxCode),
        contactName: this.clean(input.contactName),
        contactPhone: this.clean(input.contactPhone),
        contactEmail: this.clean(input.contactEmail),
        amountRequested: new Prisma.Decimal(input.amountRequested.toFixed(2)),
        currency: input.currency,
        purpose: input.purpose,
        status: 'SUBMITTED',
        disclaimer: FUNDING_DISCLAIMER,
        disclaimerVersion: FUNDING_DISCLAIMER_VERSION,
        disclaimerAcknowledgedAt: new Date(),
        documents: documents.length
          ? {
              create: documents.map((document) => ({
                fileObjectId: document.fileObjectId,
                kind: document.kind,
                name: this.clean(document.name),
              })),
            }
          : undefined,
        events: {
          create: {
            action: 'submitted',
            toStatus: 'SUBMITTED',
            note: submittedNote,
            actorId: actor.sub,
          },
        },
      },
      include: DETAIL_INCLUDE,
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'funding.application_created',
      entityType: 'FundingApplication',
      entityId: application.id,
      after: {
        applicationNo: application.applicationNo,
        businessName: application.businessName,
        amountRequested: application.amountRequested.toFixed(2),
        currency: application.currency,
        status: application.status,
        ...(input.orderId ? { orderId: input.orderId } : {}),
        ...(input.ownCapital !== undefined ? { ownCapital: input.ownCapital.toFixed(2) } : {}),
      },
    });
    await this.notifyReviewers('funding.application_submitted', {
      applicationNo: application.applicationNo,
      businessName: application.businessName,
      amount: application.amountRequested.toFixed(2),
      currency: application.currency,
    });
    return {
      ...this.mapDetail(application),
      ...(input.orderId ? { orderId: input.orderId } : {}),
      ...(input.ownCapital !== undefined ? { ownCapital: input.ownCapital.toFixed(2) } : {}),
    };
  }

  async listMine(actor: AccessPayload, query: ListFundingApplicationsQueryInput) {
    const where: Prisma.FundingApplicationWhereInput = {
      userId: actor.sub,
      ...(query.status ? { status: query.status } : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.fundingApplication.count({ where }),
      this.prisma.fundingApplication.findMany({
        where,
        include: LIST_INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);
    return {
      items: rows.map((row) => this.mapList(row)),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async detail(actor: AccessPayload, id: string) {
    const application = await this.prisma.fundingApplication.findFirst({
      where: { id, ...(this.isAdmin(actor) ? {} : { userId: actor.sub }) },
      include: DETAIL_INCLUDE,
    });
    if (!application) throw this.notFound();
    return this.mapDetail(application);
  }

  async addDocuments(actor: AccessPayload, id: string, input: AddFundingDocumentsInput) {
    const application = await this.prisma.fundingApplication.findFirst({
      where: { id, userId: actor.sub },
      select: { id: true, status: true, applicationNo: true },
    });
    if (!application) throw this.notFound();
    if (!DOCUMENT_EDITABLE.includes(application.status)) {
      throw new ConflictException({
        code: 'FUNDING_DOCUMENTS_CLOSED',
        message: 'Chỉ bổ sung tài liệu khi hồ sơ đang chờ xử lý hoặc cần bổ sung.',
      });
    }
    await this.validateFiles(actor, input.documents);

    const resubmit = application.status === 'NEED_MORE_DOCS';
    const updated = await this.prisma.fundingApplication.update({
      where: { id },
      data: {
        ...(resubmit ? { status: 'REVIEWING' } : {}),
        documents: {
          create: input.documents.map((document) => ({
            fileObjectId: document.fileObjectId,
            kind: document.kind,
            name: this.clean(document.name),
          })),
        },
        events: {
          create: {
            action: resubmit ? 'resubmitted' : 'documents_added',
            fromStatus: application.status,
            toStatus: resubmit ? 'REVIEWING' : application.status,
            actorId: actor.sub,
          },
        },
      },
      include: DETAIL_INCLUDE,
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: resubmit ? 'funding.application_resubmitted' : 'funding.documents_added',
      entityType: 'FundingApplication',
      entityId: id,
      before: { status: application.status },
      after: { status: updated.status, added: input.documents.length },
    });
    if (resubmit) {
      await this.notifyReviewers('funding.application_resubmitted', {
        applicationNo: application.applicationNo,
      });
    }
    return this.mapDetail(updated);
  }

  // ---------------------------------------------------------------- admin

  async listAdmin(query: AdminListFundingApplicationsQueryInput) {
    const where: Prisma.FundingApplicationWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.userId ? { userId: query.userId } : {}),
    };
    if (query.q) {
      where.OR = [
        { applicationNo: { contains: query.q } },
        { businessName: { contains: query.q } },
        { taxCode: { contains: query.q } },
        { contactName: { contains: query.q } },
        { contactEmail: { contains: query.q } },
      ];
    }
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.fundingApplication.count({ where }),
      this.prisma.fundingApplication.findMany({
        where,
        include: LIST_INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);
    return {
      items: rows.map((row) => this.mapList(row)),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async review(actor: AccessPayload, id: string, input: ReviewFundingApplicationInput) {
    const application = await this.requireApplication(id);
    if (!REVIEWABLE.includes(application.status)) {
      throw new ConflictException({
        code: 'FUNDING_NOT_REVIEWABLE',
        message: 'Hồ sơ đã chuyển thẩm định hoặc đã có quyết định, không thể đổi trạng thái duyệt.',
      });
    }
    const now = new Date();
    const updated = await this.prisma.fundingApplication.update({
      where: { id },
      data: {
        status: input.action,
        reviewedById: actor.sub,
        reviewedAt: now,
        reviewNote: this.clean(input.note),
        events: {
          create: {
            action: input.action === 'REVIEWING' ? 'reviewing' : 'need_more_docs',
            fromStatus: application.status,
            toStatus: input.action,
            note: this.clean(input.note),
            actorId: actor.sub,
          },
        },
      },
      include: DETAIL_INCLUDE,
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'funding.application_reviewed',
      entityType: 'FundingApplication',
      entityId: id,
      before: { status: application.status },
      after: { status: updated.status, note: this.clean(input.note) },
    });
    await this.notifications.emit(
      input.action === 'REVIEWING'
        ? 'funding.application_reviewing'
        : 'funding.application_need_more_docs',
      application.userId,
      {
        applicationNo: application.applicationNo,
        note: this.clean(input.note) ?? '',
      },
    );
    return this.mapDetail(updated);
  }

  async forward(actor: AccessPayload, id: string, input: ForwardFundingApplicationInput) {
    const application = await this.requireApplication(id);
    if (application.status === 'DECIDED') {
      throw new ConflictException({
        code: 'FUNDING_ALREADY_DECIDED',
        message: 'Hồ sơ đã có quyết định, không thể chuyển lại.',
      });
    }
    const now = new Date();
    const updated = await this.prisma.fundingApplication.update({
      where: { id },
      data: {
        status: 'FORWARDED',
        forwardedTo: input.partnerName,
        forwardedAt: now,
        forwardedById: actor.sub,
        forwardNote: this.clean(input.note),
        events: {
          create: {
            action: 'forwarded',
            fromStatus: application.status,
            toStatus: 'FORWARDED',
            note: this.clean(input.note),
            actorId: actor.sub,
          },
        },
      },
      include: DETAIL_INCLUDE,
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'funding.application_forwarded',
      entityType: 'FundingApplication',
      entityId: id,
      before: { status: application.status },
      after: { status: updated.status, partnerName: input.partnerName },
    });
    await this.notifications.emit('funding.application_forwarded', application.userId, {
      applicationNo: application.applicationNo,
      partnerName: input.partnerName,
    });
    return this.mapDetail(updated);
  }

  async decide(actor: AccessPayload, id: string, input: DecideFundingApplicationInput) {
    const application = await this.requireApplication(id);
    if (application.status !== 'FORWARDED') {
      throw new ConflictException({
        code: 'FUNDING_NOT_FORWARDED',
        message: 'Chỉ hồ sơ đã chuyển thẩm định mới ghi nhận quyết định.',
      });
    }
    const now = new Date();
    const updated = await this.prisma.fundingApplication.update({
      where: { id },
      data: {
        status: 'DECIDED',
        decision: input.decision,
        decisionNote: this.clean(input.note),
        decidedAt: now,
        decidedById: actor.sub,
        events: {
          create: {
            action: 'decided',
            fromStatus: 'FORWARDED',
            toStatus: 'DECIDED',
            note: this.clean(input.note),
            actorId: actor.sub,
          },
        },
      },
      include: DETAIL_INCLUDE,
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'funding.application_decided',
      entityType: 'FundingApplication',
      entityId: id,
      before: { status: application.status },
      after: { status: updated.status, decision: input.decision },
    });
    await this.notifications.emit('funding.application_decided', application.userId, {
      applicationNo: application.applicationNo,
      decision: input.decision,
      note: this.clean(input.note) ?? '',
    });
    return this.mapDetail(updated);
  }

  // -------------------------------------------------------------- helpers

  private async requireApplication(id: string) {
    const application = await this.prisma.fundingApplication.findUnique({ where: { id } });
    if (!application) throw this.notFound();
    return application;
  }

  private async validateFiles(
    actor: AccessPayload,
    documents: FundingDocumentInput[],
  ): Promise<void> {
    if (documents.length === 0) return;
    const ids = [...new Set(documents.map((document) => document.fileObjectId))];
    const files = await this.prisma.fileObject.findMany({
      where: { id: { in: ids } },
      select: { id: true, ownerType: true, ownerId: true, status: true, scanStatus: true },
    });
    if (files.length !== ids.length) {
      throw new BadRequestException({
        code: 'FUNDING_FILE_NOT_FOUND',
        message: 'Một số tài liệu không tồn tại.',
      });
    }
    for (const file of files) {
      if (file.ownerType !== 'user' || file.ownerId !== actor.sub) {
        throw new ForbiddenException({
          code: 'FUNDING_FILE_FORBIDDEN',
          message: 'Bạn chỉ được dùng tệp do chính mình tải lên.',
        });
      }
      if (file.status !== 'READY') {
        throw new BadRequestException({
          code: 'FUNDING_FILE_NOT_READY',
          message: 'Tài liệu chưa hoàn tất upload (chưa READY).',
        });
      }
      if (file.scanStatus === 'INFECTED' || file.scanStatus === 'ERROR') {
        throw new BadRequestException({
          code: 'FUNDING_FILE_UNSAFE',
          message: 'Tài liệu không qua được quét virus.',
        });
      }
    }
  }

  private async notifyReviewers(event: string, data: Record<string, unknown>): Promise<void> {
    const reviewers = await this.prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        userRoles: { some: { role: { in: ['admin_ops', 'admin_super'] } } },
      },
      select: { id: true },
    });
    for (const reviewer of reviewers) {
      await this.notifications.emit(event, reviewer.id, data);
    }
  }

  private mapList(row: FundingListRow) {
    return {
      ...this.mapBase(row),
      applicant: row.user,
      documentCount: row._count.documents,
    };
  }

  private mapDetail(row: FundingDetail) {
    return {
      ...this.mapBase(row),
      applicant: row.user,
      forwardedBy: row.forwardedBy,
      decidedBy: row.decidedBy,
      reviewedBy: row.reviewedBy,
      documents: row.documents.map((document) => ({
        id: document.id,
        fileObjectId: document.fileObjectId,
        kind: document.kind,
        name: document.name,
        createdAt: document.createdAt.toISOString(),
        s3Key: document.fileObject?.s3Key ?? null,
        mime: document.fileObject?.declaredMime ?? null,
        sizeBytes: document.fileObject?.sizeBytes ?? null,
      })),
      events: row.events.map((event) => ({
        id: event.id,
        action: event.action,
        fromStatus: event.fromStatus,
        toStatus: event.toStatus,
        note: event.note,
        actor: event.actor,
        createdAt: event.createdAt.toISOString(),
      })),
    };
  }

  private mapBase(row: {
    id: string;
    applicationNo: string;
    userId: string;
    businessName: string;
    businessType: string | null;
    taxCode: string | null;
    contactName: string | null;
    contactPhone: string | null;
    contactEmail: string | null;
    amountRequested: Prisma.Decimal;
    currency: string;
    purpose: string;
    status: string;
    disclaimer: string;
    disclaimerVersion: string;
    disclaimerAcknowledgedAt: Date;
    forwardedTo: string | null;
    forwardedAt: Date | null;
    forwardNote: string | null;
    decision: string | null;
    decisionNote: string | null;
    decidedAt: Date | null;
    reviewedAt: Date | null;
    reviewNote: string | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: row.id,
      applicationNo: row.applicationNo,
      userId: row.userId,
      businessName: row.businessName,
      businessType: row.businessType,
      taxCode: row.taxCode,
      contactName: row.contactName,
      contactPhone: row.contactPhone,
      contactEmail: row.contactEmail,
      amountRequested: row.amountRequested.toFixed(2),
      currency: row.currency,
      purpose: row.purpose,
      status: row.status,
      disclaimer: row.disclaimer,
      disclaimerVersion: row.disclaimerVersion,
      disclaimerAcknowledgedAt: row.disclaimerAcknowledgedAt.toISOString(),
      forwardedTo: row.forwardedTo,
      forwardedAt: row.forwardedAt?.toISOString() ?? null,
      forwardNote: row.forwardNote,
      decision: row.decision,
      decisionNote: row.decisionNote,
      decidedAt: row.decidedAt?.toISOString() ?? null,
      reviewedAt: row.reviewedAt?.toISOString() ?? null,
      reviewNote: row.reviewNote,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private clean(value: string | null | undefined): string | null {
    if (value === null || value === undefined) return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  private isAdmin(actor: AccessPayload): boolean {
    return actor.role === Role.Admin;
  }

  private notFound(): NotFoundException {
    return new NotFoundException({
      code: 'FUNDING_APPLICATION_NOT_FOUND',
      message: APPLICATION_NOT_FOUND,
    });
  }
}
