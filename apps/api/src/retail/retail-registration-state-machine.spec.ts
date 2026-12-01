import {
  holdsRetailQuantity,
  RETAIL_REGISTRATION_STATUSES,
  type RetailRegistrationActorRole,
  type RetailRegistrationStatusCode,
  retailRegistrationTransition,
} from '@cvc/shared';

// P4.40 — the retail registration machine (pure, no DB). The admin approves
// first, the retailer signs, and a deposit (when required) is what activates.
function can(
  from: RetailRegistrationStatusCode,
  to: RetailRegistrationStatusCode,
  role: RetailRegistrationActorRole,
) {
  return retailRegistrationTransition({ status: from }, to, { role });
}

describe('retail registration state machine (P4.40)', () => {
  it('walks registered -> pending_sign -> pending_deposit -> active', () => {
    expect(can('REGISTERED', 'PENDING_SIGN', 'admin').ok).toBe(true);
    expect(can('PENDING_SIGN', 'PENDING_DEPOSIT', 'retailer').ok).toBe(true);
    expect(can('PENDING_DEPOSIT', 'ACTIVE', 'admin').ok).toBe(true);
  });

  it('activates directly on signing when the lot has no deposit', () => {
    expect(can('PENDING_SIGN', 'ACTIVE', 'retailer').ok).toBe(true);
  });

  it('refuses to sign before the admin approves the registration (DoD)', () => {
    const result = can('REGISTERED', 'ACTIVE', 'retailer');
    expect(result.ok).toBe(false);
    expect(result).toMatchObject({ code: 'INVALID_TRANSITION' });
    expect(can('REGISTERED', 'PENDING_DEPOSIT', 'retailer').ok).toBe(false);
  });

  it('never lets the retailer activate a deposit-backed registration', () => {
    expect(can('PENDING_DEPOSIT', 'ACTIVE', 'retailer').ok).toBe(false);
    expect(can('PENDING_DEPOSIT', 'ACTIVE', 'system').ok).toBe(true);
  });

  it('keeps signing the retailer step and approval the admin step', () => {
    expect(can('PENDING_SIGN', 'PENDING_DEPOSIT', 'admin').ok).toBe(false);
    expect(can('REGISTERED', 'PENDING_SIGN', 'retailer').ok).toBe(false);
  });

  it('releases quantity only from the states that still hold it', () => {
    expect(holdsRetailQuantity('REGISTERED')).toBe(true);
    expect(holdsRetailQuantity('PENDING_SIGN')).toBe(true);
    expect(holdsRetailQuantity('PENDING_DEPOSIT')).toBe(true);
    for (const status of ['ACTIVE', 'REJECTED', 'CANCELLED'] as const) {
      expect(holdsRetailQuantity(status)).toBe(false);
    }
  });

  it('treats active/rejected/cancelled as terminal', () => {
    for (const status of ['ACTIVE', 'REJECTED', 'CANCELLED'] as const) {
      expect(RETAIL_REGISTRATION_STATUSES).toContain(status);
      for (const to of RETAIL_REGISTRATION_STATUSES) {
        expect(can(status, to, 'admin').ok).toBe(false);
      }
    }
  });
});
