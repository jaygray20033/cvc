import {
  holdsParticipationCapacity,
  PARTICIPATION_STATUSES,
  participationTransition,
} from '@cvc/shared';

// P4.32 — the sign/pay machine (pure, no DB).
function can(from: string, to: string, role: 'buyer' | 'admin' | 'system') {
  return participationTransition({ status: from as never }, to as never, { role });
}

describe('participation state machine (P4.32)', () => {
  it('walks pending_sign -> pending_payment -> paid -> active', () => {
    expect(can('PENDING_SIGN', 'PENDING_PAYMENT', 'buyer').ok).toBe(true);
    expect(can('PENDING_PAYMENT', 'PAID', 'admin').ok).toBe(true);
    expect(can('PAID', 'ACTIVE', 'admin').ok).toBe(true);
  });

  it('refuses to activate before the payment is approved', () => {
    const result = can('PENDING_PAYMENT', 'ACTIVE', 'admin');
    expect(result.ok).toBe(false);
    expect(result).toMatchObject({ code: 'INVALID_TRANSITION' });
  });

  it('lets a buyer sign only their own slot role-wise', () => {
    expect(can('PENDING_SIGN', 'PENDING_PAYMENT', 'system').ok).toBe(false);
    expect(can('PENDING_SIGN', 'PENDING_PAYMENT', 'admin').ok).toBe(true);
  });

  it('keeps cancel of a paid slot admin-only', () => {
    expect(can('PENDING_SIGN', 'CANCELLED', 'buyer').ok).toBe(true);
    expect(can('PENDING_PAYMENT', 'CANCELLED', 'buyer').ok).toBe(true);
    expect(can('PAID', 'CANCELLED', 'buyer').ok).toBe(false);
    expect(can('ACTIVE', 'CANCELLED', 'buyer').ok).toBe(false);
    expect(can('ACTIVE', 'CANCELLED', 'admin').ok).toBe(true);
  });

  it('expires unpaid slots and treats cancelled/expired as terminal', () => {
    expect(can('PENDING_PAYMENT', 'EXPIRED', 'system').ok).toBe(true);
    for (const status of ['CANCELLED', 'EXPIRED'] as const) {
      expect(PARTICIPATION_STATUSES).toContain(status);
      for (const to of PARTICIPATION_STATUSES) {
        expect(can(status, to, 'admin').ok).toBe(false);
      }
    }
  });

  it('only cancelled/expired slots stop holding capacity', () => {
    for (const status of PARTICIPATION_STATUSES) {
      const holds = holdsParticipationCapacity(status);
      expect(holds).toBe(status !== 'CANCELLED' && status !== 'EXPIRED');
    }
  });

  it('maps the legacy statuses onto the new machine', () => {
    expect(can('PENDING', 'PENDING_PAYMENT', 'buyer').ok).toBe(true);
    expect(can('CONFIRMED', 'ACTIVE', 'admin').ok).toBe(true);
    expect(can('COMPLETED', 'CANCELLED', 'admin').ok).toBe(true);
    expect(can('COMPLETED', 'CANCELLED', 'buyer').ok).toBe(false);
  });
});
