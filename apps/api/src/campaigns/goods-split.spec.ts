import {
  shareProportionally,
  splitByWeights,
  splitGoodsForParticipants,
  splitLotGoods,
} from '@cvc/shared';

// P4.35 — pure goods split: share + CVC reserve must always equal inbound stock.
function total(split: { allocated: number; reserve: number }) {
  return split.allocated + split.reserve;
}

describe('splitByWeights (P4.35)', () => {
  it('splits evenly when inbound equals paid units', () => {
    expect(splitByWeights(10, [4, 3, 3])).toEqual({ quantities: [4, 3, 3], reserve: 0 });
  });

  it('keeps over-delivery in the reserve instead of spreading it', () => {
    expect(splitByWeights(12, [4, 3, 3])).toEqual({ quantities: [4, 3, 3], reserve: 2 });
    expect(splitByWeights(20, [7])).toEqual({ quantities: [7], reserve: 13 });
  });

  it('uses the largest remainder when inbound is short', () => {
    // 7 units across 3/2/2 (=100%): 2.1 / 1.4 / 1.4 -> 3 / 2 / 2.
    expect(splitByWeights(7, [3, 2, 2])).toEqual({ quantities: [3, 2, 2], reserve: 0 });
    // 5 across 2/2/1: 2.0 / 2.0 / 1.0 exact.
    expect(splitByWeights(5, [2, 2, 1])).toEqual({ quantities: [2, 2, 1], reserve: 0 });
    // 4 across 3/1: 3 / 1.
    expect(splitByWeights(4, [3, 1])).toEqual({ quantities: [3, 1], reserve: 0 });
    // 3 across 2/2: 1.5 each, remainder tie -> bigger weight first, then order.
    expect(splitByWeights(3, [2, 2])).toEqual({ quantities: [2, 1], reserve: 0 });
  });

  it('never rounds a participant above their entitlement', () => {
    for (let inbound = 0; inbound <= 30; inbound += 1) {
      for (const weights of [[1, 1, 1], [5, 1], [2, 3, 4], [7], [0, 3, 0]]) {
        const paid = weights.reduce((s, w) => s + w, 0);
        const { quantities, reserve } = splitByWeights(inbound, weights);
        expect(quantities.reduce((s, q) => s + q, 0) + Math.max(reserve, 0)).toBe(inbound);
        expect(quantities.every((q, i) => q <= weights[i])).toBe(true);
        expect(quantities.every((q) => q >= 0)).toBe(true);
        if (inbound >= paid) expect(quantities).toEqual(weights);
      }
    }
  });

  it('gives nothing to zero-weight participants', () => {
    expect(splitByWeights(3, [0, 2, 1])).toEqual({ quantities: [0, 2, 1], reserve: 0 });
    expect(splitByWeights(1, [0, 1])).toEqual({ quantities: [0, 1], reserve: 0 });
    // No participant paid anything: all stock stays with CVC.
    expect(splitByWeights(6, [0, 0])).toEqual({ quantities: [0, 0], reserve: 6 });
  });

  it('rejects fractional or negative numbers', () => {
    expect(() => splitByWeights(1.5, [1])).toThrow(/inbound/);
    expect(() => splitByWeights(-1, [1])).toThrow(/inbound/);
    expect(() => splitByWeights(2, [1.5])).toThrow(/weight/);
    expect(() => splitByWeights(2, [-1])).toThrow(/weight/);
  });
});

