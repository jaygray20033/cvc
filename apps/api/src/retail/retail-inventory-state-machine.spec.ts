import {
  allocationTransition,
  holdsTransitStock,
  transferOutcome,
  transferTransition,
} from '@cvc/shared';

// P4.41 — pure state-machine coverage for allocations and store transfers.
describe('allocation state machine (P4.41)', () => {
  it('advances allocated -> in_transit -> received for store staff', () => {
    expect(allocationTransition({ status: 'ALLOCATED' }, 'IN_TRANSIT', { role: 'sales' })).toEqual({
      ok: true,
      from: 'ALLOCATED',
      to: 'IN_TRANSIT',
    });
    expect(allocationTransition({ status: 'IN_TRANSIT' }, 'RECEIVED', { role: 'admin' })).toEqual({
      ok: true,
      from: 'IN_TRANSIT',
      to: 'RECEIVED',
    });
  });

  it('lets the store owner acknowledge receipt of its own allocation', () => {
    expect(
      allocationTransition({ status: 'IN_TRANSIT' }, 'RECEIVED', { role: 'retailer' }).ok,
    ).toBe(true);
  });

  it('rejects skipping receipt and transitions out of a terminal state', () => {
    const skip = allocationTransition({ status: 'ALLOCATED' }, 'RECEIVED', { role: 'admin' });
    expect(skip).toMatchObject({ ok: false, code: 'INVALID_TRANSITION' });
    const terminal = allocationTransition({ status: 'RECEIVED' }, 'IN_TRANSIT', { role: 'admin' });
    expect(terminal).toMatchObject({ ok: false, code: 'INVALID_TRANSITION' });
  });

  it('only sales/admin may cancel', () => {
    expect(
      allocationTransition({ status: 'ALLOCATED' }, 'CANCELLED', { role: 'retailer' }),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(allocationTransition({ status: 'ALLOCATED' }, 'CANCELLED', { role: 'sales' }).ok).toBe(
      true,
    );
  });
});

describe('transfer state machine (P4.41)', () => {
  it('dispatch moves created -> in_transit and receipt moves in_transit -> received', () => {
    expect(transferTransition({ status: 'CREATED' }, 'IN_TRANSIT', { role: 'retailer' }).ok).toBe(
      true,
    );
    expect(transferTransition({ status: 'IN_TRANSIT' }, 'RECEIVED', { role: 'retailer' }).ok).toBe(
      true,
    );
  });

  it('allows a short receipt to end in discrepancy', () => {
    expect(transferTransition({ status: 'IN_TRANSIT' }, 'DISCREPANCY', { role: 'admin' }).ok).toBe(
      true,
    );
  });

  it('does not allow a received transfer to change again', () => {
    expect(
      transferTransition({ status: 'RECEIVED' }, 'DISCREPANCY', { role: 'admin' }),
    ).toMatchObject({ ok: false, code: 'INVALID_TRANSITION' });
  });

  it('requires stock to still be in transit', () => {
    expect(holdsTransitStock('IN_TRANSIT')).toBe(true);
    expect(holdsTransitStock('RECEIVED')).toBe(false);
  });
});

describe('transfer receipt outcome (P4.41)', () => {
  it('is a clean receipt when the full quantity arrives', () => {
    expect(transferOutcome(10, 10)).toEqual({
      status: 'RECEIVED',
      receivedQuantity: 10,
      discrepancyQuantity: 0,
    });
  });

  it('records the missing units as a discrepancy', () => {
    expect(transferOutcome(10, 7)).toEqual({
      status: 'DISCREPANCY',
      receivedQuantity: 7,
      discrepancyQuantity: 3,
    });
  });

  it('rejects over-receipt and negative quantities', () => {
    expect(() => transferOutcome(10, 11)).toThrow();
    expect(() => transferOutcome(10, -1)).toThrow();
  });
});
