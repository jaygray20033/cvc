import type { Prisma } from '@prisma/client';
import { z } from 'zod';

type FileName = { id: string; name: string };
const product = z.object({ files: z.array(z.object({ id: z.string(), name: z.string() })) });
const changes = z.object({
  changes: z.array(z.object({ fileId: z.string().optional(), replacedId: z.string().optional() })),
});
const specs = z.array(
  z.object({
    key: z.string(),
    label: z.string(),
    offered: z.string(),
    requested: z.string().nullish(),
    unit: z.string().nullish(),
  }),
);
function object(value: Prisma.JsonValue) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}
export function fileChanges(before: FileName[], after: FileName[], parents: Map<string, string>) {
  const removed = new Map(
    before.filter((f) => !after.some((n) => n.id === f.id)).map((f) => [f.id, f.name]),
  );
  const result: { before: string | null; after: string | null }[] = [];
  for (const file of after) {
    if (before.some((f) => f.id === file.id)) continue;
    let id = file.id;
    const seen = new Set<string>();
    while (!removed.has(id) && parents.has(id) && !seen.has(id)) {
      seen.add(id);
      id = parents.get(id)!;
    }
    result.push({ before: removed.get(id) ?? null, after: file.name });
    removed.delete(id);
  }
  for (const name of removed.values()) result.push({ before: name, after: null });
  return result;
}

export async function publicationHistory(tx: Prisma.TransactionClient, requestId: string) {
  const batches = await tx.sourcingBatch.findMany({
    where: { requestId, target: 'BUYER', confirmedAt: { not: null }, boardVersion: { not: null } },
    orderBy: { boardVersion: 'desc' },
    select: {
      boardVersion: true,
      confirmedAt: true,
      confirmedById: true,
      confirmedBy: { select: { profile: { select: { displayName: true } } } },
      members: { orderBy: { position: 'asc' }, select: { revisionId: true, position: true } },
    },
  });
  const boards = batches.map((b) => ({
    version: b.boardVersion,
    at: b.confirmedAt,
    by: b.confirmedBy?.profile?.displayName || b.confirmedById,
    members: b.members.map((m) => ({
      id: m.revisionId,
      code: String(m.position + 1).padStart(2, '0'),
    })),
  }));
  const rows = await tx.sourcingRevision.findMany({
    where: {
      requestId,
      kind: 'PUBLICATION',
      members: { some: { batch: { target: 'BUYER', confirmedAt: { not: null } } } },
    },
    orderBy: { version: 'asc' },
    select: {
      id: true,
      streamKey: true,
      version: true,
      fields: true,
      reason: true,
      source: { select: { reason: true, version: true } },
      quote: { select: { offeredProduct: true } },
      proposal: {
        select: {
          specComparisonRows: true,
          anonymizedSupplierSummary: true,
          mediaFileIds: true,
          taxIncluded: true,
          specMatchStatus: true,
        },
      },
      priceCny: true,
      exchangeRateVnd: true,
      unitPriceVnd: true,
    },
  });
  const origins = await tx.sourcingRevision.findMany({
    where: { requestId, kind: 'CN_HANDOFF', version: { gt: 1 } },
    select: { streamKey: true, version: true, fields: true },
    orderBy: { version: 'asc' },
  });
  const byStream = new Map<string, typeof origins>();
  for (const origin of origins) {
    const group = byStream.get(origin.streamKey) ?? [];
    group.push(origin);
    byStream.set(origin.streamKey, group);
  }
  const prior = new Map<
    string,
    { values: Record<string, string>; files: FileName[]; source: number }
  >();
  const versions = rows.map((r) => {
    const previous = prior.get(r.streamKey);
    const p = r.proposal;
    const fields = object(r.fields);
    const terms = object(fields.terms ?? null);
    const summary = object(p?.anonymizedSupplierSummary ?? null);
    const values: Record<string, string> = {};
    function add(key: string, value: unknown) {
      if (value != null && typeof value !== 'object') values[key] = String(value);
    }
    add('price', r.priceCny?.toString());
    add('rate', r.exchangeRateVnd?.toString());
    add('unitPrice', r.unitPriceVnd?.toString());
    add('quantity', fields.demand);
    add('total', fields.totalVnd);
    for (const k of [
      'moq',
      'leadTimeDays',
      'incoterms',
      'deliveryConditions',
      'paymentTerms',
      'warrantyTerms',
    ])
      add(k, terms[k]);
    add('notes', fields.notes);
    add('taxIncluded', p?.taxIncluded);
    add('specMatchStatus', p?.specMatchStatus);
    for (const k of [
      'name',
      'companyAddress',
      'province',
      'industrialCluster',
      'establishedYear',
      'factoryScale',
      'certificationsSummary',
      'legalVerified',
      'productNameVi',
      'categoryVi',
      'unit',
    ])
      add(k, summary[k]);
    const labels: Record<string, string> = {};
    for (const s of specs.parse(p?.specComparisonRows ?? [])) {
      const key = 'spec:' + s.key;
      labels[key] = [s.label, s.requested, s.unit].filter(Boolean).join(' · ');
      add(key, s.offered);
    }
    const names = product.safeParse(r.quote?.offeredProduct).data?.files ?? [];
    const files = z
      .array(z.string())
      .parse(p?.mediaFileIds ?? fields.mediaFileIds ?? [])
      .map((id) => ({ id, name: names.find((f) => f.id === id)?.name ?? id }));
    const source = r.source?.version ?? 0;
    const parents = new Map<string, string>();
    for (const o of byStream.get(r.streamKey) ?? []) {
      if (o.version <= (previous?.source ?? 0) || o.version > source) continue;
      for (const c of changes.safeParse(o.fields).data?.changes ?? [])
        if (c.fileId && c.replacedId) parents.set(c.fileId, c.replacedId);
    }
    prior.set(r.streamKey, { values, files, source });
    const before = previous?.values ?? {};
    return {
      id: r.id,
      version: r.version,
      reason: r.reason ?? r.source?.reason,
      values,
      labels,
      files: files.map((f) => f.name),
      fileChanges: fileChanges(previous?.files ?? [], files, parents),
      changes: [...new Set([...Object.keys(before), ...Object.keys(values)])]
        .filter((key) => before[key] !== values[key])
        .map((key) => ({ key, before: before[key] ?? null, after: values[key] ?? null })),
    };
  });
  return { boards, versions };
}