describe('shareProportionally (P4.35)', () => {
  it('splits a plan into whole shares that add back up', () => {
    expect(shareProportionally(40, [10, 6, 4])).toEqual([20, 12, 8]);
    expect(shareProportionally(20, [10, 6, 4])).toEqual([10, 6, 4]);
    expect(shareProportionally(10, [1, 1, 1])).toEqual([4, 3, 3]);
    expect(shareProportionally(0, [1, 2])).toEqual([0, 0]);
    // Nothing was paid for: no share, but the total is not invented either.
    expect(shareProportionally(10, [0, 0])).toEqual([0, 0]);
  });

  it('keeps the sum exact for any total', () => {
    for (let total = 0; total <= 25; total += 1) {
      for (const weights of [[1, 1, 1], [7, 3], [2, 5, 9], [1]]) {
        const sum = weights.reduce((a, b) => a + b, 0);
        const shares = shareProportionally(total, weights);
        expect(shares.reduce((a, b) => a + b, 0)).toBe(sum === 0 ? 0 : total);
      }
    }
  });

  it('rejects fractional or negative numbers', () => {
    expect(() => shareProportionally(1.5, [1])).toThrow(/total/);
    expect(() => shareProportionally(2, [-1])).toThrow(/weight/);
  });
});

describe('splitGoodsForParticipants (P4.35)', () => {
  const players = [
    { participationId: 'p1', unitsBought: 10 },
    { participationId: 'p2', unitsBought: 6 },
    { participationId: 'p3', unitsBought: 4 },
  ];

  it('reports entitlement, shortfall and reserve per participant', () => {
    const split = splitGoodsForParticipants(20, players);
    expect(split.paidUnits).toBe(20);
    expect(split.reserve).toBe(0);
    expect(split.shares.map((s) => s.quantity)).toEqual([10, 6, 4]);
    expect(split.shares.every((s) => s.shortfall === 0)).toBe(true);
  });

  it('conserves goods on shortage: sum(shares) + reserve == inbound', () => {
    for (const inbound of [0, 1, 2, 7, 13, 19, 20, 25, 99]) {
      const split = splitGoodsForParticipants(inbound, players);
      expect(total(split)).toBe(inbound);
      expect(split.allocated).toBe(Math.min(inbound, 20));
      expect(split.reserve).toBe(Math.max(inbound - 20, 0));
      for (const share of split.shares) {
        expect(share.quantity + share.shortfall).toBe(share.unitsBought);
        expect(share.quantity).toBeLessThanOrEqual(share.unitsBought);
      }
    }
  });

  it('splits odd units deterministically by largest remainder', () => {
    const first = splitGoodsForParticipants(19, players);
    const second = splitGoodsForParticipants(19, players);
    expect(first).toEqual(second);
    expect(first.allocated).toBe(19);
    // 9.5 / 5.7 / 3.8 -> 9 / 5 / 3, the two spare units go to the biggest
    // remainders (p3 0.8 then p2 0.7), so nobody is rounded above entitlement.
    expect(first.shares.map((s) => s.quantity)).toEqual([9, 6, 4]);
    expect(first.shares.map((s) => s.shortfall)).toEqual([1, 0, 0]);
  });

  it('keeps every unit in the reserve when nobody paid', () => {
    const split = splitGoodsForParticipants(8, []);
    expect(split.shares).toEqual([]);
    expect(split.reserve).toBe(8);
    expect(split.allocated).toBe(0);
  });

  it('rejects duplicate participants and bad counts', () => {
    expect(() =>
      splitGoodsForParticipants(5, [
        { participationId: 'p1', unitsBought: 2 },
        { participationId: 'p1', unitsBought: 3 },
      ]),
    ).toThrow(/Trùng lượt tham gia/);
    expect(() =>
      splitGoodsForParticipants(5, [{ participationId: 'p1', unitsBought: 1.5 }]),
    ).toThrow(/unitsBought\(p1\)/);
    expect(() => splitGoodsForParticipants(-1, players)).toThrow(/inbound/);
  });
});

