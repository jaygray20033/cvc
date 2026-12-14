import { buildProductSlug, LEGAL_DOCUMENT_SLUGS } from '@cvc/shared';
import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { SearchService } from '../search/search.service';
import type { ProductQueryInput } from './catalog.dto';

const CACHE_PREFIX = 'catalog:public:v2:';
const CACHE_TTL_MS = 30_000;

const PUBLIC_PRODUCT_MEDIA_INCLUDE = {
  specs: { orderBy: { sortIndex: 'asc' as const } },
  images: { orderBy: { sortIndex: 'asc' as const }, include: { fileObject: true } },
};

/**
 * H1.4 — Defensive reader for the `Product.options` JSON column. Anything that
 * is not `[{ label: string, values: string[] }]` is dropped so malformed rows can
 * never break the public product page.
 */
export function normalizeProductOptions(
  value: unknown,
): Array<{ label: string; values: string[] }> {
  if (!Array.isArray(value)) return [];
  const result: Array<{ label: string; values: string[] }> = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const label = (raw as { label?: unknown }).label;
    const values = (raw as { values?: unknown }).values;
    if (typeof label !== 'string' || !label.trim() || !Array.isArray(values)) continue;
    const cleanValues = values
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .map((item) => item.trim())
      .slice(0, 20);
    if (cleanValues.length) result.push({ label: label.trim(), values: cleanValues });
  }
  return result.slice(0, 5);
}

function safeHttpsUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

// Workbook specifications and notes can embed purchase prices in otherwise public text.
const PURCHASE_PRICE_LABEL =
  /^(?:giá\s*(?:[:：]|vốn|nhập|sỉ|xuất xưởng|chưa gồm|\d|bản\s)|đơn giá(?:\s|[:：]|$)|(?:purchase|cost) price(?:\s|[:：]|$)|(?:采购价|成本价))/iu;
const CURRENCY_AMOUNT =
  /(?:\d[\d.,]*\s*(?:CNY\b|RMB\b|NDT\b|VND\b|VNĐ|元|人民币)|(?:\bCNY|\bRMB|\bNDT|\bVND|\bVNĐ|人民币|[¥￥])\s*\d)/iu;

export function containsPurchasePrice(value: string): boolean {
  return PURCHASE_PRICE_LABEL.test(value.trim()) || CURRENCY_AMOUNT.test(value);
}

function publicProductText(value?: string | null, separator = '\n'): string | null {
  const parts = value?.split(separator).filter((part) => !containsPurchasePrice(part));
  return parts?.join(separator).trim() || null;
}

const PUBLIC_PRODUCT_STORE_INCLUDE = {
  where: {
    storeVisible: true,
    approvedAt: { not: null },
    supplier: {
      status: 'ACTIVE' as const,
      deletedAt: null,
      store: { status: 'APPROVED' as const, publishedAt: { not: null } },
    },
  },
  take: 1,
  orderBy: { approvedAt: 'desc' as const },
  select: {
    supplier: {
      select: {
        store: {
          select: { slug: true, name: true, verifiedBadge: true },
        },
      },
    },
  },
};

type ProductWithRelations = {
  id: string;
  sku: string;
  name: string;
  spec: string | null;
  moq: number;
  leadTimeDays: number | null;
  publishedAt: Date | null;
  description?: string | null;
  options?: unknown;
  packagingInfo?: string | null;
  deliveryInfo?: string | null;
  certificationInfo?: string | null;
  videoUrl?: string | null;
  category: { id: string; name: string; slug: string } | null;
  images: Array<{
    id: string;
    fileObjectId: string | null;
    alt: string | null;
    sourceUrl?: string | null;
    sortIndex: number;
    fileObject: { s3Key: string } | null;
  }>;
  specs: Array<{ key: string; value: string; sortIndex: number }>;
  supplierProducts?: Array<{
    supplier: {
      store: { slug: string; name: string; verifiedBadge: boolean } | null;
    };
  }>;
};

