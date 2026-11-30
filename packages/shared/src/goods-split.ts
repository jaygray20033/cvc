// P4.35 — split inbound goods across participants by unitsBought (mua hộ).
// Pure so the conservation rule (everyone's share + CVC reserve == inbound) can
// be tested without a database.

export interface GoodsParticipantWeight {
  participationId: string;
  unitsBought: number;
}

export interface GoodsShare {
  participationId: string;
  unitsBought: number;
  /** Units handed to this participant, never more than unitsBought. */
  quantity: number;
  /** unitsBought - quantity: what inbound was short of. */
  shortfall: number;
}

export interface GoodsSplit {
  inbound: number;
  paidUnits: number;
  shares: GoodsShare[];
  /** Over-delivery kept for CVC instead of being spread across participants. */
  reserve: number;
  allocated: number;
}

const INT_ERROR = 'Số lượng phải là số nguyên không âm.';

function assertCount(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${label}: ${INT_ERROR}`);
  }
}

// Whole-unit proportional split (largest remainder, no rounding of a unit).
// Zero-weight participants get nothing, so shares always sum to min(inbound, total).
export function splitByWeights(
  inbound: number,
  weights: readonly number[],
): { quantities: number[]; reserve: number } {
  assertCount(inbound, 'inbound');
  for (const weight of weights) assertCount(weight, 'weight');
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (total === 0) return { quantities: weights.map(() => 0), reserve: inbound };
  if (inbound >= total) {
    return { quantities: [...weights], reserve: inbound - total };
  }
  const quantities = weights.map((weight) => Math.floor((inbound * weight) / total));
  const remainders = weights.map((weight, index) => ({
    index,
    weight,
    remainder: inbound * weight - quantities[index] * total,
  }));
  let leftover = inbound - quantities.reduce((sum, quantity) => sum + quantity, 0);
  const ranked = remainders
    .filter((row) => row.weight > 0 && quantities[row.index] < row.weight)
    .sort((a, b) => b.remainder - a.remainder || b.weight - a.weight || a.index - b.index);
  for (const row of ranked) {
    if (leftover <= 0) break;
    quantities[row.index] += 1;
    leftover -= 1;
  }
  // Fewer eligible rows than leftover can only happen with zero weights.
  return { quantities, reserve: inbound - quantities.reduce((sum, q) => sum + q, 0) };
}

export function splitGoodsForParticipants(
  inbound: number,
  participants: readonly GoodsParticipantWeight[],
): GoodsSplit {
  const ids = new Set<string>();
  for (const row of participants) {
    assertCount(row.unitsBought, `unitsBought(${row.participationId})`);
    if (ids.has(row.participationId)) {
      throw new Error(`Trùng lượt tham gia ${row.participationId} khi chia hàng.`);
    }
    ids.add(row.participationId);
  }
  const { quantities, reserve } = splitByWeights(
    inbound,
    participants.map((row) => row.unitsBought),
  );
  const shares = participants.map((row, index) => ({
    participationId: row.participationId,
    unitsBought: row.unitsBought,
    quantity: quantities[index],
    shortfall: row.unitsBought - quantities[index],
  }));
  return {
    inbound,
    paidUnits: participants.reduce((sum, row) => sum + row.unitsBought, 0),
    shares,
    reserve,
    allocated: shares.reduce((sum, share) => sum + share.quantity, 0),
  };
}

// Largest-remainder share of a whole quantity: sum(result) == total always, so
// it turns a lot plan into per-participant entitlements without losing units.
export function shareProportionally(total: number, weights: readonly number[]): number[] {
  assertCount(total, 'total');
  for (const weight of weights) assertCount(weight, 'weight');
  const sum = weights.reduce((acc, weight) => acc + weight, 0);
  if (sum === 0) return weights.map(() => 0);
  const shares = weights.map((weight) => Math.floor((total * weight) / sum));
  const ranked = weights
    .map((weight, index) => ({
      index,
      weight,
      remainder: total * weight - shares[index] * sum,
    }))
    .sort((a, b) => b.remainder - a.remainder || b.weight - a.weight || a.index - b.index);
  let leftover = total - shares.reduce((acc, share) => acc + share, 0);
  for (const row of ranked) {
    if (leftover <= 0) break;
    shares[row.index] += 1;
    leftover -= 1;
  }
  return shares;
}

// A lot is a package of products: each CampaignLine is planned for the whole
// lot, so a participant's entitlement per product is their slice of the planned
// quantity, and only that slice is handed out from what actually arrived.
export interface GoodsProductPlan {
  productId: string;
  plannedQty: number;
  inboundQty: number;
}

export interface GoodsProductSplit {
  productId: string;
  plannedQty: number;
  inboundQty: number;
  shares: Array<{ participationId: string; quantity: number }>;
  /** Over-delivery or stock nobody paid for: stays with CVC. */
  reserve: number;
  allocated: number;
}

export interface GoodsLotSplit {
  products: GoodsProductSplit[];
  byParticipant: Array<{
    participationId: string;
    quantities: Record<string, number>;
    total: number;
  }>;
  inboundTotal: number;
  allocatedTotal: number;
  reserveTotal: number;
}

export function splitLotGoods(
  products: readonly GoodsProductPlan[],
  participants: readonly GoodsParticipantWeight[],
): GoodsLotSplit {
  const seen = new Set<string>();
  for (const product of products) {
    assertCount(product.plannedQty, `plannedQty(${product.productId})`);
    assertCount(product.inboundQty, `inboundQty(${product.productId})`);
    if (seen.has(product.productId)) {
      throw new Error(`Trùng mặt hàng ${product.productId} khi chia hàng.`);
    }
    seen.add(product.productId);
  }
  const units = participants.map((row) => row.unitsBought);
  const byParticipant = new Map(
    participants.map((row) => [
      row.participationId,
      { quantities: {} as Record<string, number>, total: 0 },
    ]),
  );
  const rows: GoodsProductSplit[] = products.map((product) => {
    const caps = shareProportionally(product.plannedQty, units);
    const { quantities, reserve } = splitByWeights(product.inboundQty, caps);
    const shares = participants.map((row, index) => {
      const slot = byParticipant.get(row.participationId);
      if (slot) {
        slot.quantities[product.productId] = quantities[index];
        slot.total += quantities[index];
      }
      return { participationId: row.participationId, quantity: quantities[index] };
    });
    return {
      productId: product.productId,
      plannedQty: product.plannedQty,
      inboundQty: product.inboundQty,
      shares,
      reserve,
      allocated: shares.reduce((sum, share) => sum + share.quantity, 0),
    };
  });
  return {
    products: rows,
    byParticipant: participants.map((row) => ({
      participationId: row.participationId,
      quantities: byParticipant.get(row.participationId)?.quantities ?? {},
      total: byParticipant.get(row.participationId)?.total ?? 0,
    })),
    inboundTotal: rows.reduce((sum, row) => sum + row.inboundQty, 0),
    allocatedTotal: rows.reduce((sum, row) => sum + row.allocated, 0),
    reserveTotal: rows.reduce((sum, row) => sum + row.reserve, 0),
  };
}
