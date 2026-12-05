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
  AttachInspectionPhotoInput,
  CreateVisitInput,
  ListInspectionReportsQueryInput,
  ListVisitsQueryInput,
  SubmitInspectionCountsInput,
} from './inspection.dto';

const VISIT_NOT_FOUND = 'Không tìm thấy phiên kiểm tra thực địa.';
const STAFF_ROLES: string[] = [Role.Admin, Role.Sales];

interface Thresholds {
  warningRate: number;
  warningUnits: number;
  investigationRate: number;
  investigationUnits: number;
}

type VisitWithRelations = Prisma.InspectionGetPayload<{
  include: {
    inspectedBy: { select: { id: true; email: true } };
    photos: true;
    counts: {
      include: {
        lot: { include: { product: { select: { id: true; sku: true; name: true } } } };
      };
    };
  };
}>;

// P4.46 — inspector records counted stock per store/lot, uploads photos and
// notes. The service compares counted vs system balance and never rewrites the
// movement ledger: a large discrepancy opens a PENDING InventoryAdjustment
// which the existing retail approval flow applies.
@Injectable()
export class InspectionVisitsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SystemSettingsService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
  ) {}

  async createVisit(actor: AccessPayload, input: CreateVisitInput) {
    const storeId = input.storeId?.trim() || null;
    if (storeId) {
      const store = await this.prisma.store.findFirst({
        where: { id: storeId, deletedAt: null, isActive: true },
        select: { id: true, name: true },
      });
      if (!store) throw new NotFoundException('Điểm bán không tồn tại hoặc đã ngừng hoạt động.');
    }

    const visit = await this.prisma.inspection.create({
      data: {
        storeId,
        inspectedById: actor.sub,
        inspectedAt: input.inspectedAt ?? new Date(),
        note: input.note?.slice(0, 1000) ?? null,
        status: 'PENDING',
      },
      select: { id: true },
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'inspection.visit_created',
      entityType: 'Inspection',
      entityId: visit.id,
      after: { storeId: storeId ?? '', inspectedAt: input.inspectedAt ?? null },
    });
    return this.detail(actor, visit.id);
  }

  async listVisits(actor: AccessPayload, query: ListVisitsQueryInput) {
    const where: Prisma.InspectionWhereInput = {};
    if (!this.isStaff(actor)) where.inspectedById = actor.sub;
    if (query.storeId) where.storeId = query.storeId;
    if (query.status) where.status = query.status;
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.inspection.count({ where }),
      this.prisma.inspection.findMany({
        where,
        include: this.includeRelations(),
        orderBy: [{ inspectedAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);
    return {
      items: await this.formatVisits(rows),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async listReports(_actor: AccessPayload, query: ListInspectionReportsQueryInput) {
    const where: Prisma.InspectionWhereInput = {};
    if (query.storeId) where.storeId = query.storeId;
    if (query.status) where.status = query.status;
    if (query.requiresInvestigation !== undefined) {
      where.requiresInvestigation = query.requiresInvestigation;
    }
    if (query.from || query.to) {
      where.inspectedAt = {
        ...(query.from ? { gte: query.from } : {}),
        ...(query.to ? { lte: query.to } : {}),
      };
    }
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.inspection.count({ where }),
      this.prisma.inspection.findMany({
        where,
        include: this.includeRelations(),
        orderBy: [{ inspectedAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);
    return {
      items: await this.formatVisits(rows),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async detail(actor: AccessPayload, visitId: string) {
    const visit = await this.loadVisit(actor, visitId, false);
    const [view] = await this.formatVisits([visit]);
    const storeLots = await this.listInspectableLots({ storeId: visit.storeId ?? '' });
    return { ...view, storeLots: storeLots.items };
  }

  async listInspectableLots(filter: { storeId?: string; campaignId?: string }) {
    if (filter.storeId !== undefined) {
      const balances = await this.prisma.inventoryBalance.findMany({
        where: {
          storeId: filter.storeId.trim(),
          ...(filter.campaignId ? { lot: { campaignId: filter.campaignId } } : {}),
        },
        include: {
          lot: {
            include: {
              product: { select: { id: true, sku: true, name: true } },
              campaign: { select: { id: true, name: true } },
            },
          },
        },
        orderBy: { updatedAt: 'desc' },
        take: 100,
      });
      return {
        items: balances.map((b) => ({
          lotId: b.lotId,
          lotNo: b.lot.lotNo,
          expiryAt: b.lot.expiryAt,
          storeId: b.storeId,
          product: b.lot.product,
          campaign: b.lot.campaign,
        })),
      };
    }

    const lots = await this.prisma.inventoryLot.findMany({
      where: filter.campaignId ? { campaignId: filter.campaignId } : {},
      include: {
        product: { select: { id: true, sku: true, name: true } },
        campaign: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return {
      items: lots.map((lot) => ({
        lotId: lot.id,
        lotNo: lot.lotNo,
        expiryAt: lot.expiryAt,
        storeId: null,
        product: lot.product,
        campaign: lot.campaign,
      })),
    };
  }

  async submitCounts(actor: AccessPayload, visitId: string, input: SubmitInspectionCountsInput) {
    const visit = await this.loadVisit(actor, visitId, true);
    const location = visit.storeId ?? '';
    const thresholds = await this.thresholds();

    const prepared: Array<{
      lotId: string;
      productId: string;
      countedQuantity: number;
      systemQuantity: number;
      difference: number;
      note: string | null;
      warning: boolean;
      investigation: boolean;
    }> = [];
    for (const item of input.counts) {
      const lot = await this.prisma.inventoryLot.findUnique({
        where: { id: item.lotId },
        select: { id: true, productId: true, lotNo: true },
      });
      if (!lot) throw new NotFoundException(`Lô hàng ${item.lotId} không tồn tại.`);
      const balance = await this.prisma.inventoryBalance.findUnique({
        where: { lotId_storeId: { lotId: lot.id, storeId: location } },
        select: { quantity: true },
      });
      const systemQuantity = balance?.quantity ?? 0;
      const difference = item.countedQuantity - systemQuantity;
      const flags = this.lineFlags(systemQuantity, item.countedQuantity, thresholds);
      prepared.push({
        lotId: lot.id,
        productId: lot.productId,
        countedQuantity: item.countedQuantity,
        systemQuantity,
        difference,
        note: item.note?.slice(0, 500) ?? null,
        warning: flags.warning,
        investigation: flags.investigation,
      });
    }

    const result = await this.prisma.$transaction(async (tx) => {
      let latestAdjustmentId: string | null = null;
      for (const item of prepared) {
        const count = await tx.inspectionCount.upsert({
          where: {
            inspectionId_lotId: { inspectionId: visit.id, lotId: item.lotId },
          },
          create: {
            inspectionId: visit.id,
            lotId: item.lotId,
            productId: item.productId,
            systemQuantity: item.systemQuantity,
            countedQuantity: item.countedQuantity,
            difference: item.difference,
            note: item.note,
          },
          update: {
            systemQuantity: item.systemQuantity,
            countedQuantity: item.countedQuantity,
            difference: item.difference,
            note: item.note,
          },
        });

        if (item.investigation) {
          const adjustmentId = await this.upsertLargeAdjustment(tx, {
            visitId: visit.id,
            actorId: actor.sub,
            storeId: location,
            lotId: item.lotId,
            productId: count.productId,
            countedQuantity: item.countedQuantity,
            difference: item.difference,
            existingAdjustmentId: count.adjustmentId,
          });
          latestAdjustmentId = adjustmentId;
        } else if (count.adjustmentId) {
          await this.cancelAdjustment(tx, count.id, count.adjustmentId);
        }
      }

      const all = await tx.inspectionCount.findMany({
        where: { inspectionId: visit.id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      let totalSystem = 0;
      let totalCounted = 0;
      let totalDifference = 0;
      let totalAbsoluteDifference = 0;
      let warningItems = 0;
      let requiresInvestigation = false;
      for (const row of all) {
        totalSystem += row.systemQuantity;
        totalCounted += row.countedQuantity;
        totalDifference += row.difference;
        totalAbsoluteDifference += Math.abs(row.difference);
        const flags = this.lineFlags(row.systemQuantity, row.countedQuantity, thresholds);
        if (flags.warning) warningItems += 1;
        if (flags.investigation) requiresInvestigation = true;
      }
      const status =
        all.length === 0
          ? 'PENDING'
          : requiresInvestigation
            ? 'INVESTIGATION'
            : totalAbsoluteDifference > 0
              ? 'DISCREPANCY'
              : 'COUNTED';
      const resultValue =
        all.length === 0
          ? null
          : totalAbsoluteDifference === 0
            ? 'PASSED'
            : requiresInvestigation
              ? 'FAILED'
              : 'PARTIAL';
      const lastAdjustmentId =
        all
          .map((row) => row.adjustmentId)
          .filter((id): id is string => Boolean(id))
          .at(-1) ?? null;

      await tx.inspection.update({
        where: { id: visit.id },
        data: {
          status,
          result: resultValue,
          totalSystem,
          totalCounted,
          totalDifference,
          totalAbsoluteDifference,
          warningItems,
          requiresInvestigation,
          adjustmentId: requiresInvestigation ? (lastAdjustmentId ?? latestAdjustmentId) : null,
        },
      });
      return {
        totalSystem,
        totalCounted,
        totalDifference,
        totalAbsoluteDifference,
        warningItems,
        requiresInvestigation,
        adjustmentId: requiresInvestigation ? (lastAdjustmentId ?? latestAdjustmentId) : null,
      };
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'inspection.counts_submitted',
      entityType: 'Inspection',
      entityId: visit.id,
      after: {
        counts: prepared.map((item) => ({
          lotId: item.lotId,
          systemQuantity: item.systemQuantity,
          countedQuantity: item.countedQuantity,
          difference: item.difference,
        })),
        totals: result,
      },
    });

    if (result.warningItems > 0) {
      await this.notifyAdmins(
        result.requiresInvestigation
          ? 'inspection.investigation_opened'
          : 'inspection.discrepancy_reported',
        {
          storeName: await this.storeName(visit.storeId),
          totalSystem: result.totalSystem,
          totalCounted: result.totalCounted,
          difference: result.totalDifference,
          investigation: result.requiresInvestigation,
          adjustmentId: result.adjustmentId ?? undefined,
        },
      );
    }
    return this.detail(actor, visit.id);
  }

  async attachPhoto(actor: AccessPayload, visitId: string, input: AttachInspectionPhotoInput) {
    const visit = await this.loadVisit(actor, visitId, true);
    const maxMb = await this.settings.get<number>('inspection.maxPhotoMb');
    const file = await this.prisma.fileObject.findUnique({
      where: { id: input.fileObjectId },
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
    if (!file) throw new NotFoundException('Tệp ảnh không tồn tại.');
    if (file.ownerId !== actor.sub && actor.role !== Role.Admin) {
      throw new ForbiddenException('Bạn chỉ được dùng ảnh do mình tải lên.');
    }
    if (file.status !== 'READY') {
      throw this.conflict('FILE_NOT_READY', 'Ảnh chưa sẵn sàng để gắn vào phiên kiểm tra.');
    }
    if (file.scanStatus === 'INFECTED') {
      throw this.conflict('FILE_UNSAFE', 'Ảnh không vượt qua kiểm tra an toàn.');
    }
    const mime = file.detectedMime ?? file.declaredMime ?? '';
    if (!mime.startsWith('image/')) {
      throw new BadRequestException({
        code: 'INSPECTION_PHOTO_NOT_IMAGE',
        message: 'Phiên kiểm tra chỉ nhận tệp ảnh.',
      });
    }
    if (file.sizeBytes > maxMb * 1024 * 1024) {
      throw new BadRequestException({
        code: 'INSPECTION_PHOTO_TOO_LARGE',
        message: `Ảnh sau khi nén phải nhỏ hơn ${maxMb}MB.`,
      });
    }
    const existing = await this.prisma.inspectionPhoto.count({
      where: { inspectionId: visit.id },
    });
    const photo = await this.prisma.inspectionPhoto.create({
      data: {
        inspectionId: visit.id,
        fileObjectId: file.id,
        caption: input.caption?.slice(0, 300) ?? null,
        sortIndex: existing,
      },
      select: { id: true },
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'inspection.photo_attached',
      entityType: 'InspectionPhoto',
      entityId: photo.id,
      after: { inspectionId: visit.id, fileObjectId: file.id },
    });
    return this.photoView(photo.id);
  }

  // Access-controlled download: only the visit owner or CVC staff may resolve
  // the presigned URL; the underlying file never becomes public.
  async downloadPhoto(actor: AccessPayload, visitId: string, photoId: string) {
    await this.loadVisit(actor, visitId, false);
    const photo = await this.prisma.inspectionPhoto.findFirst({
      where: { id: photoId, inspectionId: visitId },
      select: { fileObjectId: true },
    });
    if (!photo?.fileObjectId) {
      throw new NotFoundException('Ảnh kiểm tra không tồn tại.');
    }
    return this.files.presignAuthorized(actor, photo.fileObjectId);
  }

  // ------------------------------------------------------------------ helpers

  private includeRelations() {
    return {
      inspectedBy: { select: { id: true, email: true } },
      photos: { orderBy: [{ sortIndex: 'asc' as const }, { createdAt: 'asc' as const }] },
      counts: {
        orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }],
        include: {
          lot: {
            include: {
              product: { select: { id: true, sku: true, name: true } },
            },
          },
        },
      },
    };
  }

  private async loadVisit(actor: AccessPayload, visitId: string, write: boolean) {
    const visit = await this.prisma.inspection.findUnique({
      where: { id: visitId },
      include: this.includeRelations(),
    });
    if (!visit) throw new NotFoundException(VISIT_NOT_FOUND);
    if (this.isStaff(actor) || visit.inspectedById === actor.sub) return visit;
    if (write) throw new ForbiddenException('Bạn không thao tác được trên phiên kiểm tra này.');
    throw new NotFoundException(VISIT_NOT_FOUND);
  }

  private async formatVisits(visits: VisitWithRelations[]) {
    const storeIds = [
      ...new Set(visits.map((visit) => visit.storeId).filter((id): id is string => Boolean(id))),
    ];
    const adjustmentIds = [
      ...new Set(
        visits.flatMap((visit) => [
          ...(visit.adjustmentId ? [visit.adjustmentId] : []),
          ...visit.counts
            .map((count) => count.adjustmentId)
            .filter((id): id is string => Boolean(id)),
        ]),
      ),
    ];
    const [stores, adjustments] = await Promise.all([
      storeIds.length
        ? this.prisma.store.findMany({
            where: { id: { in: storeIds } },
            select: { id: true, name: true, code: true },
          })
        : Promise.resolve([]),
      adjustmentIds.length
        ? this.prisma.inventoryAdjustment.findMany({
            where: { id: { in: adjustmentIds } },
            select: {
              id: true,
              quantity: true,
              status: true,
              approvedAt: true,
              rejectedReason: true,
            },
          })
        : Promise.resolve([]),
    ]);
    const storeById = new Map(stores.map((store) => [store.id, store]));
    const adjustmentById = new Map(adjustments.map((row) => [row.id, row]));

    return visits.map((visit) => ({
      id: visit.id,
      storeId: visit.storeId ?? '',
      store:
        visit.storeId && storeById.has(visit.storeId)
          ? storeById.get(visit.storeId)
          : { id: '', name: 'Kho trung tâm', code: null },
      status: visit.status,
      result: visit.result,
      note: visit.note,
      inspectedAt: visit.inspectedAt,
      inspector: visit.inspectedBy,
      totals: {
        system: visit.totalSystem,
        counted: visit.totalCounted,
        difference: visit.totalDifference,
        absoluteDifference: visit.totalAbsoluteDifference,
        warningItems: visit.warningItems,
        requiresInvestigation: visit.requiresInvestigation,
      },
      adjustment: visit.adjustmentId ? (adjustmentById.get(visit.adjustmentId) ?? null) : null,
      counts: visit.counts.map((count) => ({
        id: count.id,
        lotId: count.lotId,
        lotNo: count.lot?.lotNo ?? null,
        product: count.lot?.product ?? null,
        systemQuantity: count.systemQuantity,
        countedQuantity: count.countedQuantity,
        difference: count.difference,
        note: count.note,
        adjustment: count.adjustmentId ? (adjustmentById.get(count.adjustmentId) ?? null) : null,
      })),
      photos: visit.photos.map((photo) => ({
        id: photo.id,
        fileObjectId: photo.fileObjectId,
        caption: photo.caption,
        sortIndex: photo.sortIndex,
        downloadUrl: `/inspector/visits/${visit.id}/photos/${photo.id}/download`,
      })),
      createdAt: visit.createdAt,
      updatedAt: visit.updatedAt,
    }));
  }

  private async photoView(photoId: string) {
    const photo = await this.prisma.inspectionPhoto.findUniqueOrThrow({
      where: { id: photoId },
      select: {
        id: true,
        inspectionId: true,
        fileObjectId: true,
        caption: true,
        sortIndex: true,
        createdAt: true,
      },
    });
    return {
      ...photo,
      downloadUrl: `/inspector/visits/${photo.inspectionId}/photos/${photo.id}/download`,
    };
  }

  private async upsertLargeAdjustment(
    tx: Prisma.TransactionClient,
    input: {
      visitId: string;
      actorId: string;
      storeId: string;
      lotId: string;
      productId: string;
      countedQuantity: number;
      difference: number;
      existingAdjustmentId: string | null;
    },
  ): Promise<string> {
    const reason =
      `Chênh lệch kiểm tra thực địa ${input.visitId}: kiểm đếm ${input.countedQuantity}, chênh ${input.difference}.`.slice(
        0,
        500,
      );
    if (input.existingAdjustmentId) {
      const current = await tx.inventoryAdjustment.findUnique({
        where: { id: input.existingAdjustmentId },
        select: { id: true, status: true },
      });
      if (current?.status === 'PENDING') {
        await tx.inventoryAdjustment.update({
          where: { id: current.id },
          data: {
            quantity: input.difference,
            countedQuantity: input.countedQuantity,
            reason,
          },
        });
        return current.id;
      }
    }
    const created = await tx.inventoryAdjustment.create({
      data: {
        storeId: input.storeId,
        lotId: input.lotId,
        productId: input.productId,
        quantity: input.difference,
        countedQuantity: input.countedQuantity,
        reason,
        status: 'PENDING',
        requestedById: input.actorId,
      },
      select: { id: true },
    });
    await tx.inspectionCount.update({
      where: { inspectionId_lotId: { inspectionId: input.visitId, lotId: input.lotId } },
      data: { adjustmentId: created.id },
    });
    return created.id;
  }

  private async cancelAdjustment(
    tx: Prisma.TransactionClient,
    countId: string,
    adjustmentId: string,
  ) {
    const current = await tx.inventoryAdjustment.findUnique({
      where: { id: adjustmentId },
      select: { id: true, status: true },
    });
    if (current?.status === 'PENDING') {
      await tx.inventoryAdjustment.update({
        where: { id: current.id },
        data: {
          status: 'REJECTED',
          rejectedReason: 'Số kiểm đếm mới đã về dưới ngưỡng điều tra.',
        },
      });
    }
    await tx.inspectionCount.update({ where: { id: countId }, data: { adjustmentId: null } });
  }

  private async thresholds(): Promise<Thresholds> {
    const [warningRate, warningUnits, investigationRate, investigationUnits] = await Promise.all([
      this.settings.get<number>('inspection.discrepancyWarningRate'),
      this.settings.get<number>('inspection.discrepancyWarningUnits'),
      this.settings.get<number>('inspection.discrepancyInvestigationRate'),
      this.settings.get<number>('inspection.discrepancyInvestigationUnits'),
    ]);
    return { warningRate, warningUnits, investigationRate, investigationUnits };
  }

  private lineFlags(systemQuantity: number, countedQuantity: number, thresholds: Thresholds) {
    const absolute = Math.abs(countedQuantity - systemQuantity);
    if (absolute === 0) return { warning: false, investigation: false };
    const rate = absolute / Math.max(systemQuantity, 1);
    return {
      warning: rate >= thresholds.warningRate || absolute >= thresholds.warningUnits,
      investigation:
        rate >= thresholds.investigationRate || absolute >= thresholds.investigationUnits,
    };
  }

  private isStaff(actor: AccessPayload): boolean {
    return STAFF_ROLES.includes(actor.role);
  }

  private async storeName(storeId: string | null): Promise<string> {
    if (!storeId) return 'Kho trung tâm';
    const store = await this.prisma.store.findUnique({
      where: { id: storeId },
      select: { name: true },
    });
    return store?.name ?? 'Điểm bán';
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
