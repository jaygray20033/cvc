import { Prisma } from '@prisma/client';

import { type Kind, sources } from './catalog-source';
import { isCatalogTextSafe } from './catalog-text';

type Variant = { text: string | null; original: string; machine: boolean; failed: boolean };
const active = { retiredAt: null, sourceLang: 'zh', targetLang: 'vi' };

// Resolve a page in bulk. Only fields still matching the live public source qualify.
export async function variants(db: Prisma.TransactionClient, kind: Kind, ids: string[]) {
  const result = new Map<string, Map<string, Variant>>();
  if (!ids.length) return result;
  const rows = await db.catalogTranslation.findMany({
    where: { ...active, [kind === 'product' ? 'productId' : 'storeId']: { in: ids } },
    select: {
      productId: true,
      storeId: true,
      path: true,
      sourceHash: true,
      status: true,
      translated: true,
      editorId: true,
    },
  });
  const current = await sources(db, kind, [
    ...new Set(rows.map((row) => (row.productId ?? row.storeId)!)),
  ]);
  for (const row of rows) {
    const id = (row.productId ?? row.storeId)!;
    const field = current.get(id)?.find((f) => f.path === row.path && f.hash === row.sourceHash);
    if (!field) continue;
    const text =
      (row.status === 'MACHINE' || row.status === 'APPROVED') &&
      row.translated &&
      isCatalogTextSafe(row.translated)
        ? row.translated
        : null;
    const fields = result.get(id) ?? new Map<string, Variant>();
    fields.set(row.path, {
      original: field.original,
      text,
      machine: !row.editorId,
      failed: row.status === 'FAILED',
    });
    result.set(id, fields);
  }
  return result;
}

// Walk only the already whitelisted public DTO. Never serialize translation rows.
export function bilingual<T extends object>(item: T, fields?: Map<string, Variant>) {
  if (!fields?.size) return item;
  let machine = false,
    failed = false,
    pending = false;
  const vi: Record<string, string> = {};
  function visit(value: unknown, path: string) {
    if (typeof value === 'string') {
      const key = path === 'introText' ? 'description' : path;
      const field = fields?.get(key);
      if (
        !field ||
        value !== (path === 'introText' ? field.original.slice(0, 220) : field.original)
      )
        return;
      if (field.text) {
        vi[path] = path === 'introText' ? field.text.slice(0, 220) : field.text;
        machine ||= field.machine;
      } else if (field.failed) failed = true;
      else pending = true;
    } else if (Array.isArray(value)) {
      value.forEach((entry, index) =>
        visit(entry, path + '.' + (path === 'media' ? entry.id : index)),
      );
    } else if (value && typeof value === 'object') {
      for (const [key, entry] of Object.entries(value)) visit(entry, path ? path + '.' + key : key);
    }
  }
  visit(item, '');
  return Object.keys(vi).length || failed || pending
    ? { ...item, translation: { vi, machine, failed, pending } }
    : item;
}

export async function bilingualProducts<T extends { id: string }>(
  db: Prisma.TransactionClient,
  items: T[],
) {
  const data = await variants(
    db,
    'product',
    items.map((p) => p.id),
  );
  return items.map((item) => bilingual(item, data.get(item.id)));
}

export async function translatedMatches(
  db: Prisma.TransactionClient,
  kind: Kind,
  tokens: string[],
) {
  if (!tokens.length) return variants(db, kind, []);
  // MySQL unicode_ci folds vowels but treats Vietnamese Đ/đ differently from D/d.
  const fk = kind === 'product' ? Prisma.sql`productId` : Prisma.sql`storeId`;
  const matches = tokens.map(
    (token) =>
      Prisma.sql`REPLACE(REPLACE(translated, 'đ', 'd'), 'Đ', 'D') LIKE ${'%' + token + '%'}`,
  );
  const hits = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT DISTINCT ${fk} AS id FROM catalog_translations
    WHERE retiredAt IS NULL AND sourceLang = 'zh' AND targetLang = 'vi'
      AND status IN ('MACHINE', 'APPROVED') AND ${fk} IS NOT NULL
      AND ${Prisma.join(matches, ' AND ')}
    LIMIT 200
  `);
  return variants(
    db,
    kind,
    hits.map((h) => h.id),
  );
}
