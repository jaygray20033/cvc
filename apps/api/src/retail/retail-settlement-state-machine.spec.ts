import { settlementTransition } from '@cvc/shared';

// P4.44 — pure state-machine coverage for retailer settlements.
describe('settlement state machine (P4.44)', () => {
  it('runs draft -> confirmed -> approved -> paid', () => {
    expect(
      settlementTransition({ status: 'DRAFT' }, 'CONFIRMED_BY_RETAILER', { role: 'retailer' }).ok,
    ).toBe(true);
    expect(
      settlementTransition({ status: 'CONFIRMED_BY_RETAILER' }, 'APPROVED', { role: 'finance' }).ok,
    ).toBe(true);
    expect(settlementTransition({ status: 'APPROVED' }, 'PAID', { role: 'finance' }).ok).toBe(true);
  });

  it('lets the retailer dispute a draft or confirmed period', () => {
    expect(settlementTransition({ status: 'DRAFT' }, 'DISPUTED', { role: 'retailer' }).ok).toBe(
      true,
    );
    expect(
      settlementTransition({ status: 'CONFIRMED_BY_RETAILER' }, 'DISPUTED', { role: 'retailer' })
        .ok,
    ).toBe(true);
  });

  it('does not let the retailer approve or pay', () => {
    expect(
      settlementTransition({ status: 'CONFIRMED_BY_RETAILER' }, 'APPROVED', { role: 'retailer' }),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(
      settlementTransition({ status: 'APPROVED' }, 'PAID', { role: 'retailer' }),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN' });
  });

  it('rejects skipping steps and leaving a paid period', () => {
    expect(settlementTransition({ status: 'DRAFT' }, 'PAID', { role: 'finance' })).toMatchObject({
      ok: false,
      code: 'INVALID_TRANSITION',
    });
    expect(settlementTransition({ status: 'PAID' }, 'DISPUTED', { role: 'finance' })).toMatchObject(
      {
        ok: false,
        code: 'INVALID_TRANSITION',
      },
    );
  });

  it('only finance can reopen a disputed period', () => {
    expect(
      settlementTransition({ status: 'DISPUTED' }, 'DRAFT', { role: 'retailer' }),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(settlementTransition({ status: 'DISPUTED' }, 'DRAFT', { role: 'finance' }).ok).toBe(
      true,
    );
  });
});
