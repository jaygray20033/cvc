import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CatalogTranslationStatus, Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import { QueueService } from '../queue/queue.service';
import {
  isCatalogTextSafe,
  productFields,
  protectText,
  restoreText,
  storeFields,
} from './catalog-text';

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
  | { kind: 'retry' }
  | { kind: 'machine'; text: string }
  | { kind: 'manual'; text: string; editorId: string }
  | { kind: 'approve'; reviewerId: string; expectedText: string }
  | { kind: 'failed' };

export function catalogTranslationEnabled(config: ConfigService) {
  return (
    ['development', 'test'].includes(config.get<string>('app.nodeEnv', '')) &&
    config.get('catalogTranslate.provider') === 'stub'
  );
}

@Injectable()
export class CatalogTranslationsService {
  private readonly logger = new Logger(CatalogTranslationsService.name);
  constructor(
    private readonly db: PrismaService,
    private readonly queues: QueueService,
    private readonly config: ConfigService,
  ) {}

  // Publishing remains available if the snapshot needs a later backfill.
  async capture(target: Target) {
    try {
      const result = await this.sync(target);
      if (result.created && catalogTranslationEnabled(this.config))
        await this.submit(target, false);
    } catch {
      this.logger.warn('Catalog translation needs backfill');
    }
  }

  private async submit(target: Target, retryFailed: boolean, id?: string) {
    const rows = await this.db.catalogTranslation.findMany({
      where: {
        ...target,
        id,
        retiredAt: null,
        sourceLang: 'zh',
        targetLang: 'vi',
        status: retryFailed ? { in: ['PENDING', 'FAILED'] } : 'PENDING',
      },
      select: { id: true },
    });
    if (!rows.length) return 0;
    const jobs = rows.map(({ id }) => ({
      name: 'catalog.translate',
      data: { id },
      opts: {
        jobId: 'catalog-' + id,
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: true,
        removeOnFail: true,
      },
    }));
    // A disconnected Redis producer may wait indefinitely. Keep publication bounded.
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.queues.getQueue('catalog').addBulk(jobs),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('CATALOG_QUEUE_TIMEOUT')), 2000);
        }),
      ]);
      return rows.length;
    } finally {
      clearTimeout(timer);
    }
  }

  async backfill({
    kind,
    cursor,
    limit,
  }: {
    kind: 'product' | 'store';
    cursor?: string;
    limit: number;
  }) {
    if (!catalogTranslationEnabled(this.config))
      throw new ConflictException('CATALOG_TRANSLATION_DISABLED');
    const page = { select: { id: true }, orderBy: { id: 'asc' as const }, take: limit + 1 };
    const id = cursor ? { gt: cursor } : undefined;
    const rows =
      kind === 'product'
        ? await this.db.product.findMany({
            ...page,
            where: { id, status: 'PUBLISHED', deletedAt: null, category: { deletedAt: null } },
          })
        : await this.db.supplierStore.findMany({
            ...page,
            where: {
              id,
              status: 'APPROVED',
              publishedAt: { not: null },
              supplier: { status: 'ACTIVE', deletedAt: null },
            },
          });
    let submitted = 0;
    for (const row of rows.slice(0, limit)) {
      const target: Target = kind === 'product' ? { productId: row.id } : { storeId: row.id };
      await this.sync(target);
      submitted += await this.submit(target, true);
    }
    return {
      scanned: Math.min(limit, rows.length),
      submitted,
      nextCursor: rows.length > limit ? rows[limit - 1]!.id : null,
    };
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

  async reviewList(page: number, status?: CatalogTranslationStatus, q?: string) {
    const where: Prisma.CatalogTranslationWhereInput = {
      retiredAt: null,
      sourceLang: 'zh',
      targetLang: 'vi',
      status,
      OR: [
        { product: { status: 'PUBLISHED', deletedAt: null, category: { deletedAt: null } } },
        {
          store: {
            status: 'APPROVED',
            publishedAt: { not: null },
            supplier: { status: 'ACTIVE', deletedAt: null },
          },
        },
      ],
      ...(q
        ? {
            AND: [
              {
                OR: [
                  { original: { contains: q } },
                  { translated: { contains: q } },
                  { product: { sku: { contains: q } } },
                  { store: { slug: { contains: q } } },
                ],
              },
            ],
          }
        : {}),
    };
    const [total, rows] = await this.db.$transaction([
      this.db.catalogTranslation.count({ where }),
      this.db.catalogTranslation.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: 20,
        skip: (page - 1) * 20,
        select: {
          id: true,
          path: true,
          version: true,
          original: true,
          translated: true,
          status: true,
          updatedAt: true,
          product: { select: { sku: true } },
          store: { select: { slug: true } },
        },
      }),
    ]);
    return { items: rows, total, page, enabled: catalogTranslationEnabled(this.config) };
  }

  async record(id: string, change: Change, expectedAt?: string) {
    const ref = await this.db.catalogTranslation.findUnique({
      where: { id },
      select: { productId: true, storeId: true },
    });
    if (!ref) throw new NotFoundException('CATALOG_TRANSLATION_NOT_FOUND');
    const target: Target = ref.productId ? { productId: ref.productId } : { storeId: ref.storeId! };
    const saved = await this.db.$transaction(async (tx) => {
      const fields = await readSource(tx, target);
      const row = await tx.catalogTranslation.findUniqueOrThrow({ where: { id } });
      const field = fields.find((f) => f.path === row.path);
      if (!field || row.retiredAt || row.sourceHash !== field.hash)
        throw new ConflictException('CATALOG_SOURCE_CHANGED');
      const where = { id, retiredAt: null };
      if (expectedAt && row.updatedAt.toISOString() !== expectedAt)
        throw new ConflictException('CATALOG_TEXT_CHANGED');
      if (change.kind === 'retry') {
        if (!catalogTranslationEnabled(this.config))
          throw new ConflictException('CATALOG_TRANSLATION_DISABLED');
        if (row.status === 'APPROVED' || row.status === 'MANUAL')
          throw new ConflictException('CATALOG_TEXT_PROTECTED');
        if (row.status !== 'MACHINE') return row;
        await tx.catalogTranslation.update({ where, data: { retiredAt: new Date() } });
        return tx.catalogTranslation.create({
          data: {
            ...target,
            path: row.path,
            original: field.original,
            sourceHash: field.hash,
            version: row.version + 1,
            sourceLang: 'zh',
            targetLang: 'vi',
            protectedTerms: field.protectedTerms,
          },
        });
      }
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
      let translated: string;
      try {
        let text = change.text;
        if (change.kind === 'manual' && expectedAt) {
          if (!isCatalogTextSafe(text)) throw new Error();
          const { tokens } = protectText(field);
          // Editors work with literal units and identifiers, never internal markers.
          const spans: { start: number; end: number; i: number }[] = [];
          for (const { token, i } of tokens
            .map((token, i) => ({ token, i }))
            .sort((a, b) => b.token.length - a.token.length)) {
            const start = text.indexOf(token);
            if (start < 0) throw new Error();
            spans.push({ start, end: start + token.length, i });
            text =
              text.slice(0, start) + '\0'.repeat(token.length) + text.slice(start + token.length);
          }
          text = change.text;
          for (const { start, end, i } of spans.sort((a, b) => b.start - a.start))
            text = text.slice(0, start) + '⟦' + i + '⟧' + text.slice(end);
        }
        translated = restoreText(field, text);
      } catch {
        throw new BadRequestException('INVALID_CATALOG_TRANSLATION');
      }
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
    if (change.kind === 'retry') await this.submit(target, true, saved.id);
    return saved;
  }
}
