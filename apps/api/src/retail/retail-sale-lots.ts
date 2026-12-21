import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

type Db = Prisma.TransactionClient;

// Take this lock before the first consistent read. All returns for the same
// store must see the latest approved quantities and settlement status.
export async function lockRetailStore(tx: Db, storeId: string) {
  await tx.$queryRaw`SELECT id FROM stores WHERE id = ${storeId} FOR UPDATE`;
}

const costs = {
  costPrice: true,
  logisticsCost: true,
  storageCost: true,
  otherCost: true,
  cvcFeeRate: true,
  retailerShareRate: true,
} as const;

type Costs = Prisma.CampaignGetPayload<{ select: typeof costs }>;

// D4: round the CVC fee first, then the retailer share, per unit in VND.
export function retailUnitShare(price: Prisma.Decimal, campaign: Costs | null) {
  const zero = new Prisma.Decimal(0);
  if (!campaign) return zero;
  const profit = price
    .minus(campaign.costPrice)
    .minus(campaign.logisticsCost ?? 0)
    .minus(campaign.storageCost ?? 0)
    .minus(campaign.otherCost ?? 0);
  if (profit.lte(0)) return zero;
  const fee = profit.mul(campaign.cvcFeeRate).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP);
  return profit
    .minus(fee)
    .mul(campaign.retailerShareRate)
    .toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP);
}

// A POS receipt can draw the same SKU from several lots. Consume returns
// in original issue order, including a partial return spanning two lots.
export async function saleLots(db: Db, storeId: string, ids: string[]) {
  const issues = await db.inventoryMovement.findMany({
    where: {
      storeId,
      referenceType: 'sale',
      referenceId: { in: ids },
      type: 'ISSUE',
      quantity: { lt: 0 },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      referenceId: true,
      lotId: true,
      quantity: true,
      lot: { select: { productId: true, campaign: { select: costs } } },
    },
  });
  const groups = new Map<string, typeof issues>();
  for (const issue of issues) {
    const key = issue.referenceId + ':' + issue.lot.productId;
    const group = groups.get(key) ?? [];
    group.push(issue);
    groups.set(key, group);
  }
  return (saleId: string, productId: string, skip: number, quantity: number) => {
    const result: Array<{ lotId: string; quantity: number; campaign: Costs | null }> = [];
    for (const issue of groups.get(saleId + ':' + productId) ?? []) {
      const available = -issue.quantity;
      const take = Math.min(quantity, Math.max(0, available - skip));
      skip = Math.max(0, skip - available);
      if (take) result.push({ lotId: issue.lotId, quantity: take, campaign: issue.lot.campaign });
      quantity -= take;
      if (!quantity) break;
    }
    if (quantity || skip)
      throw new ConflictException({
        code: 'SALE_LOT_MISMATCH',
        message: 'Số lượng không khớp lô xuất bán. Vui lòng kiểm tra giao dịch gốc.',
      });
    return result;
  };
}
