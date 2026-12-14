import { Injectable } from '@nestjs/common';

import { translatedMatches } from '../catalog/catalog-public-text';
import { isCatalogTextSafe } from '../catalog/catalog-text';
import { PrismaService } from '../prisma/prisma.service';
import { searchNormalize } from './search-text';

export interface SearchIndexInput {
  title: string;
  // Extra searchable words (keywords, category, spec...) joined with the title.
  keywords?: string[];
  data?: Record<string, unknown>;
  status?: string;
}

export interface SearchHit {
  id: string;
  entityType: string;
  entityId: string;
  title: string;
  data: unknown;
  score: number;
}

// Legacy index JSON may contain internal import or sourcing metadata.
function publicData(row: SearchRow) {
  if (row.entityType !== 'product' && row.entityType !== 'store') return row.data;
  if (!row.data || typeof row.data !== 'object') return null;
  const entries = Object.entries(row.data).filter(
    ([key, value]) =>
      ['sku', 'categorySlug', 'slug'].includes(key) &&
      typeof value === 'string' &&
      isCatalogTextSafe(value),
  );
  return entries.length ? Object.fromEntries(entries) : null;
}

// MySQL FULLTEXT search (P2.23) over search_documents with the ngram parser
// (added by raw SQL in the migration). Domain modules keep rows fresh via
// upsert/remove when their own tables land (P3/P4).
@Injectable()
export class SearchService {
  constructor(private readonly prisma: PrismaService) {}

  async upsert(entityType: string, entityId: string, input: SearchIndexInput): Promise<void> {
    const catalog = entityType === 'product' || entityType === 'store';
    if (catalog && !isCatalogTextSafe(input.title)) {
      await this.prisma.searchDocument.updateMany({
        where: { entityType, entityId },
        data: { status: 'unpublished' },
      });
      return;
    }
    const keywords = input.keywords ?? [];
    const text = searchNormalize(
      [input.title, ...(catalog ? keywords.filter(isCatalogTextSafe) : keywords)].join(' '),
    ).slice(0, 500);
    if (!text) return;
    await this.prisma.searchDocument.upsert({
      where: { entityType_entityId: { entityType, entityId } },
      create: {
        entityType,
        entityId,
        title: input.title,
        searchText: text,
        data: input.data ? (input.data as object) : undefined,
        status: input.status ?? 'published',
      },
      update: {
        title: input.title,
        searchText: text,
        data: input.data ? (input.data as object) : undefined,
        status: input.status ?? 'published',
      },
    });
  }

  async remove(entityType: string, entityId: string): Promise<void> {
    await this.prisma.searchDocument.deleteMany({ where: { entityType, entityId } });
  }

  // Natural-language FULLTEXT match on the normalized column; returns hits
  // ranked by relevance plus the measured query time (DoD: < 200 ms).
  async search(
    query: string,
    opts: { entityType?: string; limit?: number; offset?: number } = {},
  ): Promise<{ items: SearchHit[]; total: number; tookMs: number }> {
    const startedAt = Date.now();
    const normalized = searchNormalize(query);
    if (normalized.length < 2) {
      return { items: [], total: 0, tookMs: 0 };
    }
    const limit = Math.min(100, Math.max(1, opts.limit ?? 20));
    const offset = Math.max(0, opts.offset ?? 0);
    const candidateLimit = Math.min(500, Math.max(200, (offset + limit) * 5));

    // $queryRaw keeps the FULLTEXT ranking; parameters prevent injection.
    // Two branches because conditional fragments are not composable in $queryRaw.
    const rawRows = opts.entityType
      ? await this.prisma.$queryRaw<SearchRow[]>`
          SELECT s.\`id\`, s.\`entityType\`, s.\`entityId\`, s.\`title\`, s.\`searchText\`, s.\`data\`,
                 MATCH(s.\`searchText\`) AGAINST (${normalized} IN NATURAL LANGUAGE MODE) AS score
          FROM search_documents s
          WHERE s.\`status\` = 'published'
            AND s.\`entityType\` = ${opts.entityType}
            AND MATCH(s.\`searchText\`) AGAINST (${normalized} IN NATURAL LANGUAGE MODE)
          ORDER BY score DESC, s.\`title\` ASC
          LIMIT ${candidateLimit}
        `
      : await this.prisma.$queryRaw<SearchRow[]>`
          SELECT s.\`id\`, s.\`entityType\`, s.\`entityId\`, s.\`title\`, s.\`searchText\`, s.\`data\`,
                 MATCH(s.\`searchText\`) AGAINST (${normalized} IN NATURAL LANGUAGE MODE) AS score
          FROM search_documents s
          WHERE s.\`status\` = 'published'
            AND MATCH(s.\`searchText\`) AGAINST (${normalized} IN NATURAL LANGUAGE MODE)
          ORDER BY score DESC, s.\`title\` ASC
          LIMIT ${candidateLimit}
        `;

    // Guard against ngram 2-char substring false positives (e.g. "ta" in "ta em be"
    // matching "tai" in "tai nghe"): every normalized query token must match.
    const matched = rawRows.filter((row) => matchesNormalizedTokens(row.searchText, normalized));
    // Resolve current translations at query time, so a retired revision cannot leave index hits.
    const tokens = normalized.split(/[^a-z0-9]+/).filter(Boolean);
    if (tokens.length && /[a-z]/.test(normalized)) {
      for (const kind of ['product', 'store'] as const) {
        if (opts.entityType && opts.entityType !== kind) continue;
        const texts = await translatedMatches(this.prisma, kind, tokens);
        const ids = [...texts]
          .filter(([, fields]) =>
            [...fields.values()].some(
              (field) =>
                field.text && matchesNormalizedTokens(searchNormalize(field.text), normalized),
            ),
          )
          .map(([id]) => id);
        if (!ids.length) continue;
        const docs = await this.prisma.searchDocument.findMany({
          where: { entityType: kind, entityId: { in: ids }, status: 'published' },
          orderBy: { id: 'asc' },
        });
        const known = new Set(matched.map((row) => row.id));
        for (const doc of docs) if (!known.has(doc.id)) matched.push({ ...doc, score: 1 });
      }
    }
    const visible = matched.filter(
      (row) => !['product', 'store'].includes(row.entityType) || isCatalogTextSafe(row.title),
    );
    const pageRows = visible.slice(offset, offset + limit);

    return {
      items: pageRows.map((row) => ({
        id: row.id,
        entityType: row.entityType,
        entityId: row.entityId,
        title: row.title,
        data: publicData(row),
        score: Number(row.score),
      })),
      total: visible.length,
      tookMs: Date.now() - startedAt,
    };
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesNormalizedTokens(searchText: string, normalizedQuery: string): boolean {
  const tokens = normalizedQuery
    .split(/[^a-z0-9\u4e00-\u9fff]+/i)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
  if (tokens.length === 0) return searchText.includes(normalizedQuery);

  return tokens.every((token) => {
    if (/^[a-z0-9]+$/i.test(token) && token.length <= 2) {
      const re = new RegExp(`(^|[^a-z0-9])${escapeRegExp(token)}($|[^a-z0-9])`, 'i');
      return re.test(searchText);
    }
    return searchText.includes(token);
  });
}

interface SearchRow {
  id: string;
  entityType: string;
  entityId: string;
  title: string;
  searchText: string;
  data: unknown;
  score: number;
}