describe('splitLotGoods (P4.35)', () => {
  // One lot unit = 2 of A + 1 of B; capacity 20 units split 10/6/4.
  const buyers = [
    { participationId: 'p1', unitsBought: 10 },
    { participationId: 'p2', unitsBought: 6 },
    { participationId: 'p3', unitsBought: 4 },
  ];
  const plan = [
    { productId: 'A', plannedQty: 40 },
    { productId: 'B', plannedQty: 20 },
  ];

  function lot(
    inboundA: number,
    inboundB: number,
    extra: Array<{ productId: string; inboundQty: number }> = [],
  ) {
    return splitLotGoods(
      [
        { ...plan[0], inboundQty: inboundA },
        { ...plan[1], inboundQty: inboundB },
        ...extra.map((row) => ({
          productId: row.productId,
          plannedQty: 0,
          inboundQty: row.inboundQty,
        })),
      ],
      buyers,
    );
  }

  it('hands out the planned mix when stock arrives in full', () => {
    const split = lot(40, 20);
    expect(split.products[0].shares.map((s) => s.quantity)).toEqual([20, 12, 8]);
    expect(split.products[1].shares.map((s) => s.quantity)).toEqual([10, 6, 4]);
    expect(split.reserveTotal).toBe(0);
    expect(split.allocatedTotal).toBe(60);
    expect(split.byParticipant.map((p) => p.total)).toEqual([30, 18, 12]);
  });

  it('keeps over-delivery as CVC reserve instead of giving it away', () => {
    const split = lot(90, 20);
    expect(split.products[0].shares.map((s) => s.quantity)).toEqual([20, 12, 8]);
    expect(split.products[0].reserve).toBe(50);
    expect(split.allocatedTotal + split.reserveTotal).toBe(split.inboundTotal);
  });

  it('prorates a shortage and never leaves stock unaccounted', () => {
    const split = lot(7, 1);
    // caps 20/12/8 (=40) over inbound 7 -> 3.5/2.1/1.4 -> 4/2/1;
    // B caps 10/6/4 over inbound 1 -> the biggest remainder takes the single unit.
    expect(split.products[0].shares.map((s) => s.quantity)).toEqual([4, 2, 1]);
    expect(split.products[0].reserve).toBe(0);
    expect(split.products[1].shares.map((s) => s.quantity)).toEqual([1, 0, 0]);
    expect(split.allocatedTotal + split.reserveTotal).toBe(split.inboundTotal);
  });

  it('reserves goods that no participant paid for', () => {
    const split = lot(40, 20, [{ productId: 'C', inboundQty: 5 }]);
    const c = split.products[2];
    expect(c.shares.every((s) => s.quantity === 0)).toBe(true);
    expect(c.reserve).toBe(5);
    expect(split.allocatedTotal + split.reserveTotal).toBe(split.inboundTotal);
  });

  it('conserves every unit for any inbound mix', () => {
    for (const inboundA of [0, 1, 5, 13, 39, 40, 61]) {
      for (const inboundB of [0, 1, 7, 20, 44]) {
        for (const crowd of [buyers, [], [{ participationId: 'solo', unitsBought: 1 }]]) {
          const split = splitLotGoods(
            [
              { productId: 'A', plannedQty: 40, inboundQty: inboundA },
              { productId: 'B', plannedQty: 20, inboundQty: inboundB },
            ],
            crowd,
          );
          for (const product of split.products) {
            expect(product.allocated + product.reserve).toBe(product.inboundQty);
            for (const share of product.shares) {
              expect(share.quantity).toBeGreaterThanOrEqual(0);
            }
          }
          expect(split.allocatedTotal + split.reserveTotal).toBe(split.inboundTotal);
          expect(split.byParticipant.reduce((s, p) => s + p.total, 0)).toBe(split.allocatedTotal);
        }
      }
    }
  });

  it('rejects duplicate products and bad counts', () => {
    expect(() =>
      splitLotGoods(
        [
          { productId: 'A', plannedQty: 1, inboundQty: 1 },
          { productId: 'A', plannedQty: 2, inboundQty: 2 },
        ],
        buyers,
      ),
    ).toThrow(/Trùng mặt hàng/);
    expect(() =>
      splitLotGoods([{ productId: 'A', plannedQty: -1, inboundQty: 2 }], buyers),
    ).toThrow(/plannedQty\(A\)/);
    expect(() =>
      splitLotGoods([{ productId: 'A', plannedQty: 2, inboundQty: 1.5 }], buyers),
    ).toThrow(/inboundQty\(A\)/);
  });
});
