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
import { FilesService } from '../files/files.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SystemSettingsService } from '../settings/system-settings.service';
import type {
  CreateQcChecklistInput,
  CreateQcReportInput,
  ListQcChecklistsQueryInput,
  ListQcReportsQueryInput,
  QcDecisionInput,
} from './inspection.dto';

const REPORT_NOT_FOUND = 'Không tìm thấy báo cáo QC.';
const STAFF_ROLES: string[] = [Role.Admin, Role.Sales];

interface TemplateItem {
  key: string;
  label: string;
  required: boolean;
}

type ReportWithRelations = Prisma.QcReportGetPayload<{
  include: {
    checkedBy: { select: { id: true; email: true } };
    decidedBy: { select: { id: true; email: true } };
    template: { select: { id: true; name: true } };
    campaign: { select: { id: true; name: true; stage: true; supplierId: true } };
    lot: {
      select: {
        id: true;
        lotNo: true;
        campaignId: true;
        product: { select: { id: true; sku: true; name: true } };
      };
    };
    media: true;
  };
}>;

// P4.47 — lot QC checklists and reports. A failed report blocks campaign
// QC -> SHIPPING until a newer passing report exists (see CampaignStageService)
// and blocks order QC -> FINAL_PAYMENT (see OrdersService).
@Injectable()
export class QcService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SystemSettingsService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
  ) {}

  // ------------------------------------------------------------- checklists

  async listChecklists(query: ListQcChecklistsQueryInput) {
    const where: Prisma.QcChecklistTemplateWhereInput = {};
    if (!query.includeInactive) where.isActive = true;
    if (query.categoryId) where.categoryId = query.categoryId;
    const rows = await this.prisma.qcChecklistTemplate.findMany({
      where,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      categoryId: row.categoryId,
      description: row.description,
      items: row.items,
      isActive: row.isActive,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }));
  }

  async createChecklist(actor: AccessPayload, input: CreateQcChecklistInput) {
    if (input.categoryId) {
      const category = await this.prisma.category.findFirst({
        where: { id: input.categoryId, deletedAt: null },
        select: { id: true },
      });
      if (!category) throw new NotFoundException('Ngành hàng không tồn tại.');
    }
    const template = await this.prisma.qcChecklistTemplate.create({
      data: {
        name: input.name,
        categoryId: input.categoryId ?? null,
        description: input.description ?? null,
        items: input.items as unknown as Prisma.InputJsonValue,
      },
      select: { id: true },
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'qc.checklist_created',
      entityType: 'QcChecklistTemplate',
      entityId: template.id,
      after: { name: input.name, categoryId: input.categoryId ?? null, items: input.items.length },
    });
    const [view] = (await this.listChecklists({})).filter((row) => row.id === template.id);
    return view;
  }

  // ---------------------------------------------------------------- reports

  async createReport(actor: AccessPayload, input: CreateQcReportInput) {
    const target = await this.resolveTarget(input);
    const template = input.templateId ? await this.loadTemplate(input.templateId) : null;
    const templateItems = template ? this.parseTemplateItems(template.items) : [];
    if (
      template &&
      template.categoryId &&
      target.categoryId &&
      template.categoryId !== target.categoryId
    ) {
      throw new BadRequestException({
        code: 'QC_TEMPLATE_CATEGORY_MISMATCH',
        message: 'Mẫu checklist không thuộc ngành hàng của sản phẩm.',
      });
    }

    const answers = input.items ?? [];
    const passed = this.computePassed({
      providedPassed: input.passed,
      answers,
      templateItems: template ? templateItems : null,
    });

    if (input.media?.length) {
      await this.assertMedia(actor, input.media);
    }

    const report = await this.prisma.qcReport.create({
      data: {
        orderId: input.orderId ?? null,
        lotId: input.lotId ?? null,
        campaignId: target.campaignId,
        templateId: template?.id ?? null,
        passed,
        checkedById: actor.sub,
        items: answers.length ? (answers as unknown as Prisma.InputJsonValue) : undefined,
        defects: input.defects?.length
          ? (input.defects as unknown as Prisma.InputJsonValue)
          : undefined,
        note: input.note?.slice(0, 1000) ?? null,
        media: input.media?.length
          ? {
              create: input.media.map((media) => ({
                fileObjectId: media.fileObjectId,
                kind: media.kind,
                caption: media.caption?.slice(0, 300) ?? null,
              })),
            }
          : undefined,
      },
      select: { id: true },
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'qc.report_submitted',
      entityType: 'QcReport',
      entityId: report.id,
      after: {
        orderId: input.orderId ?? null,
        lotId: input.lotId ?? null,
        campaignId: target.campaignId,
        passed,
        items: answers.length,
        defects: input.defects?.length ?? 0,
      },
    });

    if (!passed) {
      const defectSummary = (input.defects ?? [])
        .slice(0, 3)
        .map((defect) => defect.description)
        .join('; ');
      await this.notifyAdmins('qc.failed', {
        campaignName: target.campaignName,
        lotNo: target.lotNo,
        defectSummary: defectSummary || input.note || 'xem chi tiết báo cáo',
      });
    }
    return this.detail(actor, report.id);
  }

  async listReports(actor: AccessPayload, query: ListQcReportsQueryInput) {
    const where: Prisma.QcReportWhereInput = {};
    if (!this.isStaff(actor)) where.checkedById = actor.sub;
    if (query.orderId) where.orderId = query.orderId;
    if (query.lotId) where.lotId = query.lotId;
    if (query.campaignId) where.campaignId = query.campaignId;
    if (query.passed !== undefined) where.passed = query.passed;
    if (query.decision) where.decision = query.decision;
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.qcReport.count({ where }),
      this.prisma.qcReport.findMany({
        where,
        include: this.includeRelations(),
        orderBy: [{ checkedAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);
    return {
      items: this.formatReports(rows),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async detail(actor: AccessPayload, reportId: string) {
    const report = await this.loadReport(actor, reportId);
    const [view] = this.formatReports([report]);
    return view;
  }

  async decide(actor: AccessPayload, reportId: string, input: QcDecisionInput) {
    const report = await this.loadReport(actor, reportId);
    if (report.passed) {
      throw this.conflict(
        'QC_PASSED_NO_DECISION',
        'Báo cáo đã đạt QC, không cần quyết định xử lý lỗi.',
      );
    }
    if (report.decision) {
      throw this.conflict('QC_ALREADY_DECIDED', 'Báo cáo QC đã có quyết định xử lý.');
    }
    if (
      input.decision === 'REMEDY' &&
      input.remedyDueAt &&
      input.remedyDueAt.getTime() <= Date.now()
    ) {
      throw new BadRequestException({
        code: 'QC_REMEDY_DUE_INVALID',
        message: 'Hạn khắc phục phải ở tương lai.',
      });
    }

    await this.prisma.qcReport.update({
      where: { id: report.id },
      data: {
        decision: input.decision,
        decisionNote: input.note,
        decidedById: actor.sub,
        decidedAt: new Date(),
        remedyDueAt: input.decision === 'REMEDY' ? (input.remedyDueAt ?? null) : null,
        discountAmount:
          input.decision === 'DISCOUNT' ? new Prisma.Decimal(input.discountAmount ?? 0) : null,
        compensationAmount:
          input.decision === 'COMPENSATION'
            ? new Prisma.Decimal(input.compensationAmount ?? 0)
            : null,
        currency: (input.currency ?? 'VND').toUpperCase(),
      },
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'qc.decision_recorded',
      entityType: 'QcReport',
      entityId: report.id,
      after: {
        decision: input.decision,
        note: input.note,
        remedyDueAt: input.remedyDueAt ?? null,
        discountAmount: input.discountAmount ?? null,
        compensationAmount: input.compensationAmount ?? null,
      },
    });

    const data = {
      decision: input.decision,
      note: input.note,
      campaignName: report.campaign?.name,
      lotNo: report.lot?.lotNo,
    };
    await this.notifyAdmins('qc.decision', data);
    if (report.campaign?.supplierId) {
      const accounts = await this.prisma.supplierAccount.findMany({
        where: { supplierId: report.campaign.supplierId },
        select: { userId: true },
      });
      for (const account of accounts) {
        await this.notifications.emit('qc.decision', account.userId, data);
      }
    }
    return this.detail(actor, report.id);
  }

  async downloadMedia(actor: AccessPayload, reportId: string, mediaId: string) {
    await this.loadReport(actor, reportId);
    const media = await this.prisma.qcReportMedia.findFirst({
      where: { id: mediaId, reportId },
      select: { fileObjectId: true },
    });
    if (!media?.fileObjectId) {
      throw new NotFoundException('Tệp QC không tồn tại.');
    }
    return this.files.presignAuthorized(actor, media.fileObjectId);
  }

  // ---------------------------------------------------------------- helpers

  private includeRelations() {
    return {
      checkedBy: { select: { id: true, email: true } },
      decidedBy: { select: { id: true, email: true } },
      template: { select: { id: true, name: true } },
      campaign: { select: { id: true, name: true, stage: true, supplierId: true } },
      lot: {
        select: {
          id: true,
          lotNo: true,
          campaignId: true,
          product: { select: { id: true, sku: true, name: true } },
        },
      },
      media: { orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }] },
    };
  }

  private async loadReport(actor: AccessPayload, reportId: string) {
    const report = await this.prisma.qcReport.findUnique({
      where: { id: reportId },
      include: this.includeRelations(),
    });
    if (!report) throw new NotFoundException(REPORT_NOT_FOUND);
    if (this.isStaff(actor) || report.checkedById === actor.sub) return report;
    throw new NotFoundException(REPORT_NOT_FOUND);
  }

  private async loadTemplate(templateId: string) {
    const template = await this.prisma.qcChecklistTemplate.findFirst({
      where: { id: templateId, isActive: true },
    });
    if (!template)
      throw new NotFoundException('Mẫu checklist QC không tồn tại hoặc đã ngưng dùng.');
    return template;
  }

  private async resolveTarget(input: CreateQcReportInput) {
    let campaignId = input.campaignId ?? null;
    let categoryId: string | null = null;
    let lotNo: string | null = null;

    if (input.orderId) {
      const order = await this.prisma.order.findFirst({
        where: { id: input.orderId },
        select: { id: true },
      });
      if (!order) throw new NotFoundException('Đơn hàng không tồn tại.');
    }
    if (input.lotId) {
      const lot = await this.prisma.inventoryLot.findUnique({
        where: { id: input.lotId },
        select: {
          id: true,
          lotNo: true,
          campaignId: true,
          product: { select: { categoryId: true } },
        },
      });
      if (!lot) throw new NotFoundException('Lô hàng không tồn tại.');
      lotNo = lot.lotNo;
      categoryId = lot.product.categoryId;
      if (campaignId && lot.campaignId && campaignId !== lot.campaignId) {
        throw new BadRequestException({
          code: 'QC_TARGET_MISMATCH',
          message: 'Lô hàng không thuộc chương trình đã chọn.',
        });
      }
      campaignId = campaignId ?? lot.campaignId;
    }

    let campaignName: string | undefined;
    if (campaignId) {
      const campaign = await this.prisma.campaign.findUnique({
        where: { id: campaignId },
        select: { id: true, name: true },
      });
      if (!campaign) throw new NotFoundException('Chương trình/lô không tồn tại.');
      campaignName = campaign.name;
    }
    return { campaignId, campaignName, lotNo, categoryId };
  }

  private computePassed(input: {
    providedPassed: boolean;
    answers: CreateQcReportInput['items'];
    templateItems: TemplateItem[] | null;
  }): boolean {
    const answers = input.answers ?? [];
    let computed: boolean | null = null;
    if (input.templateItems) {
      if (input.templateItems.length === 0) {
        throw new ConflictException({
          code: 'QC_TEMPLATE_EMPTY',
          message: 'Mẫu checklist QC chưa có mục nào.',
        });
      }
      const byKey = new Map(answers.map((answer) => [answer.key, answer]));
      for (const item of input.templateItems) {
        if (!byKey.has(item.key)) {
          throw new BadRequestException({
            code: 'QC_CHECKLIST_INCOMPLETE',
            message: `Thiếu kết quả cho mục "${item.label}".`,
          });
        }
      }
      const expected = new Set(input.templateItems.map((item) => item.key));
      for (const answer of answers) {
        if (!expected.has(answer.key)) {
          throw new BadRequestException({
            code: 'QC_CHECKLIST_UNKNOWN_ITEM',
            message: `Mục "${answer.key}" không có trong mẫu checklist.`,
          });
        }
      }
      computed = input.templateItems
        .filter((item) => item.required)
        .every((item) => byKey.get(item.key)?.passed === true);
    } else if (answers.length > 0) {
      const required = answers.filter((answer) => answer.required !== false);
      computed = required.every((answer) => answer.passed);
    }

    if (computed === null) return input.providedPassed;
    if (computed !== input.providedPassed) {
      throw new BadRequestException({
        code: 'QC_RESULT_MISMATCH',
        message: 'Kết quả đạt/không đạt không khớp với các mục checklist đã nhập.',
      });
    }
    return computed;
  }

  private parseTemplateItems(value: Prisma.JsonValue): TemplateItem[] {
    if (!Array.isArray(value)) return [];
    return value
      .filter(
        (item): item is Prisma.JsonObject =>
          typeof item === 'object' && item !== null && !Array.isArray(item),
      )
      .map((item) => ({
        key: String(item.key ?? ''),
        label: String(item.label ?? item.key ?? ''),
        required: item.required !== false,
      }))
      .filter((item) => item.key.length > 0);
  }

  private async assertMedia(
    actor: AccessPayload,
    media: NonNullable<CreateQcReportInput['media']>,
  ) {
    const maxMb = await this.settings.get<number>('qc.maxMediaMb');
    for (const item of media) {
      const file = await this.prisma.fileObject.findUnique({
        where: { id: item.fileObjectId },
        select: {
          id: true,
          ownerId: true,
          status: true,
          scanStatus: true,
          detectedMime: true,
          declaredMime: true,
          sizeBytes: true,
        },
      });
      if (!file) throw new NotFoundException('Tệp QC không tồn tại.');
      if (file.ownerId !== actor.sub && actor.role !== Role.Admin) {
        throw new ForbiddenException('Bạn chỉ được dùng tệp do mình tải lên.');
      }
      if (file.status !== 'READY') {
        throw this.conflict('FILE_NOT_READY', 'Tệp QC chưa sẵn sàng.');
      }
      if (file.scanStatus === 'INFECTED') {
        throw this.conflict('FILE_UNSAFE', 'Tệp QC không vượt qua kiểm tra an toàn.');
      }
      const mime = file.detectedMime ?? file.declaredMime ?? '';
      if (!mime.startsWith('image/') && !mime.startsWith('video/')) {
        throw new BadRequestException({
          code: 'QC_MEDIA_INVALID_TYPE',
          message: 'Báo cáo QC chỉ nhận ảnh hoặc video.',
        });
      }
      if (file.sizeBytes > maxMb * 1024 * 1024) {
        throw new BadRequestException({
          code: 'QC_MEDIA_TOO_LARGE',
          message: `Tệp QC phải nhỏ hơn ${maxMb}MB.`,
        });
      }
    }
  }

  private formatReports(reports: ReportWithRelations[]) {
    return reports.map((report) => ({
      id: report.id,
      orderId: report.orderId,
      lotId: report.lotId,
      campaignId: report.campaignId,
      campaign: report.campaign,
      lot: report.lot,
      template: report.template,
      passed: report.passed,
      checkedBy: report.checkedBy,
      checkedAt: report.checkedAt,
      items: report.items,
      defects: report.defects,
      note: report.note,
      decision: report.decision
        ? {
            kind: report.decision,
            note: report.decisionNote,
            decidedBy: report.decidedBy,
            decidedAt: report.decidedAt,
            remedyDueAt: report.remedyDueAt,
            discountAmount: report.discountAmount,
            compensationAmount: report.compensationAmount,
            currency: report.currency,
          }
        : null,
      media: report.media.map((media) => ({
        id: media.id,
        fileObjectId: media.fileObjectId,
        kind: media.kind,
        caption: media.caption,
        downloadUrl: `/inspector/qc-reports/${report.id}/media/${media.id}/download`,
      })),
      createdAt: report.createdAt,
      updatedAt: report.updatedAt,
    }));
  }

  private isStaff(actor: AccessPayload): boolean {
    return STAFF_ROLES.includes(actor.role);
  }

  private async notifyAdmins(event: string, data: Record<string, unknown>): Promise<void> {
    let rows = await this.prisma.userRole.findMany({
      where: { role: { in: ['admin_ops', 'admin_super'] } },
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

  private conflict(code: string, message: string): ConflictException {
    return new ConflictException({ code, message });
  }
}
