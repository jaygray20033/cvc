import { ConflictException, Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import { isCatalogTextSafe, productFields, restoreText, storeFields } from './catalog-text';

type Target = { productId: string; storeId?: never } | { storeId: string; productId?: never };
type Tx = Prisma.TransactionClient;

// Serialize version changes for one entity, including concurrent publication and review.
async function readSource(tx: Tx, target: Target) {
  if (target.productId !== undefined) {
    const id = target.productId;
    await tx.$queryRaw`SELECT id FROM products WHERE id=${id} FOR UPDATE`;
    const p = await tx.product.findFirst({
      where: { id, status: 'PUBLISHED', deletedAt: null, category: { deletedAt: null } },
      select: {
        sku: true,
        name: true,
        spec: true,
        description: true,
        packagingInfo: true,
        deliveryInfo: true,
        certificationInfo: true,
        options: true,
        specs: {
          orderBy: [{ sortIndex: 'asc' }, { id: 'asc' }],
          select: { key: true, value: true },
        },
        supplierProducts: {
          where: { approvedAt: { not: null }, supplier: { status: 'ACTIVE', deletedAt: null } },
          select: { supplier: { select: { name: true, store: { select: { name: true } } } } },
        },
      },
    });
    if (!p) return [];
    return productFields(
      p,
      p.supplierProducts.flatMap(({ supplier }) => [supplier.name, supplier.store?.name ?? '']),
    );
  }
  const id = target.storeId;
  await tx.$queryRaw`SELECT id FROM supplier_stores WHERE id=${id} FOR UPDATE`;
  const store = await tx.supplierStore.findFirst({
    where: {
      id,
      status: 'APPROVED',
      publishedAt: { not: null },
      supplier: { status: 'ACTIVE', deletedAt: null },
    },
    select: {
      name: true,
      tagline: true,
      description: true,
      industrySummary: true,
      factoryScale: true,
      moqSummary: true,
      leadTimeSummary: true,
      certificatesSummary: true,
      profileGroups: true,
      supplier: { select: { name: true } },
      media: { where: { approvalStatus: 'APPROVED' }, select: { id: true, caption: true } },
    },
  });
  return store ? storeFields(store, [store.supplier.name]) : [];
}

type Change =
  | { kind: 'machine'; text: string }
  | { kind: 'manual'; text: string; editorId: string }
  | { kind: 'approve'; reviewerId: string; expectedText: string }
  | { kind: 'failed' };

@Injectable()
export class CatalogTranslationsService {
  private readonly logger = new Logger(CatalogTranslationsService.name);
  constructor(private readonly db: PrismaService) {}

  // Publishing remains available if the snapshot needs a later backfill.
  async capture(target: Target) {
    try {
      await this.sync(target);
    } catch {
      this.logger.warn('Catalog translation snapshot needs backfill');
    }
  }

  async sync(target: Target) {
    return this.db.$transaction(async (tx) => {
      const fields = await readSource(tx, target);
      const where = { ...target, targetLang: 'vi' };
      const previous = await tx.catalogTranslation.findMany({
        where,
        orderBy: { version: 'desc' },
        select: { id: true, path: true, version: true, sourceHash: true, retiredAt: true },
      });
      const latest = new Map<string, (typeof previous)[number]>();
      for (const row of previous) if (!latest.has(row.path)) latest.set(row.path, row);
      const hashes = new Map(fields.map((f) => [f.path, f.hash]));
      const retired = previous.filter((r) => !r.retiredAt && hashes.get(r.path) !== r.sourceHash);
      if (retired.length)
        await tx.catalogTranslation.updateMany({
          where: { id: { in: retired.map((r) => r.id) } },
          data: { retiredAt: new Date() },
        });
      const next: Prisma.CatalogTranslationCreateManyInput[] = [];
      for (const field of fields) {
        const old = latest.get(field.path);
        if (old && !old.retiredAt && old.sourceHash === field.hash) continue;
        next.push({
          ...where,
          path: field.path,
          sourceLang: 'zh',
          sourceHash: field.hash,
          version: (old?.version ?? 0) + 1,
          original: field.original,
          protectedTerms: field.protectedTerms,
        });
      }
      if (next.length) await tx.catalogTranslation.createMany({ data: next });
      return { created: next.length, retired: retired.length };
    });
  }

  async pendingField(id: string) {
    const row = await this.db.catalogTranslation.findUnique({ where: { id } });
    if (
      !row ||
      row.retiredAt ||
      row.sourceLang !== 'zh' ||
      row.targetLang !== 'vi' ||
      !['PENDING', 'FAILED'].includes(row.status)
    )
      return;
    const target: Target = row.productId ? { productId: row.productId } : { storeId: row.storeId! };
    const fields = await this.db.$transaction((tx) => readSource(tx, target));
    return fields.find((f) => f.path === row.path && f.hash === row.sourceHash);
  }

  // Internal persistence only. Jobs and the moderation API will supply the authenticated actor.
  async record(id: string, change: Change) {
    const ref = await this.db.catalogTranslation.findUniqueOrThrow({
      where: { id },
      select: { productId: true, storeId: true },
    });
    const target: Target = ref.productId ? { productId: ref.productId } : { storeId: ref.storeId! };
    return this.db.$transaction(async (tx) => {
      const fields = await readSource(tx, target);
      const row = await tx.catalogTranslation.findUniqueOrThrow({ where: { id } });
      const field = fields.find((f) => f.path === row.path);
      if (!field || row.retiredAt || row.sourceHash !== field.hash)
        throw new ConflictException('CATALOG_SOURCE_CHANGED');
      const where = { id, retiredAt: null };
      if (change.kind === 'approve') {
        if (
          !row.translated ||
          change.expectedText !== row.translated ||
          !isCatalogTextSafe(row.translated) ||
          !['MANUAL', 'MACHINE'].includes(row.status)
        )
          throw new ConflictException('CATALOG_TEXT_CHANGED');
        return tx.catalogTranslation.update({
          where,
          data: { status: 'APPROVED', approvedAt: new Date(), reviewerId: change.reviewerId },
        });
      }
      if (change.kind !== 'manual' && !['PENDING', 'FAILED'].includes(row.status))
        throw new ConflictException('CATALOG_TEXT_PROTECTED');
      if (change.kind === 'failed')
        return tx.catalogTranslation.update({ where, data: { status: 'FAILED' } });
      const translated = restoreText(field, change.text);
      return tx.catalogTranslation.update({
        where,
        data: {
          translated,
          status: change.kind === 'machine' ? 'MACHINE' : 'MANUAL',
          editorId: change.kind === 'manual' ? change.editorId : null,
          reviewerId: null,
          approvedAt: null,
        },
      });
    });
  }
}
