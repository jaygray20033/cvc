import { randomBytes } from 'node:crypto';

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
import { SourcingDataSeparationService } from '../sourcing-ops/sourcing-data-separation.service';
import type {
  AddSourcingNoteInput,
  AdminSourcingRequestQueryInput,
  AssignSourcingRequestInput,
  CreateSourcingRequestInput,
  InviteSuppliersInput,
  SourcingRequestQueryInput,
} from './sourcing-requests.dto';

// Buyer RFQs (P4.7) + sales intake/assignment/internal notes (P4.8).
// State machine: OPEN → QUOTED → SELECTED → CONVERTED, with OPEN|QUOTED →
// EXPIRED when expiresAt passes, and * → CANCELLED by the buyer (before a
// quote is selected). Buyer responses never include internal notes/assignee.
const SPEC_DOCUMENT_MIMES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.oasis.opendocument.text',
  'application/vnd.oasis.opendocument.spreadsheet',
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/zip',
  'application/octet-stream',
];

const PRODUCT_MEDIA_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'video/mp4'];

const toJson = (value: unknown): Prisma.InputJsonValue => value as Prisma.InputJsonValue;

@Injectable()
export class SourcingRequestsService {
  private readonly logger = new Logger(SourcingRequestsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly dataSeparation: SourcingDataSeparationService,
  ) {}

  // ---------------------------------------------------------- buyer (P4.7)

