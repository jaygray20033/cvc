import {
  CampaignEconomicsError,
  isReturnState,
  isReturnTerminal,
  nextReturnState,
  RETURN_ACTORS,
  RETURN_FLOW_ORDER,
  RETURN_STATE_LABELS,
  RETURN_STATES,
  RETURN_TRANSITIONS,
  type ReturnActorRole,
  returnMoney,
  returnNext,
  returnProgress,
  type ReturnSnapshot,
  type ReturnStateCode,
  returnTransition,
} from '@cvc/shared';

// P4.36 — the return funnel (pure, no DB).

type Outcome = { ok: boolean; code: string };

// A legal move has no refusal code, so report it as "OK".
function move(
  from: ReturnStateCode,
  to: ReturnStateCode,
  role: ReturnActorRole,
  extra = {},
): Outcome {
  const result = returnTransition({ state: from, ...extra } satisfies ReturnSnapshot, to, { role });
  return { ok: result.ok, code: result.ok ? 'OK' : result.code };
}

const ROLES: ReturnActorRole[] = ['owner', 'admin', 'sales', 'system'];
const PAID = { hasInspectionNote: true, refundAmount: 1_030_000, hasPayoutProof: true };

// The error carries a machine code, so assert that instead of the text.
function moneyCode(items: Array<{ quantity: number; unitPrice: number }>, rate: number): string {
  try {
    returnMoney(items, rate);
    return 'OK';
  } catch (error) {
    return (error as CampaignEconomicsError).code;
  }
}

describe('return state machine (P4.36)', () => {
  it('lists the funnel with Vietnamese labels', () => {
    expect(RETURN_FLOW_ORDER).toEqual([
      'ELIGIBLE',
      'REQUESTED',
      'INSPECTING',
      'APPROVED',
      'REFUNDED',
    ]);
    for (const state of RETURN_STATES) {
      expect(RETURN_STATE_LABELS[state]).toBeTruthy();
      expect(isReturnState(state)).toBe(true);
    }
    expect(isReturnState('REFUND_PENDING')).toBe(false);
    expect(isReturnState(undefined)).toBe(false);
  });

  it('walks the funnel one step at a time', () => {
    const stops = [RETURN_STATE_LABELS.ELIGIBLE];
    for (let i = 1; i < RETURN_FLOW_ORDER.length; i += 1) {
      const from = RETURN_FLOW_ORDER[i - 1];
      const to = RETURN_FLOW_ORDER[i];
      const role: ReturnActorRole = to === 'REQUESTED' ? 'owner' : 'admin';
      expect(move(from, to, role, PAID).ok).toBe(true);
      expect(nextReturnState(from)).toBe(to);
      stops.push(RETURN_STATE_LABELS[to]);
    }
    expect(stops).toEqual([
      'Đủ điều kiện',
      'Đã yêu cầu',
      'Đang kiểm hàng',
      'Đã duyệt',
      'Đã hoàn tiền',
    ]);
    expect(nextReturnState('REFUNDED')).toBeNull();
  });

  it('matches the full (from, to, actor) matrix', () => {
    for (const from of RETURN_STATES) {
      for (const to of RETURN_STATES) {
        const allowed = RETURN_ACTORS[from]?.[to] ?? [];
        for (const role of ROLES) {
          const result = move(from, to, role, PAID);
          if (!RETURN_TRANSITIONS[from].includes(to)) {
            expect(result).toMatchObject({ ok: false, code: 'INVALID_TRANSITION' });
          } else if (!allowed.includes(role)) {
            expect(result).toMatchObject({ ok: false, code: 'FORBIDDEN' });
          } else {
            expect(result).toMatchObject({ ok: true, code: 'OK' });
          }
        }
      }
    }
    // Money can only be printed from APPROVED, and the end states are closed.
    expect(RETURN_STATES.filter((s) => isReturnTerminal(s))).toEqual([
      'REFUNDED',
      'REJECTED',
      'CANCELLED',
    ]);
    expect(RETURN_TRANSITIONS.REQUESTED).not.toContain('REFUNDED');
    expect(RETURN_TRANSITIONS.ELIGIBLE).not.toContain('APPROVED');
  });

  it('gates the steps that carry money', () => {
    expect(move('INSPECTING', 'APPROVED', 'admin').code).toBe('INSPECTION_NOTE_REQUIRED');
    expect(move('INSPECTING', 'APPROVED', 'admin', { hasInspectionNote: true }).code).toBe(
      'REFUND_AMOUNT_REQUIRED',
    );
    expect(
      move('INSPECTING', 'APPROVED', 'admin', { hasInspectionNote: true, refundAmount: 0 }).code,
    ).toBe('REFUND_AMOUNT_REQUIRED');
    expect(move('INSPECTING', 'REJECTED', 'admin').code).toBe('INSPECTION_NOTE_REQUIRED');
    expect(move('APPROVED', 'REFUNDED', 'admin', PAID).ok).toBe(true);
    expect(move('APPROVED', 'REFUNDED', 'admin', { ...PAID, hasPayoutProof: false }).code).toBe(
      'PAYOUT_PROOF_REQUIRED',
    );
  });

  it('keeps staff out of the owner-only and admin-only steps', () => {
    expect(move('INSPECTING', 'APPROVED', 'sales', PAID).code).toBe('FORBIDDEN');
    expect(move('APPROVED', 'REFUNDED', 'system', PAID).ok).toBe(true);
    expect(move('REQUESTED', 'CANCELLED', 'owner').ok).toBe(true);
    expect(move('INSPECTING', 'CANCELLED', 'owner').code).toBe('INVALID_TRANSITION');
    expect(move('REFUNDED', 'CANCELLED', 'admin').code).toBe('INVALID_TRANSITION');
  });

  it('returnNext only advances one step and stops at the end', () => {
    const started = returnNext({ state: 'REQUESTED' }, { role: 'admin' });
    expect(started).toMatchObject({ ok: true, to: 'INSPECTING' });
    const blocked = returnNext({ state: 'INSPECTING' }, { role: 'sales' });
    expect(blocked).toMatchObject({ ok: false, to: null, code: 'FORBIDDEN' });
    const done = returnNext({ state: 'REFUNDED' }, { role: 'admin' });
    expect(done).toMatchObject({ ok: false, to: null, code: 'INVALID_TRANSITION' });
    // An exit state has no funnel step, so pump must not invent one.
    expect(returnNext({ state: 'REJECTED' }, { role: 'admin' }).to).toBeNull();
    expect(returnProgress('REFUNDED')).toMatchObject({ index: 4, total: 5, done: true });
    expect(returnProgress('REJECTED').index).toBe(4);
  });
});

