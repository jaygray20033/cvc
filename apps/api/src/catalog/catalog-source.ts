import type { Prisma } from '@prisma/client';

import { type CatalogField, productFields, storeFields } from './catalog-text';
export type Target =
  { productId: string; storeId?: never } | { storeId: string; productId?: never };
type Tx = Prisma.TransactionClient;

export type Kind = 'product' | 'store';
export async function sources(tx: Tx, kind: Kind, ids: string[]) {
  const result = new Map<string, CatalogField[]>();
  if (!ids.length) return result;
  const id = { in: ids };
  if (kind === 'product') {
    const rows = await tx.product.findMany({
      where: { id, status: 'PUBLISHED', deletedAt: null, category: { deletedAt: null } },
      select: {
        id: true,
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

    for (const p of rows)
      result.set(
        p.id,
        productFields(
          p,
          p.supplierProducts.flatMap(({ supplier }) => [supplier.name, supplier.store?.name ?? '']),
        ),
      );
  } else {
    const rows = await tx.supplierStore.findMany({
      where: {
        id,
        status: 'APPROVED',
        publishedAt: { not: null },
        supplier: { status: 'ACTIVE', deletedAt: null },
      },
      select: {
        id: true,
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

    for (const store of rows) result.set(store.id, storeFields(store, [store.supplier.name]));
  }
  return result;
}
// Serialize revision changes and reviews against the same parent.
export async function readSource(tx: Tx, target: Target) {
  const id = target.productId ?? target.storeId;
  if (target.productId !== undefined)
    await tx.$queryRaw`SELECT id FROM products WHERE id=${id} FOR UPDATE`;
  else await tx.$queryRaw`SELECT id FROM supplier_stores WHERE id=${id} FOR UPDATE`;
  return (
    (await sources(tx, target.productId !== undefined ? 'product' : 'store', [id])).get(id) ?? []
  );
}
