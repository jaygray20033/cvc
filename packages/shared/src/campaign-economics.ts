// P4.30 — per-campaign economics (D4, decided 2026-11-30).
// All parameters come from the Campaign row; there are no fixed 20/10/10
// constants from the demo. VND only (D4): amounts are integer VND, rates are
// numbers with at most 4 decimals (Prisma Decimal(6,4)).
//
// Split of the expected profit (per unit or scaled):
//   cvcFeeRate        -> CVC service fee, taken off the top (half-up)
//   participantShare  -> pool x participantShareRate (half-up)
//   retailerShare     -> pool x retailerShareRate (half-up)
//   cvcShare          -> profit - participant - retailer
// The CVC share absorbs the rounding remainder and any unallocated pool so
// the three shares always sum to the expected profit (D4 rounding rule).

export const CAMPAIGN_ECONOMICS_DISCLAIMER =
  'Lợi nhuận và các khoản chia chỉ mang tính DỰ KIẾN theo tham số của từng lô, không phải cam kết. ' +
  'Thực tế phụ thuộc giá bán, chi phí phát sinh và tiến độ tiêu thụ. Vui lòng cân nhắc rủi ro trước khi tham gia.';

export interface CampaignEconomicsParams {
  /** Unit buy price (gia von), integer VND. */
  costPrice: number;
  /** Unit retail price, integer VND. */
  retailPrice: number;
  /** Per-unit logistics cost, integer VND. */
  logisticsCost: number;
  /** Per-unit storage cost, integer VND. */
  storageCost: number;
  /** Per-unit other cost, integer VND. */
  otherCost: number;
  /** Share of the remaining profit for participants who sell themselves. */
  participantShareRate: number;
  /** Share of the remaining profit for the retailer when sold on behalf. */
  retailerShareRate: number;
  /** CVC service fee rate taken off the top of the expected profit. */
  cvcFeeRate: number;
}

export interface CampaignUnitEconomics {
  currency: 'VND';
  revenue: number;
  costPrice: number;
  logisticsCost: number;
  storageCost: number;
  otherCost: number;
  totalCost: number;
  expectedProfit: number;
  participantShare: number;
  retailerShare: number;
  cvcShare: number;
}

export interface CampaignEconomicsForAmount extends CampaignUnitEconomics {
  amount: number;
  units: number;
  leftoverAmount: number;
}

export interface CampaignAnalysis {
  currency: 'VND';
  capacity: number;
  totalRevenue: number;
  totalCost: number;
  expectedProfit: number;
  participantShare: number;
  retailerShare: number;
  cvcShare: number;
  disclaimer: string;
}

export class CampaignEconomicsError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'CampaignEconomicsError';
  }
}

const RATE_SCALE = 10000;

function integerAmount(value: number, code: string, label: string): number {
  if (!Number.isFinite(value) || !Number.isSafeInteger(value) || value < 0) {
    throw new CampaignEconomicsError(code, `${label} phải là số nguyên VND không âm.`);
  }
  return value;
}

function rateValue(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new CampaignEconomicsError('INVALID_RATE', `${label} phải nằm trong khoảng [0, 1].`);
  }
  const scaled = Math.round(value * RATE_SCALE);
  if (Math.abs(value * RATE_SCALE - scaled) > 1e-6) {
    throw new CampaignEconomicsError('INVALID_RATE', `${label} tối đa 4 chữ số thập phân.`);
  }
  return scaled;
}

// Half-up on integer VND, done on scaled integers to stay deterministic.
export function roundHalfUpVnd(value: number): number {
  return Math.floor(value + 0.5);
}

function scaledShare(amount: number, rateScaled: number): number {
  return roundHalfUpVnd((amount * rateScaled) / RATE_SCALE);
}

export function validateCampaignEconomicsParams(params: CampaignEconomicsParams): void {
  integerAmount(params.costPrice, 'INVALID_COST', 'Giá vốn');
  integerAmount(params.retailPrice, 'INVALID_RETAIL', 'Giá bán');
  integerAmount(params.logisticsCost, 'INVALID_COST', 'Chi phí logistics');
  integerAmount(params.storageCost, 'INVALID_COST', 'Chi phí kho');
  integerAmount(params.otherCost, 'INVALID_COST', 'Chi phí khác');
  rateValue(params.participantShareRate, 'Tỷ lệ phần người mua hộ');
  rateValue(params.retailerShareRate, 'Tỷ lệ phần bán giùm');
  rateValue(params.cvcFeeRate, 'Tỷ lệ phí CVC');
}

export function campaignUnitEconomics(params: CampaignEconomicsParams): CampaignUnitEconomics {
  validateCampaignEconomicsParams(params);
  const totalCost = params.costPrice + params.logisticsCost + params.storageCost + params.otherCost;
  const expectedProfit = params.retailPrice - totalCost;
  if (expectedProfit < 0) {
    throw new CampaignEconomicsError(
      'PROFIT_NEGATIVE',
      'Giá bán phải lớn hơn tổng chi phí (giá vốn + logistics + kho + khác).',
    );
  }
  const feeScaled = rateValue(params.cvcFeeRate, 'Tỷ lệ phí CVC');
  const pool = expectedProfit - scaledShare(expectedProfit, feeScaled);
  const participant = scaledShare(
    pool,
    rateValue(params.participantShareRate, 'Tỷ lệ phần người mua hộ'),
  );
  const retailer = scaledShare(pool, rateValue(params.retailerShareRate, 'Tỷ lệ phần bán giùm'));
  return {
    currency: 'VND',
    revenue: params.retailPrice,
    costPrice: params.costPrice,
    logisticsCost: params.logisticsCost,
    storageCost: params.storageCost,
    otherCost: params.otherCost,
    totalCost,
    expectedProfit,
    participantShare: participant,
    retailerShare: retailer,
    // Remainder rule (D4): the CVC share absorbs rounding differences and any
    // unallocated pool, so the three shares always sum to expectedProfit.
    cvcShare: expectedProfit - participant - retailer,
  };
}

