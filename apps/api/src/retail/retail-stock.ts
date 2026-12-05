import { MovementType, Prisma } from '@prisma/client';

// P4.41/P4.42 — stock helpers shared by the transfer/allocation and POS
// services. Stock only moves through InventoryMovement (append-only) with the
// matching InventoryBalance row updated in the same transaction.
//
// Two internal virtual locations keep the books balanced while goods are not
// physically at a real store:
// - __transit__: dispatched but not received yet.
// - __discrepancy__: short/over receipt, kept until an ops write-off exists.
export const TRANSIT_LOCATION = '__transit__';
export const DISCREPANCY_LOCATION = '__discrepancy__';

export interface LockedBalance {
  id: string;
  lotId: string;
  productId: string;
  campaignId?: string | null;
  quantity: number;
}

export class StockShortError extends Error {
  constructor(
    readonly productId: string,
    readonly available: number,
  ) {
    super(`Không đủ tồn cho sản phẩm ${productId} (còn ${available}).`);
    this.name = 'StockShortError';
  }
}

type Db = Prisma.TransactionClient | PrismaServiceLike;

interface PrismaServiceLike {
  inventoryBalance: Prisma.TransactionClient['inventoryBalance'];
}

// Lock the positive balances of the given products at one location. Central
// warehouse uses storeId '' (InventoryBalance) while movements use null.
export async function lockBalances(
  tx: Prisma.TransactionClient,
  opts: { storeId: string; productIds: string[]; campaignId?: string | null },
): Promise<LockedBalance[]> {
  if (opts.productIds.length === 0) return [];
  const campaignFilter = opts.campaignId
    ? Prisma.sql`AND l.campaignId = ${opts.campaignId}`
    : Prisma.empty;
  const rows = await tx.$queryRaw<
    Array<{
      id: string;
      lotId: string;
      productId: string;
      campaignId: string | null;
      quantity: number;
    }>
  >(Prisma.sql`
    SELECT b.id AS id, b.lotId AS lotId, l.productId AS productId, l.campaignId AS campaignId, b.quantity AS quantity
    FROM inventory_balances b
    JOIN inventory_lots l ON l.id = b.lotId
    WHERE b.storeId = ${opts.storeId}
      AND b.quantity > 0
      AND l.productId IN (${Prisma.join(opts.productIds)})
      ${campaignFilter}
    ORDER BY l.expiryAt IS NULL, l.expiryAt ASC, l.createdAt ASC
    FOR UPDATE
  `);
  return rows.map((row) => ({ ...row, quantity: Number(row.quantity) }));
}

// Sum of on-hand units per product at a location (no lock, read only).
export async function stockByProduct(
  db: Db,
  opts: { storeId: string; productIds: string[]; campaignId?: string | null },
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (opts.productIds.length === 0) return out;
  const rows = await db.inventoryBalance.findMany({
    where: {
      storeId: opts.storeId,
      quantity: { gt: 0 },
      lot: {
        productId: { in: opts.productIds },
        ...(opts.campaignId ? { campaignId: opts.campaignId } : {}),
      },
    },
    select: { quantity: true, lot: { select: { productId: true } } },
  });
  for (const row of rows) {
    const productId = row.lot.productId;
    out.set(productId, (out.get(productId) ?? 0) + row.quantity);
  }
  return out;
}

// Plan a FEFO deduction from already locked rows. Mutates the in-memory
// quantities so successive calls against the same plan cannot oversell.
export function planDeduction(
  balances: LockedBalance[],
  productId: string,
  quantity: number,
): Array<{ balance: LockedBalance; take: number }> {
  const plan: Array<{ balance: LockedBalance; take: number }> = [];
  let left = quantity;
  for (const balance of balances) {
    if (left <= 0) break;
    if (balance.productId !== productId || balance.quantity <= 0) continue;
    const take = Math.min(balance.quantity, left);
    balance.quantity -= take;
    left -= take;
    plan.push({ balance, take });
  }
  if (left > 0) {
    throw new StockShortError(productId, quantity - left);
  }
  return plan;
}

export async function applyDeduction(
  tx: Prisma.TransactionClient,
  plan: Array<{ balance: LockedBalance; take: number }>,
  opts: {
    storeId: string;
    type: MovementType;
    referenceType: string;
    referenceId: string;
    note: string;
    actorId: string;
  },
): Promise<void> {
  for (const { balance, take } of plan) {
    // moveStock writes the movement and decrements the balance in one place;
    // applying the decrement here too would take the units out twice.
    await moveStock(tx, {
      lotId: balance.lotId,
      storeId: opts.storeId,
      type: opts.type,
      quantity: -take,
      referenceType: opts.referenceType,
      referenceId: opts.referenceId,
      note: opts.note,
      actorId: opts.actorId,
    });
  }
}

export async function moveStock(
  tx: Prisma.TransactionClient,
  opts: {
    lotId: string;
    // null = central warehouse (movements), '' is the balance key.
    storeId: string | null;
    type: MovementType;
    quantity: number;
    referenceType: string;
    referenceId: string;
    note: string;
    actorId: string;
  },
): Promise<void> {
  await tx.inventoryMovement.create({
    data: {
      lotId: opts.lotId,
      storeId: opts.storeId,
      type: opts.type,
      quantity: opts.quantity,
      referenceType: opts.referenceType,
      referenceId: opts.referenceId,
      note: opts.note.slice(0, 500),
      createdById: opts.actorId,
    },
  });
  await tx.inventoryBalance.upsert({
    where: { lotId_storeId: { lotId: opts.lotId, storeId: opts.storeId ?? '' } },
    create: { lotId: opts.lotId, storeId: opts.storeId ?? '', quantity: opts.quantity },
    update: { quantity: { increment: opts.quantity } },
  });
}