describe('return money (P4.36)', () => {
  it('charges the 3% bonus only on the returned value', () => {
    const money = returnMoney(
      [
        { quantity: 4, unitPrice: 100_000 },
        { quantity: 1, unitPrice: 250_000 },
      ],
      0.03,
    );
    expect(money).toEqual({
      currency: 'VND',
      units: 5,
      goodsValue: 650_000,
      bonusAmount: 19_500,
      shippingFee: 0,
      refundAmount: 669_500,
    });
  });

  it('rounds the bonus half-up on whole VND', () => {
    expect(returnMoney([{ quantity: 1, unitPrice: 15_000 }], 0.03).bonusAmount).toBe(450);
    expect(returnMoney([{ quantity: 1, unitPrice: 50 }], 0.03).bonusAmount).toBe(2);
    expect(returnMoney([{ quantity: 3, unitPrice: 1 }], 0.03).bonusAmount).toBe(0);
  });

  it('refuses empty or broken inputs', () => {
    expect(moneyCode([], 0.03)).toBe('NOTHING_TO_RETURN');
    expect(moneyCode([{ quantity: 0, unitPrice: 100_000 }], 0.03)).toBe('INVALID_QUANTITY');
    expect(moneyCode([{ quantity: 1.5, unitPrice: 100_000 }], 0.03)).toBe('INVALID_QUANTITY');
    expect(moneyCode([{ quantity: 1, unitPrice: 100.5 }], 0.03)).toBe('INVALID_UNIT_PRICE');
    expect(moneyCode([{ quantity: 1, unitPrice: 100_000 }], 1.5)).toBe('INVALID_RATE');
    expect(moneyCode([{ quantity: 1, unitPrice: 100_000 }], 0.03)).toBe('OK');
  });
});
