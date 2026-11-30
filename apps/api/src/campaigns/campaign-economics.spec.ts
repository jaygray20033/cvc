import {
  CAMPAIGN_ECONOMICS_DISCLAIMER,
  campaignAnalysis,
  CampaignEconomicsError,
  campaignEconomicsForAmount,
  campaignUnitEconomics,
  roundHalfUpVnd,
} from '@cvc/shared';

// P4.30 — pure economics table tests (D4): per-campaign parameters, VND only,
// half-up rounding with the remainder going to the CVC share.
describe('campaignUnitEconomics (P4.30)', () => {
  const base = {
    costPrice: 112_000,
    retailPrice: 169_000,
    logisticsCost: 2_000,
    storageCost: 500,
    otherCost: 0,
    participantShareRate: 0.1,
    retailerShareRate: 0.1,
    cvcFeeRate: 0.05,
  };

  it('computes the breakdown from campaign parameters', () => {
    const unit = campaignUnitEconomics(base);
    expect(unit.currency).toBe('VND');
    expect(unit.revenue).toBe(169_000);
    expect(unit.totalCost).toBe(114_500);
    expect(unit.expectedProfit).toBe(54_500);
    // fee 2725 -> pool 51775 -> 10% each, half-up on 5177.5 = 5178.
    expect(unit.participantShare).toBe(5_178);
    expect(unit.retailerShare).toBe(5_178);
    // Remainder rule: CVC absorbs the difference and always sums up.
    expect(unit.cvcShare).toBe(54_500 - 5_178 - 5_178);
    expect(unit.participantShare + unit.retailerShare + unit.cvcShare).toBe(unit.expectedProfit);
  });

  it('gives different results for different campaign parameters', () => {
    const generous = campaignUnitEconomics({
      ...base,
      retailPrice: 180_000,
      participantShareRate: 0.2,
      retailerShareRate: 0.1,
      cvcFeeRate: 0,
    });
    // profit 65500, no fee -> pool 65500 -> 20% = 13100, 10% = 6550.
    expect(generous.expectedProfit).toBe(65_500);
    expect(generous.participantShare).toBe(13_100);
    expect(generous.retailerShare).toBe(6_550);
    expect(generous.cvcShare).toBe(45_850);
  });

  it('keeps the three shares summed to profit under heavy rounding', () => {
    const unit = campaignUnitEconomics({
      ...base,
      retailPrice: 114_501,
      participantShareRate: 0.3333,
      retailerShareRate: 0.3333,
      cvcFeeRate: 0.0001,
    });
    expect(unit.expectedProfit).toBe(1);
    expect(unit.participantShare + unit.retailerShare + unit.cvcShare).toBe(unit.expectedProfit);
    expect(unit.participantShare).toBeGreaterThanOrEqual(0);
    expect(unit.retailerShare).toBeGreaterThanOrEqual(0);
    expect(unit.cvcShare).toBeGreaterThanOrEqual(0);
  });

  it('rounds half-up, not banker rounding', () => {
    expect(roundHalfUpVnd(2.5)).toBe(3);
    expect(roundHalfUpVnd(5177.5)).toBe(5178);
  });

  it('rejects a retail price below total cost', () => {
    expect(() => campaignUnitEconomics({ ...base, retailPrice: 114_499 })).toThrow(
      CampaignEconomicsError,
    );
    expect(() => campaignUnitEconomics({ ...base, retailPrice: 114_499 })).toThrow(
      expect.objectContaining({ code: 'PROFIT_NEGATIVE' }),
    );
  });

  it('rejects bad money amounts and rates', () => {
    expect(() => campaignUnitEconomics({ ...base, costPrice: 112_000.5 })).toThrow(
      expect.objectContaining({ code: 'INVALID_COST' }),
    );
    expect(() => campaignUnitEconomics({ ...base, participantShareRate: 1.5 })).toThrow(
      expect.objectContaining({ code: 'INVALID_RATE' }),
    );
    expect(() => campaignUnitEconomics({ ...base, retailerShareRate: 0.12345 })).toThrow(
      expect.objectContaining({ code: 'INVALID_RATE' }),
    );
  });
});

describe('campaignEconomicsForAmount (P4.30)', () => {
  const base = {
    costPrice: 112_000,
    retailPrice: 169_000,
    logisticsCost: 2_000,
    storageCost: 500,
    otherCost: 0,
    participantShareRate: 0.1,
    retailerShareRate: 0.1,
    cvcFeeRate: 0.05,
  };

  it('scales the unit breakdown by whole purchasable units', () => {
    const result = campaignEconomicsForAmount(base, 560_000);
    expect(result.units).toBe(5);
    expect(result.leftoverAmount).toBe(0);
    expect(result.expectedProfit).toBe(54_500 * 5);
    expect(result.participantShare).toBe(5_178 * 5);
  });

  it('keeps the leftover amount when the amount is not a multiple', () => {
    const result = campaignEconomicsForAmount(base, 500_000);
    expect(result.units).toBe(4);
    expect(result.leftoverAmount).toBe(52_000);
  });

  it('rejects an amount below one unit', () => {
    expect(() => campaignEconomicsForAmount(base, 100_000)).toThrow(
      expect.objectContaining({ code: 'AMOUNT_TOO_SMALL' }),
    );
    expect(() => campaignEconomicsForAmount(base, 0)).toThrow(
      expect.objectContaining({ code: 'INVALID_AMOUNT' }),
    );
  });
});

describe('campaignAnalysis (P4.30)', () => {
  const base = {
    costPrice: 100_000,
    retailPrice: 120_000,
    logisticsCost: 0,
    storageCost: 0,
    otherCost: 0,
    participantShareRate: 0.2,
    retailerShareRate: 0.1,
    cvcFeeRate: 0.1,
  };

  it('scales unit economics to the whole lot', () => {
    const analysis = campaignAnalysis(base, 4_000);
    expect(analysis.capacity).toBe(4_000);
    expect(analysis.totalRevenue).toBe(480_000_000);
    expect(analysis.totalCost).toBe(400_000_000);
    expect(analysis.expectedProfit).toBe(80_000_000);
    expect(analysis.participantShare + analysis.retailerShare + analysis.cvcShare).toBe(
      analysis.expectedProfit,
    );
    expect(analysis.disclaimer).toBe(CAMPAIGN_ECONOMICS_DISCLAIMER);
    expect(analysis.disclaimer).toContain('DỰ KIẾN');
    expect(analysis.disclaimer).not.toMatch(/cam kết lợi nhuận|đảm bảo/);
  });

  it('rejects an invalid capacity', () => {
    expect(() => campaignAnalysis(base, 0)).toThrow(
      expect.objectContaining({ code: 'INVALID_CAPACITY' }),
    );
  });
});