export function campaignEconomicsForAmount(
  params: CampaignEconomicsParams,
  amount: number,
): CampaignEconomicsForAmount {
  integerAmount(amount, 'INVALID_AMOUNT', 'Số tiền');
  if (amount <= 0) {
    throw new CampaignEconomicsError('INVALID_AMOUNT', 'Số tiền phải lớn hơn 0.');
  }
  const unit = campaignUnitEconomics(params);
  if (unit.costPrice <= 0) {
    throw new CampaignEconomicsError('INVALID_COST', 'Giá vốn phải lớn hơn 0.');
  }
  const units = Math.floor(amount / unit.costPrice);
  if (units <= 0) {
    throw new CampaignEconomicsError(
      'AMOUNT_TOO_SMALL',
      `Số tiền cần ít nhất bằng giá vốn ${unit.costPrice.toLocaleString('vi-VN')} đ để mua 1 đơn vị hàng.`,
    );
  }
  const scale = (source: number): number => source * units;
  return {
    currency: 'VND',
    amount,
    units,
    leftoverAmount: amount - units * unit.costPrice,
    revenue: scale(unit.revenue),
    costPrice: scale(unit.costPrice),
    logisticsCost: scale(unit.logisticsCost),
    storageCost: scale(unit.storageCost),
    otherCost: scale(unit.otherCost),
    totalCost: scale(unit.totalCost),
    expectedProfit: scale(unit.expectedProfit),
    participantShare: scale(unit.participantShare),
    retailerShare: scale(unit.retailerShare),
    cvcShare: scale(unit.cvcShare),
  };
}

export function campaignAnalysis(
  params: CampaignEconomicsParams,
  capacity: number,
): CampaignAnalysis {
  if (!Number.isSafeInteger(capacity) || capacity <= 0) {
    throw new CampaignEconomicsError('INVALID_CAPACITY', 'Sức chứa lô phải là số nguyên dương.');
  }
  const unit = campaignUnitEconomics(params);
  return {
    currency: 'VND',
    capacity,
    totalRevenue: unit.revenue * capacity,
    totalCost: unit.totalCost * capacity,
    expectedProfit: unit.expectedProfit * capacity,
    participantShare: unit.participantShare * capacity,
    retailerShare: unit.retailerShare * capacity,
    cvcShare: unit.cvcShare * capacity,
    disclaimer: CAMPAIGN_ECONOMICS_DISCLAIMER,
  };
}

export interface ReturnMoneyItem {
  quantity: number;
  unitPrice: number;
}

export interface ReturnMoney {
  currency: 'VND';
  units: number;
  goodsValue: number;
  bonusAmount: number;
  // D5: the way-back shipping comes out of this person's payout.
  shippingFee: number;
  refundAmount: number;
}

// P4.36 — the extra bonus (campaign.returnBonusRate, D5) is paid only on the
// value actually handed back, so it is derived from goodsValue, never from the
// size of the lot. shippingFee is subtracted from the same payout, so a payout
// of zero or less is rejected: reject the request instead of paying nothing.
export function returnMoney(
  items: ReturnMoneyItem[],
  bonusRate: number,
  shippingFee = 0,
): ReturnMoney {
  let units = 0;
  let goodsValue = 0;
  for (const item of items) {
    if (!Number.isSafeInteger(item.quantity) || item.quantity <= 0) {
      throw new CampaignEconomicsError(
        'INVALID_QUANTITY',
        'Số lượng hoàn phải là số nguyên dương.',
      );
    }
    integerAmount(item.unitPrice, 'INVALID_UNIT_PRICE', 'Đơn giá hoàn');
    units += item.quantity;
    goodsValue += item.quantity * item.unitPrice;
  }
  if (units === 0) {
    throw new CampaignEconomicsError('NOTHING_TO_RETURN', 'Chưa chọn sản phẩm nào để hoàn.');
  }
  const bonusAmount = scaledShare(goodsValue, rateValue(bonusRate, 'Tỷ lệ hoàn thêm'));
  const fee = integerAmount(shippingFee, 'INVALID_SHIPPING_FEE', 'Phí vận chuyển chiều hoàn');
  const gross = goodsValue + bonusAmount;
  if (fee >= gross) {
    throw new CampaignEconomicsError(
      'SHIPPING_FEE_ABOVE_REFUND',
      'Phí hoàn lớn hơn hoặc bằng tiền hoàn.',
    );
  }
  return {
    currency: 'VND',
    units,
    goodsValue,
    bonusAmount,
    shippingFee: fee,
    refundAmount: gross - fee,
  };
}
