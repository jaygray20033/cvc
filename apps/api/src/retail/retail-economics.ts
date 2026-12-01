import {
  type CampaignEconomicsParams,
  type CampaignUnitEconomics,
  campaignUnitEconomics,
} from '@cvc/shared';

// P4.39/P4.40 — the retailer side of a lot reuses the D4 per-lot parameters.
// Nothing here is hard-coded: the earning comes from campaignUnitEconomics()
// and the deposit from the campaign's depositRate (or the retail fallback for
// CVC-owned listings that have no campaign).

export interface RetailEconomicsSource {
  costPrice: number;
  retailPrice: number;
  logisticsCost?: number | null;
  storageCost?: number | null;
  otherCost?: number | null;
  participantShareRate: number;
  retailerShareRate: number;
  cvcFeeRate: number;
}

export interface RetailDepositTerms {
  rate: number;
  base: number;
  amount: number;
  required: boolean;
}

// Returns null when the lot parameters are invalid (e.g. retail price below
// cost): the listing then falls back to the stored snapshot instead of failing
// the whole catalog request.
export function retailUnitEconomics(
  source: RetailEconomicsSource | null | undefined,
): CampaignUnitEconomics | null {
  if (!source) return null;
  const params: CampaignEconomicsParams = {
    costPrice: source.costPrice,
    retailPrice: source.retailPrice,
    logisticsCost: source.logisticsCost ?? 0,
    storageCost: source.storageCost ?? 0,
    otherCost: source.otherCost ?? 0,
    participantShareRate: source.participantShareRate,
    retailerShareRate: source.retailerShareRate,
    cvcFeeRate: source.cvcFeeRate,
  };
  try {
    return campaignUnitEconomics(params);
  } catch {
    return null;
  }
}

// The expected per-unit cut of the store that sells on behalf. Live lot
// parameters win over the snapshot saved on the listing row.
export function retailerUnitEarning(
  source: RetailEconomicsSource | null | undefined,
  fallback = 0,
): number {
  const unit = retailUnitEconomics(source);
  if (unit) return unit.retailerShare;
  const safe = Number.isFinite(fallback) ? Math.round(fallback) : 0;
  return safe > 0 ? safe : 0;
}

// Half-up VND on a non-negative base. The service stores the result in
// Decimal(18,2) but VND is integer in this domain.
export function retailDepositTerms(input: {
  base: number;
  quantity: number;
  rate: number;
}): RetailDepositTerms {
  const rate = Number.isFinite(input.rate) ? Math.min(1, Math.max(0, input.rate)) : 0;
  const base = Number.isFinite(input.base) ? Math.max(0, input.base) : 0;
  const quantity = Number.isFinite(input.quantity) ? Math.max(0, Math.floor(input.quantity)) : 0;
  const amount = Math.round(base * quantity * rate);
  return { rate, base, amount, required: amount > 0 };
}
