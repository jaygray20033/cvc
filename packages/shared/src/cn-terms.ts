export const CN_PAYMENT_MODES = ['PREPAID', 'DEPOSIT', 'DEFERRED', 'OTHER', 'UNCONFIRMED'] as const;
export const CN_BALANCE_TIMINGS = [
  'BEFORE_SHIPMENT',
  'AFTER_INSPECTION',
  'AFTER_RECEIPT',
  'AS_AGREED',
] as const;
type Timing = (typeof CN_BALANCE_TIMINGS)[number];

export type CnPaymentDraft = {
  mode: (typeof CN_PAYMENT_MODES)[number] | '';
  depositPercent?: string;
  balanceTiming?: Timing;
  creditDays?: string;
  description?: string;
  note?: string;
};

export type CnPreliminaryPayment = { note?: string } & (
  | { mode: 'PREPAID' | 'UNCONFIRMED' }
  | { mode: 'DEPOSIT'; depositPercent: string; balanceTiming: Timing }
  | { mode: 'DEFERRED'; creditDays: number }
  | { mode: 'OTHER'; description: string }
);

// Keep the decimal scale of the entered percentage during subtraction.
export function balancePercent(percent: string): string | null {
  if (!/^\d{1,2}(?:\.\d{1,4})?$/.test(percent)) return null;
  const [whole, decimals = ''] = percent.split('.');
  const value = BigInt(whole + decimals.padEnd(4, '0'));
  if (!value) return null;
  const rest = 1000000n - value;
  const fraction = String(rest % 10000n)
    .padStart(4, '0')
    .replace(/0+$/, '');
  return String(rest / 10000n) + (fraction ? '.' + fraction : '');
}

export function normalizeCnPayment(draft?: CnPaymentDraft): CnPreliminaryPayment | null {
  if (!draft?.mode || (draft.note?.trim().length ?? 0) > 500) return null;
  const { mode, balanceTiming } = draft;
  const note = draft.note?.trim() || undefined;
  switch (mode) {
    case 'PREPAID':
    case 'UNCONFIRMED':
      return { mode, note };
    case 'DEPOSIT': {
      const depositPercent = draft.depositPercent?.trim().replace(',', '.') ?? '';
      return balanceTiming &&
        CN_BALANCE_TIMINGS.includes(balanceTiming) &&
        balancePercent(depositPercent)
        ? { mode, depositPercent, balanceTiming, note }
        : null;
    }
    case 'DEFERRED': {
      const creditDays = Number(draft.creditDays);
      return /^\d+$/.test(draft.creditDays ?? '') &&
        Number.isSafeInteger(creditDays) &&
        creditDays > 0
        ? { mode, creditDays, note }
        : null;
    }
    case 'OTHER': {
      const description = draft.description?.trim();
      return description && description.length <= 500 ? { mode, description, note } : null;
    }
    default:
      return null;
  }
}
