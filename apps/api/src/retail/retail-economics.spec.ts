import { campaignUnitEconomics } from '@cvc/shared';

import {
  retailDepositTerms,
  type RetailEconomicsSource,
  retailerUnitEarning,
  retailUnitEconomics,
} from './retail-economics';

// P4.39 — the retailer earning must come from the lot's D4 parameters, never
// from a fixed constant. The lot below mirrors the seeded campaign economics.
const lot = {
  costPrice: 100_000,
  retailPrice: 120_000,
  logisticsCost: 0,
  storageCost: 0,
  otherCost: 0,
  participantShareRate: 0.2,
  retailerShareRate: 0.1,
  cvcFeeRate: 0.1,
} satisfies RetailEconomicsSource;

describe('retail economics (P4.39)', () => {
  it('derives the per-unit earning from the lot parameters', () => {
    // profit 20.000; CVC fee 10% -> pool 18.000; retailer 10% of pool = 1.800.
    expect(campaignUnitEconomics(lot).retailerShare).toBe(1_800);
    expect(retailerUnitEarning(lot)).toBe(1_800);
    expect(retailUnitEconomics(lot)).toMatchObject({
      currency: 'VND',
      expectedProfit: 20_000,
      retailerShare: 1_800,
      participantShare: 3_600,
      cvcShare: 14_600,
    });
  });

  it('follows a changed retailer share rate instead of a fixed number', () => {
    const changed = { ...lot, retailerShareRate: 0.25 };
    expect(retailerUnitEarning(changed)).toBe(4_500);
  });

  it('falls back to the stored snapshot when the lot parameters are invalid', () => {
    const invalid = { ...lot, retailPrice: 90_000 };
    expect(retailUnitEconomics(invalid)).toBeNull();
    expect(retailerUnitEarning(invalid, 2_500)).toBe(2_500);
    expect(retailerUnitEarning(null, 2_500.4)).toBe(2_500);
    expect(retailerUnitEarning(null, -10)).toBe(0);
  });

  it('computes the deposit from base x quantity x rate, half-up VND', () => {
    expect(retailDepositTerms({ base: 100_000, quantity: 5, rate: 0.3 })).toEqual({
      rate: 0.3,
      base: 100_000,
      amount: 150_000,
      required: true,
    });
    // 100.000 x 3 x 0.3333 = 99.990 -> integer VND.
    expect(retailDepositTerms({ base: 100_000, quantity: 3, rate: 0.3333 }).amount).toBe(99_990);
  });

  it('has no deposit when the rate is zero and clamps bad input', () => {
    expect(retailDepositTerms({ base: 100_000, quantity: 2, rate: 0 })).toMatchObject({
      amount: 0,
      required: false,
    });
    expect(retailDepositTerms({ base: 100_000, quantity: 2, rate: 1.5 }).rate).toBe(1);
    expect(retailDepositTerms({ base: 100_000, quantity: 2, rate: -1 }).rate).toBe(0);
    expect(retailDepositTerms({ base: -5, quantity: 2, rate: 0.5 }).amount).toBe(0);
    expect(retailDepositTerms({ base: 100_000, quantity: 2.9, rate: 0.5 }).amount).toBe(100_000);
  });
});