// Public catalog (P4.2) + published sourcing cases (P4.3). Responses carry a
// strict whitelist: no priceRef, currency or supplier* fields ever leaves the
// service (DoD tests assert this on the raw JSON). Short-lived Redis cache.
@Injectable()
export class PublicCatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly search: SearchService,
    private readonly redis: RedisService,
    private readonly config: ConfigService,
  ) {}

  // --------------------------------------------------------------- products

  async list(query: ProductQueryInput) {
    const page = query.page ?? 1;
    const limit = Math.min(50, query.limit ?? 20);
    const key = `${CACHE_PREFIX}list:${query.q ?? ''}:${query.category ?? ''}:${page}:${limit}`;
    return this.cached(key, async () => {
      // Fulltext search (accent-insensitive via searchNormalize) narrows ids.
      let ids: string[] | null = null;
      if (query.q) {
        const hits = await this.search.search(query.q, { entityType: 'product', limit: 200 });
        ids = hits.items.map((hit) => hit.entityId);
        if (ids.length === 0) return { items: [], page, limit, total: 0 };
      }
      const where = {
        status: 'PUBLISHED' as const,
        deletedAt: null,
        category: {
          deletedAt: null,
          ...(query.category ? { slug: query.category } : {}),
        },
        ...(ids ? { id: { in: ids } } : {}),
      };
      const [total, rows] = await this.prisma.$transaction([
        this.prisma.product.count({ where }),
        this.prisma.product.findMany({
          where,
          orderBy: { publishedAt: 'desc' },
          skip: (page - 1) * limit,
          take: limit,
          include: {
            category: true,
            ...PUBLIC_PRODUCT_MEDIA_INCLUDE,
            supplierProducts: PUBLIC_PRODUCT_STORE_INCLUDE,
          },
        }),
      ]);
      return { items: rows.map((row) => this.mapProduct(row)), page, limit, total };
    });
  }

  async detailBySku(sku: string) {
    const key = `${CACHE_PREFIX}detail:${sku}`;
    return this.cached(key, async () => {
      const product = await this.prisma.product.findFirst({
        where: { sku, status: 'PUBLISHED', deletedAt: null, category: { deletedAt: null } },
        include: {
          category: true,
          ...PUBLIC_PRODUCT_MEDIA_INCLUDE,
          supplierProducts: PUBLIC_PRODUCT_STORE_INCLUDE,
        },
      });
      if (!product) throw new NotFoundException('Sản phẩm không tồn tại.');
      return this.mapProduct(product);
    });
  }

  async categories() {
    return this.cached(`${CACHE_PREFIX}categories`, async () => {
      const rows = await this.prisma.category.findMany({
        where: { deletedAt: null },
        orderBy: [{ sortIndex: 'asc' }, { name: 'asc' }],
        select: {
          id: true,
          name: true,
          slug: true,
          nameZh: true,
          parentId: true,
          sortIndex: true,
          _count: { select: { products: { where: { status: 'PUBLISHED', deletedAt: null } } } },
        },
      });
      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        slug: row.slug,
        nameZh: row.nameZh,
        parentId: row.parentId,
        sortIndex: row.sortIndex,
        productCount: row._count.products,
      }));
    });
  }

  // --------------------------------------------------------- sourcing cases

  async sourcingCases(page = 1, limit = 20) {
    limit = Math.min(50, Math.max(1, limit));
    return this.cached(`${CACHE_PREFIX}cases:${page}:${limit}`, async () => {
      const [total, rows] = await this.prisma.$transaction([
        this.prisma.sourcingCase.count(),
        this.prisma.sourcingCase.findMany({
          orderBy: { publishedAt: 'desc' },
          skip: (page - 1) * limit,
          take: limit,
          include: {
            caseProduct: {
              include: { category: true, ...PUBLIC_PRODUCT_MEDIA_INCLUDE },
            },
          },
        }),
      ]);
      return {
        items: rows.map((row) => ({
          ...this.mapCaseProduct(row.caseProduct),
          publishedAt: row.publishedAt,
        })),
        page,
        limit,
        total,
      };
    });
  }

  // ----------------------------------------------------------------- helpers

  async sitemapXml(): Promise<string> {
    const baseUrl = (
      this.config.get<string>('app.url') ??
      process.env.APP_URL ??
      'https://cvc.vn'
    ).replace(/\/+$/, '');

    return this.cached(`${CACHE_PREFIX}sitemap`, async () => {
      const [products, stores] = await Promise.all([
        this.prisma.product.findMany({
          where: { status: 'PUBLISHED', deletedAt: null, category: { deletedAt: null } },
          orderBy: { publishedAt: 'desc' },
          take: 1000,
          select: { sku: true, name: true, updatedAt: true, publishedAt: true },
        }),
        this.prisma.supplierStore.findMany({
          where: {
            status: 'APPROVED',
            publishedAt: { not: null },
            supplier: { status: 'ACTIVE', deletedAt: null },
          },
          orderBy: { publishedAt: 'desc' },
          take: 500,
          select: { slug: true, updatedAt: true, publishedAt: true },
        }),
      ]);

      const staticPaths = [
        '/',
        '/market',
        '/gian-hang',
        '/services',
        '/contact',
        '/showroom',
        '/legal',
        ...LEGAL_DOCUMENT_SLUGS.map((slug) => `/legal/${slug}`),
      ];

      const escapeXml = (val: string) =>
        val
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;');

      const staticEntries = staticPaths.map(
        (p) =>
          `  <url>\n    <loc>${escapeXml(`${baseUrl}${p}`)}</loc>\n    <changefreq>${p === '/' || p === '/market' || p === '/gian-hang' ? 'daily' : 'weekly'}</changefreq>\n    <priority>${p === '/' ? '1.0' : '0.8'}</priority>\n  </url>`,
      );

      const productEntries = products.map((prod) => {
        const slug = buildProductSlug(prod.name, prod.sku);
        const lastmod = (prod.updatedAt ?? prod.publishedAt ?? new Date())
          .toISOString()
          .slice(0, 10);
        return `  <url>\n    <loc>${escapeXml(`${baseUrl}/san-pham/${slug}`)}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.7</priority>\n  </url>`;
      });

      const storeEntries = stores.map((st) => {
        const lastmod = (st.updatedAt ?? st.publishedAt ?? new Date()).toISOString().slice(0, 10);
        return `  <url>\n    <loc>${escapeXml(`${baseUrl}/gian-hang/${st.slug}`)}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.75</priority>\n  </url>`;
      });

      return [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        ...staticEntries,
        ...storeEntries,
        ...productEntries,
        '</urlset>',
      ].join('\n');
    });
  }

  async bustCache(): Promise<void> {
    await this.redis.deleteByPattern(`${CACHE_PREFIX}*`);
  }

  // Whitelist mapper: the only way product data reaches public responses.
  // G5 update: exposes `store: { slug, name, verifiedBadge }` ONLY when linked to
  // an APPROVED live storefront (`storeVisible = true`); never exposes supplierId or cost.
  mapProduct(product: ProductWithRelations) {
    const linkedStore = product.supplierProducts?.[0]?.supplier?.store ?? null;
    return {
      id: product.id,
      sku: product.sku,
      name: product.name,
      spec: publicProductText(product.spec, ' • '),
      moq: product.moq,
      leadTimeDays: product.leadTimeDays,
      category: product.category
        ? { id: product.category.id, name: product.category.name, slug: product.category.slug }
        : null,
      store: linkedStore
        ? {
            slug: linkedStore.slug,
            name: linkedStore.name,
            verifiedBadge: linkedStore.verifiedBadge,
          }
        : null,
      images: product.images.map((image) => ({
        id: image.id,
        fileObjectId: image.fileObjectId ?? null,
        s3Key: image.fileObject?.s3Key ?? image.sourceUrl ?? null,
        alt: image.alt,
        sortIndex: image.sortIndex,
      })),
      specs: product.specs
        .filter(
          ({ key, value }) => !containsPurchasePrice(`${key}:`) && !containsPurchasePrice(value),
        )
        .map(({ key, value }) => ({ key, value })),
      // H1.4 — detail-page content. Descriptive only: never price/cost/supplier.
      description: publicProductText(product.description),
      options: normalizeProductOptions(product.options)
        .filter(({ label }) => !containsPurchasePrice(`${label}:`))
        .map(({ label, values }) => ({
          label,
          values: values.filter((value) => !containsPurchasePrice(value)),
        }))
        .filter(({ values }) => values.length > 0),
      packagingInfo: publicProductText(product.packagingInfo),
      deliveryInfo: publicProductText(product.deliveryInfo),
      certificationInfo: publicProductText(product.certificationInfo),
      videoUrl: safeHttpsUrl(product.videoUrl),
      publishedAt: product.publishedAt,
    };
  }

  mapCaseProduct(product: {
    id: string;
    sku: string;
    name: string;
    spec: string | null;
    moq: number;
    leadTimeDays: number | null;
    publishedAt: Date | null;
    category: { id: string; name: string; slug: string } | null;
    images: Array<{
      id: string;
      fileObjectId: string | null;
      alt: string | null;
      sourceUrl?: string | null;
      sortIndex: number;
      fileObject: { s3Key: string } | null;
    }>;
    specs: Array<{ key: string; value: string; sortIndex: number }>;
  }) {
    return this.mapProduct(product as ProductWithRelations);
  }

  // Short-lived cache wrapper: JSON round-trip keeps responses serializable.
  private async cached<T>(key: string, loader: () => Promise<T>): Promise<T> {
    const hit = await this.redis.get(key);
    if (hit) return JSON.parse(hit) as T;
    const value = await loader();
    await this.redis.setWithTtl(key, JSON.stringify(value), CACHE_TTL_MS);
    return value;
  }
}