  async create(buyer: AccessPayload, input: CreateSourcingRequestInput) {
    if (input.expiresAt && input.expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException('Hạn nhận báo giá phải ở tương lai.');
    }
    if (input.categoryId) await this.assertCategory(input.categoryId);
    if (input.referenceProductId) await this.assertReferenceProduct(input.referenceProductId);
    const fileIds = input.fileObjectIds ?? [];
    const specFileIds = input.specFileObjectIds ?? [];
    const mediaFileIds = input.mediaFileIds ?? [];
    await this.validateFiles(fileIds, undefined, 'tệp đính kèm');
    await this.validateFiles(specFileIds, SPEC_DOCUMENT_MIMES, 'tài liệu thông số kỹ thuật');
    await this.validateFiles(mediaFileIds, PRODUCT_MEDIA_MIMES, 'ảnh/video sản phẩm mẫu');

    const title = input.title ?? input.productName ?? 'Yêu cầu tìm nguồn hàng';
    const productName = input.productName ?? input.title ?? null;
    const quantityUndetermined = input.quantityUndetermined ?? false;
    const quantity = quantityUndetermined ? null : (input.quantity ?? null);
    const targetCurrency = input.targetCurrency ?? (input.currency === 'CNY' ? 'CNY' : 'VND');
    const currency =
      input.currency ??
      (input.targetCurrency === 'CNY' || input.targetCurrency === 'USD'
        ? input.targetCurrency
        : 'VND');
    const targetPrice = input.targetPrice ?? input.targetUnitPrice ?? null;
    const preferredReplyChannels = input.preferredReplyChannels ?? [];
    const structuredSpecs = input.structuredSpecs ?? [];
    const referenceLinks = input.referenceLinks ?? [];
    const submittedAt = new Date().toISOString();

    // H4 — immutable snapshot of exactly what the customer submitted, so VN
    // staff can always compare "Phiếu khách gửi" with "Phiếu xử lý nội bộ".
    const customerOriginalPayload = toJson({
      version: 1,
      submittedAt,
      title: input.title ?? null,
      productName: input.productName ?? null,
      content: input.content ?? null,
      quantity,
      quantityUndetermined,
      quantityUnit: input.quantityUnit ?? 'Cái',
      market: input.market ?? null,
      categoryId: input.categoryId ?? null,
      categoryUnknownByCustomer: input.categoryUnknownByCustomer ?? false,
      categoryBreadcrumbSnapshot: input.categoryBreadcrumbSnapshot ?? null,
      referenceProductId: input.referenceProductId ?? null,
      sourceStoreId: input.sourceStoreId ?? null,
      sourceStoreSlug: input.sourceStoreSlug ?? null,
      targetPrice: input.targetPrice ?? null,
      targetUnitPrice: input.targetUnitPrice ?? null,
      currency: input.currency ?? null,
      targetCurrency,
      specFilesProvided: input.specFilesProvided ?? specFileIds.length > 0,
      specFileObjectIds: specFileIds,
      structuredSpecs,
      additionalRequirements: input.additionalRequirements ?? null,
      mediaFileIds,
      referenceLinks,
      contactFullName: input.contactFullName ?? null,
      customerEntityType: input.customerEntityType ?? 'INDIVIDUAL',
      companyName: input.companyName ?? null,
      preferredReplyChannels,
      contactName: input.contactName ?? null,
      contactPhone: input.contactPhone ?? null,
      contactZalo: input.contactZalo ?? null,
      contactEmail: input.contactEmail ?? null,
      fileObjectIds: fileIds,
      expiresAt: input.expiresAt?.toISOString() ?? null,
      startExperience: input.startExperience ?? false,
    });

    const attachmentCreates = [
      ...fileIds.map((fileObjectId, index) => ({
        fileObjectId,
        kind: 'OTHER' as const,
        sortIndex: index,
      })),
      ...specFileIds.map((fileObjectId, index) => ({
        fileObjectId,
        kind: 'SPEC_DOCUMENT' as const,
        sortIndex: index,
      })),
      ...mediaFileIds.map((fileObjectId, index) => ({
        fileObjectId,
        kind: 'MEDIA' as const,
        sortIndex: index,
      })),
    ];

    let targetStore: {
      id: string;
      slug: string;
      name: string;
      verifiedBadge: boolean;
      supplierId: string;
    } | null = null;
    if (input.sourceStoreId || input.sourceStoreSlug) {
      targetStore = await this.prisma.supplierStore.findFirst({
        where: {
          ...(input.sourceStoreId ? { id: input.sourceStoreId } : { slug: input.sourceStoreSlug }),
          status: 'APPROVED',
          publishedAt: { not: null },
          supplier: { status: 'ACTIVE', deletedAt: null },
        },
        select: {
          id: true,
          slug: true,
          name: true,
          verifiedBadge: true,
          supplierId: true,
        },
      });
      if (!targetStore) {
        throw new NotFoundException('Gian hàng nhà cung cấp không tồn tại hoặc đã ngừng hiển thị.');
      }
    }

    const requestNo = `CVC-RFQ-${randomBytes(5).toString('hex').toUpperCase()}`;
    const request = await this.prisma.$transaction(async (tx) => {
      const created = await tx.sourcingRequest.create({
        data: {
          requestNo,
          buyerId: buyer.sub,
          productName,
          title,
          content: input.content,
          quantity,
          quantityUndetermined,
          quantityUnit: input.quantityUnit ?? 'Cái',
          specFilesProvided: input.specFilesProvided ?? specFileIds.length > 0,
          structuredSpecs: toJson(structuredSpecs),
          additionalRequirements: input.additionalRequirements,
          mediaFileIds: toJson(mediaFileIds),
          referenceLinks: toJson(referenceLinks),
          market: input.market,
          categoryId: input.categoryId,
          categoryUnknownByCustomer: input.categoryUnknownByCustomer ?? false,
          categoryBreadcrumbSnapshot: input.categoryBreadcrumbSnapshot,
          referenceProductId: input.referenceProductId,
          sourceStoreId: targetStore?.id ?? null,
          isTargeted: Boolean(targetStore),
          targetedSupplierIds: targetStore ? [targetStore.supplierId] : undefined,
          // P4.11: guided experience requests are concierge workflow.
          workflow: input.startExperience ? 'CONCIERGE' : 'STANDARD',
          targetPrice,
          targetUnitPrice: input.targetUnitPrice,
          targetCurrency,
          currency,
          contactFullName: input.contactFullName,
          customerEntityType: input.customerEntityType ?? 'INDIVIDUAL',
          companyName: input.companyName,
          preferredReplyChannels: toJson(preferredReplyChannels),
          contactName: input.contactName,
          contactPhone: input.contactPhone,
          contactZalo: input.contactZalo,
          contactEmail: input.contactEmail,
          customerOriginalPayload,
          expiresAt: input.expiresAt,
          status: 'OPEN',
          attachments: attachmentCreates.length ? { create: attachmentCreates } : undefined,
          ...(targetStore
            ? {
                invitations: {
                  create: {
                    supplierId: targetStore.supplierId,
                    invitedById: buyer.sub,
                  },
                },
              }
            : {}),
        },
        include: {
          attachments: { include: { fileObject: { select: { s3Key: true } } } },
          category: { select: { id: true, name: true } },
          sourceStore: { select: { slug: true, name: true, verifiedBadge: true } },
        },
      });

      if (targetStore) {
        await tx.supplierStore.update({
          where: { id: targetStore.id },
          data: { rfqCount: { increment: 1 } },
        });
      }

      // H5.1 — automatically create the 1-1 VN SourcingIntakeSheet (48h SLA + CN team routing).
      await this.dataSeparation.createInitialIntakeSheet(tx, {
        requestId: created.id,
        createdAt: created.createdAt,
        productNameVi: productName ?? title,
        categoryId: input.categoryId ?? null,
        quantity,
        quantityUnit: input.quantityUnit ?? 'Cái',
      });
      return created;
    });

    if (targetStore) {
      const supplierAccounts = await this.prisma.supplierAccount.findMany({
        where: { supplierId: targetStore.supplierId, status: 'ACTIVE' },
        select: { userId: true },
      });
      for (const acc of supplierAccounts) {
        await this.notifications
          .emit('sourcing.request_invited', acc.userId, {
            requestNo: request.requestNo,
            title: request.title,
          })
          .catch(() => undefined);
      }
    }

    // Notify active VN intake / sales users (exclude CN-only sourcing staff).
    const salesUsers = await this.prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        userRoles: {
          some: { role: 'sales' },
          none: { role: { in: ['cn_sourcing', 'cn_sourcing_lead'] } },
        },
        OR: [
          { sourcingStaffProfile: null },
          {
            sourcingStaffProfile: {
              sourcingRole: { in: ['VN_INTAKE', 'VN_INTAKE_LEAD'] },
            },
          },
        ],
      },
      select: { id: true },
    });
    for (const sales of salesUsers) {
      await this.notifications.emit('sourcing.request_created', sales.id, {
        requestNo: request.requestNo,
        title: request.title,
        quantity: request.quantity,
      });
    }
    this.logger.log({ requestId: request.id, buyerId: buyer.sub }, 'sourcing request created');
    return this.mapBuyer(request);
  }

  async listMine(
    buyer: AccessPayload,
    query: SourcingRequestQueryInput,
  ): Promise<{ items: unknown[]; page: number; limit: number; total: number }> {
    await this.expireDue();
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(50, Math.max(1, query.limit ?? 20));
    const where = { buyerId: buyer.sub, deletedAt: null, status: query.status };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.sourcingRequest.count({ where }),
      this.prisma.sourcingRequest.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          attachments: { include: { fileObject: { select: { s3Key: true } } } },
          category: { select: { id: true, name: true } },
          sourceStore: { select: { slug: true, name: true, verifiedBadge: true } },
          dealRoom: { select: { id: true } },
          _count: { select: { quotes: true } },
        },
      }),
    ]);
    return {
      items: rows.map((row) => this.mapBuyer(row, row._count.quotes)),
      page,
      limit,
      total,
    };
  }

  // Ownership guard: a buyer only ever sees its own requests (404 otherwise).
  async getMine(buyer: AccessPayload, id: string) {
    await this.expireDue();
    const request = await this.prisma.sourcingRequest.findFirst({
      where: { id, buyerId: buyer.sub, deletedAt: null },
      include: {
        attachments: { include: { fileObject: { select: { s3Key: true } } } },
        category: { select: { id: true, name: true } },
        sourceStore: { select: { slug: true, name: true, verifiedBadge: true } },
        dealRoom: { select: { id: true } },
        _count: { select: { quotes: true } },
        selection: { select: { id: true } },
        intakeSheet: { select: { status: true } },
      },
    });
    if (!request) throw new NotFoundException('Yêu cầu không tồn tại.');
    return {
      ...this.mapBuyer(request, request._count.quotes),
      progressStep: buyerProgressStep(
        request.intakeSheet?.status,
        Boolean(request.dealRoom || request.selection),
        request._count.quotes,
      ),
      hasSelection: request.selection !== null,
    };
  }

  async cancel(buyer: AccessPayload, id: string) {
    await this.expireDue();
    const request = await this.prisma.sourcingRequest.findFirst({
      where: { id, buyerId: buyer.sub, deletedAt: null },
      include: { selection: { select: { id: true } } },
    });
    if (!request) throw new NotFoundException('Yêu cầu không tồn tại.');
    if (request.status === 'CANCELLED') {
      throw new ConflictException('Yêu cầu đã được hủy trước đó.');
    }
    if (request.selection || request.status === 'SELECTED' || request.status === 'CONVERTED') {
      throw new ConflictException('Không thể hủy sau khi đã chọn báo giá.');
    }
    if (request.status === 'EXPIRED') {
      throw new ConflictException('Yêu cầu đã hết hạn.');
    }
    await this.prisma.sourcingRequest.update({
      where: { id },
      data: { status: 'CANCELLED' },
    });
    return { id, status: 'CANCELLED' };
  }

  // ----------------------------------------------------- sales/admin (P4.8)

  async listAdmin(query: AdminSourcingRequestQueryInput, actor?: AccessPayload) {
    await this.dataSeparation.assertVnIntakeOrAdmin(actor);
    await this.expireDue();
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(50, Math.max(1, query.limit ?? 20));
    const isSales = actor?.role === 'sales';

    if (isSales && query.assignee && query.assignee !== actor.sub) {
      return { items: [], page, limit, total: 0 };
    }

    const where: Record<string, unknown> = {
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.overdueOnly === 'true'
        ? {
            slaDueAt: { lt: new Date() },
            status: { in: ['OPEN', 'QUOTED'] },
          }
        : {}),
    };

    if (isSales) {
      if (query.assignedOnly === 'true' || query.assignee === actor.sub) {
        where.assignedToId = actor.sub;
      } else {
        // Sales sees own assigned RFQs + unassigned intake RFQs, never other sales' RFQs (F47 DoD).
        where.OR = [{ assignedToId: actor.sub }, { assignedToId: null }];
      }
    } else if (query.assignee) {
      where.assignedToId = query.assignee;
    } else if (query.assignedOnly === 'true' && actor) {
      where.assignedToId = actor.sub;
    }

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.sourcingRequest.count({ where }),
      this.prisma.sourcingRequest.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: this.adminInclude(),
      }),
    ]);
    return { items: rows.map((row) => this.mapAdmin(row)), page, limit, total };
  }

  async listAssignableStaff(actor?: AccessPayload) {
    await this.dataSeparation.assertVnIntakeOrAdmin(actor);
    const users = await this.prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        userRoles: { some: { role: { in: ['sales', 'inspector', 'admin'] } } },
      },
      orderBy: { email: 'asc' },
      select: {
        id: true,
        email: true,
        profile: { select: { displayName: true } },
        userRoles: { select: { role: true } },
      },
    });
    return {
      items: users.map((u) => ({
        id: u.id,
        email: u.email,
        displayName: u.profile?.displayName ?? null,
        roles: u.userRoles.map((r) => r.role),
      })),
    };
  }

  async getAdmin(id: string, actor?: AccessPayload) {
    await this.dataSeparation.assertVnIntakeOrAdmin(actor);
    await this.expireDue();
    const request = await this.prisma.sourcingRequest.findFirst({
      where: { id, deletedAt: null },
      include: this.adminInclude(),
    });
    if (!request) throw new NotFoundException('Yêu cầu không tồn tại.');
    if (actor?.role === 'sales' && request.assignedToId && request.assignedToId !== actor.sub) {
      throw new NotFoundException('Yêu cầu không tồn tại.');
    }
    return this.mapAdmin(request);
  }

  async assign(actor: AccessPayload, id: string, input: AssignSourcingRequestInput) {
    await this.dataSeparation.assertVnIntakeOrAdmin(actor);
    const request = await this.prisma.sourcingRequest.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, requestNo: true, title: true },
    });
    if (!request) throw new NotFoundException('Yêu cầu không tồn tại.');

    const assignee = await this.prisma.user.findFirst({
      where: {
        id: input.assigneeId,
        status: 'ACTIVE',
        userRoles: { some: { role: { in: ['sales', 'admin'] } } },
      },
      select: { id: true },
    });
    if (!assignee) {
      throw new BadRequestException('Người nhận phải là sales hoặc admin đang hoạt động.');
    }

    await this.prisma.sourcingRequest.update({
      where: { id },
      data: {
        assignedToId: input.assigneeId,
        slaDueAt: input.slaDueAt,
        // Re-arm the overdue reminder for the new SLA.
        slaRemindedAt: null,
      },
    });
    await this.notifications.emit('sourcing.request_assigned', input.assigneeId, {
      requestNo: request.requestNo,
      title: request.title,
      slaDueAt: input.slaDueAt?.toISOString(),
    });
    this.logger.log(
      { requestId: id, assigneeId: input.assigneeId, actor: actor.sub },
      'rfq assigned',
    );
    return this.getAdmin(id);
  }

  async addNote(actor: AccessPayload, id: string, input: AddSourcingNoteInput) {
    await this.dataSeparation.assertVnIntakeOrAdmin(actor);
    const request = await this.prisma.sourcingRequest.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, assignedToId: true },
    });
    if (!request) throw new NotFoundException('Yêu cầu không tồn tại.');
    if (actor.role === 'sales' && request.assignedToId && request.assignedToId !== actor.sub) {
      throw new NotFoundException('Yêu cầu không tồn tại.');
    }
    const note = await this.prisma.sourcingRequestNote.create({
      data: { requestId: id, authorId: actor.sub, body: input.body },
    });
    return { id: note.id, body: note.body, authorId: note.authorId, createdAt: note.createdAt };
  }

  // P4.9: sales invites specific suppliers to quote (idempotent per supplier).
  async inviteSuppliers(actor: AccessPayload, id: string, input: InviteSuppliersInput) {
    await this.dataSeparation.assertVnIntakeOrAdmin(actor);
    const request = await this.prisma.sourcingRequest.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, requestNo: true, title: true, status: true, assignedToId: true },
    });
    if (!request) throw new NotFoundException('Yêu cầu không tồn tại.');
    if (actor.role === 'sales' && request.assignedToId && request.assignedToId !== actor.sub) {
      throw new NotFoundException('Yêu cầu không tồn tại.');
    }
    if (!['OPEN', 'QUOTED'].includes(request.status)) {
      throw new ConflictException('Yêu cầu không còn nhận báo giá.');
    }

    const suppliers = await this.prisma.supplier.findMany({
      where: { id: { in: input.supplierIds }, deletedAt: null, status: 'ACTIVE' },
      select: { id: true, accounts: { select: { userId: true } } },
    });
    if (suppliers.length !== input.supplierIds.length) {
      throw new BadRequestException('Một số nhà cung cấp không tồn tại hoặc đã ngừng hoạt động.');
    }

    await this.prisma.sourcingRequestInvitation.createMany({
      data: suppliers.map((supplier) => ({
        requestId: id,
        supplierId: supplier.id,
        invitedById: actor.sub,
      })),
      skipDuplicates: true,
    });
    for (const supplier of suppliers) {
      for (const account of supplier.accounts) {
        await this.notifications.emit('sourcing.request_invited', account.userId, {
          requestNo: request.requestNo,
          title: request.title,
        });
      }
    }
    this.logger.log(
      { requestId: id, count: suppliers.length, actor: actor.sub },
      'rfq invites sent',
    );
    return { requestId: id, invitedSupplierIds: suppliers.map((supplier) => supplier.id) };
  }

  // ----------------------------------------------------------- SLA sweep

  // Cron sweep (queue 'cron'): remind assignees of overdue requests once per
  // SLA assignment (slaRemindedAt guards against duplicate pings).
  async remindOverdueSla(now = new Date()): Promise<{ reminded: number }> {
    const due = await this.prisma.sourcingRequest.findMany({
      where: {
        deletedAt: null,
        status: { in: ['OPEN', 'QUOTED'] },
        slaDueAt: { lt: now },
        slaRemindedAt: null,
        assignedToId: { not: null },
      },
      take: 100,
      select: { id: true, requestNo: true, title: true, assignedToId: true },
    });
    for (const request of due) {
      await this.notifications.emit('sourcing.sla_overdue', request.assignedToId as string, {
        requestNo: request.requestNo,
        title: request.title,
      });
      await this.prisma.sourcingRequest.update({
        where: { id: request.id },
        data: { slaRemindedAt: now },
      });
    }
    return { reminded: due.length };
  }

  // ---------------------------------------------------------------- helpers

  // Lazy expiry: open/quoted requests past expiresAt become EXPIRED, so they
  // accept no new quotes and cannot be selected (quote module calls this too).
  async expireDue(now = new Date()): Promise<number> {
    const result = await this.prisma.sourcingRequest.updateMany({
      where: {
        status: { in: ['OPEN', 'QUOTED'] },
        expiresAt: { lt: now },
        deletedAt: null,
      },
      data: { status: 'EXPIRED' },
    });
    return result.count;
  }

  // Used by the quote endpoints (P4.10+): rejects closed/expired requests.
  async assertAcceptingQuotes(id: string): Promise<void> {
    await this.expireDue();
    const request = await this.prisma.sourcingRequest.findFirst({
      where: { id, deletedAt: null },
      select: { status: true },
    });
    if (!request) throw new NotFoundException('Yêu cầu không tồn tại.');
    if (request.status !== 'OPEN' && request.status !== 'QUOTED') {
      throw new ConflictException('Yêu cầu không còn nhận báo giá.');
    }
  }

  private async assertCategory(categoryId: string): Promise<void> {
    const category = await this.prisma.category.findFirst({
      where: { id: categoryId, deletedAt: null },
      select: { id: true },
    });
    if (!category) throw new BadRequestException('Danh mục không tồn tại.');
  }

  private async assertReferenceProduct(productId: string): Promise<void> {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, deletedAt: null },
      select: { id: true },
    });
    if (!product) throw new BadRequestException('Sản phẩm tham khảo không tồn tại.');
  }

  private async validateFiles(
    fileObjectIds: string[],
    allowedMimes?: readonly string[],
    label = 'tệp',
  ): Promise<void> {
    if (fileObjectIds.length === 0) return;
    const files = await this.prisma.fileObject.findMany({
      where: { id: { in: fileObjectIds } },
      select: { id: true, status: true, scanStatus: true, declaredMime: true, detectedMime: true },
    });
    if (files.length !== fileObjectIds.length) {
      throw new BadRequestException(`Một số ${label} không tồn tại.`);
    }
    for (const file of files) {
      if (file.status !== 'READY') {
        throw new BadRequestException(`${label} chưa hoàn tất upload (chưa READY).`);
      }
      if (file.scanStatus === 'INFECTED' || file.scanStatus === 'ERROR') {
        throw new BadRequestException(`${label} không qua được quét virus.`);
      }
      if (allowedMimes) {
        const mime = file.detectedMime ?? file.declaredMime;
        if (!allowedMimes.includes(mime)) {
          throw new BadRequestException(`${label} có định dạng không được hỗ trợ.`);
        }
      }
    }
  }

  private adminInclude() {
    return {
      buyer: { select: { id: true, email: true } },
      assignedTo: { select: { id: true, email: true } },
      category: { select: { id: true, name: true } },
      sourceStore: { select: { slug: true, name: true, verifiedBadge: true } },
      dealRoom: { select: { id: true } },
      referenceProduct: { select: { id: true, sku: true, name: true } },
      attachments: { include: { fileObject: { select: { s3Key: true } } } },
      internalNotes: { orderBy: { createdAt: 'desc' as const } },
      quotes: {
        orderBy: { createdAt: 'desc' as const },
        include: { supplier: { select: { id: true, name: true } } },
      },
      invitations: {
        orderBy: { createdAt: 'desc' as const },
        include: { supplier: { select: { id: true, name: true } } },
      },
      _count: { select: { quotes: true } },
    };
  }

  // Buyer whitelist: no internal notes, assignee, SLA or reminder fields.
  private mapBuyer(
    request: {
      id: string;
      requestNo: string;
      productName?: string | null;
      title: string;
      content: string | null;
      quantity: number | null;
      quantityUndetermined?: boolean;
      quantityUnit?: string;
      specFilesProvided?: boolean;
      structuredSpecs?: unknown;
      additionalRequirements?: string | null;
      mediaFileIds?: unknown;
      referenceLinks?: unknown;
      market: string | null;
      category?: { id: string; name: string } | null;
      categoryUnknownByCustomer?: boolean;
      categoryBreadcrumbSnapshot?: string | null;
      sourceStore?: { slug: string; name: string; verifiedBadge: boolean } | null;
      isTargeted?: boolean;
      workflow?: string;
      dealRoom?: { id: string } | null;
      targetPrice: unknown;
      targetUnitPrice?: unknown;
      currency: string;
      targetCurrency?: string;
      contactFullName?: string | null;
      customerEntityType?: string;
      companyName?: string | null;
      preferredReplyChannels?: unknown;
      contactName?: string | null;
      contactPhone?: string | null;
      contactZalo?: string | null;
      contactEmail?: string | null;
      customerOriginalPayload?: unknown;
      expiresAt: Date | null;
      status: string;
      createdAt: Date;
      updatedAt: Date;
      attachments: Array<{
        id: string;
        fileObjectId: string | null;
        kind?: string;
        sortIndex: number;
        fileObject: { s3Key: string } | null;
      }>;
    },
    quoteCount = 0,
  ) {
    return {
      id: request.id,
      requestNo: request.requestNo,
      productName: request.productName ?? null,
      title: request.title,
      content: request.content,
      quantity: request.quantity,
      quantityUndetermined: Boolean(request.quantityUndetermined),
      quantityUnit: request.quantityUnit ?? 'Cái',
      specFilesProvided: Boolean(request.specFilesProvided),
      structuredSpecs: request.structuredSpecs ?? [],
      additionalRequirements: request.additionalRequirements ?? null,
      mediaFileIds: request.mediaFileIds ?? [],
      referenceLinks: request.referenceLinks ?? [],
      market: request.market,
      category: request.category ?? null,
      categoryUnknownByCustomer: Boolean(request.categoryUnknownByCustomer),
      categoryBreadcrumbSnapshot: request.categoryBreadcrumbSnapshot ?? null,
      sourceStore: request.sourceStore ?? null,
      isTargeted: Boolean(request.isTargeted),
      workflow: request.workflow ?? 'STANDARD',
      // P4.11: lets the buyer UI continue in the Deal Room; no supplier leak.
      dealRoomId: request.dealRoom?.id ?? null,
      targetPrice: request.targetPrice,
      targetUnitPrice: request.targetUnitPrice ?? null,
      currency: request.currency,
      targetCurrency: request.targetCurrency ?? 'VND',
      contactFullName: request.contactFullName ?? null,
      customerEntityType: request.customerEntityType ?? 'INDIVIDUAL',
      companyName: request.companyName ?? null,
      preferredReplyChannels: request.preferredReplyChannels ?? [],
      contactName: request.contactName ?? null,
      contactPhone: request.contactPhone ?? null,
      contactZalo: request.contactZalo ?? null,
      contactEmail: request.contactEmail ?? null,
      customerOriginalPayload: request.customerOriginalPayload ?? null,
      expiresAt: request.expiresAt,
      status: request.status,
      quoteCount,
      attachments: request.attachments.map((attachment) => ({
        id: attachment.id,
        fileObjectId: attachment.fileObjectId,
        kind: attachment.kind ?? 'OTHER',
        s3Key: attachment.fileObject?.s3Key ?? null,
        sortIndex: attachment.sortIndex,
      })),
      createdAt: request.createdAt,
      updatedAt: request.updatedAt,
    };
  }

  private mapAdmin(request: {
    id: string;
    requestNo: string;
    title: string;
    content: string | null;
    quantity: number | null;
    market: string | null;
    targetPrice: unknown;
    currency: string;
    expiresAt: Date | null;
    status: string;
    slaDueAt: Date | null;
    slaRemindedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    buyer: { id: string; email: string };
    assignedTo: { id: string; email: string } | null;
    category?: { id: string; name: string } | null;
    workflow?: string;
    contactName?: string | null;
    contactPhone?: string | null;
    referenceProduct?: { id: string; sku: string; name: string } | null;
    attachments: Array<{
      id: string;
      fileObjectId: string | null;
      kind?: string;
      sortIndex: number;
      fileObject: { s3Key: string } | null;
    }>;
    internalNotes: Array<{ id: string; body: string; authorId: string; createdAt: Date }>;
    dealRoom?: { id: string } | null;
    quotes?: Array<{
      id: string;
      unitPrice: unknown;
      currency: string;
      moq: number;
      leadTimeDays: number;
      validUntil: Date | null;
      deliveryTerms: string | null;
      note: string | null;
      status: string;
      createdAt: Date;
      supplier: { id: string; name: string };
    }>;
    invitations?: Array<{
      id: string;
      createdAt: Date;
      supplier: { id: string; name: string };
    }>;
    _count?: { quotes: number };
  }) {
    return {
      ...this.mapBuyer(request, request._count?.quotes ?? 0),
      buyer: request.buyer,
      assignedTo: request.assignedTo,
      contactName: request.contactName ?? null,
      contactPhone: request.contactPhone ?? null,
      referenceProduct: request.referenceProduct ?? null,
      slaDueAt: request.slaDueAt,
      slaRemindedAt: request.slaRemindedAt,
      internalNotes: request.internalNotes,
      quotes: (request.quotes ?? []).map((q) => ({
        id: q.id,
        supplier: q.supplier,
        unitPrice: q.unitPrice,
        currency: q.currency,
        moq: q.moq,
        leadTimeDays: q.leadTimeDays,
        validUntil: q.validUntil,
        deliveryTerms: q.deliveryTerms,
        note: q.note,
        status: q.status,
        createdAt: q.createdAt,
      })),
      invitations: (request.invitations ?? []).map((inv) => ({
        id: inv.id,
        supplier: inv.supplier,
        createdAt: inv.createdAt,
      })),
    };
  }
}

function buyerProgressStep(intake: string | undefined, selected: boolean, quoteCount: number) {
  if (selected || intake === 'DEAL_ROOM_OPENED') return 5;
  if (quoteCount > 0 || intake === 'PROPOSALS_PUBLISHED') return 4;
  if (['SENT_TO_CN', 'CN_ACCEPTED', 'CN_QUOTED'].includes(intake ?? '')) return 3;
  if (intake && intake !== 'NEW') return 2;
  return 1;
}
