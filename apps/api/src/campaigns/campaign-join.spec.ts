import { parseVndAmount } from '@cvc/shared';
import type { ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';

import { REQUIRE_IDEMPOTENCY_KEY } from '../common/decorators/require-idempotency.decorator';
import { IdempotencyRequiredGuard } from '../common/idempotency/idempotency-required.guard';

// P4.31 unit tests: VND amount text parsing and the mandatory Idempotency-Key
// gate. The money -> whole units math runs through the HTTP tests.

describe('parseVndAmount', () => {
  it('accepts plain and dot separated integers', () => {
    expect(parseVndAmount('1000000')).toBe(1_000_000);
    expect(parseVndAmount('1.000.000')).toBe(1_000_000);
    expect(parseVndAmount(' 12.500 ')).toBe(12_500);
    expect(parseVndAmount(500_000)).toBe(500_000);
  });

  it('rejects zero, negatives, fractions and bad separators', () => {
    expect(parseVndAmount('0')).toBeNull();
    expect(parseVndAmount(0)).toBeNull();
    expect(parseVndAmount('-1.000')).toBeNull();
    expect(parseVndAmount('1,000')).toBeNull();
    expect(parseVndAmount('1.00')).toBeNull();
    expect(parseVndAmount('1.0000')).toBeNull();
    expect(parseVndAmount('12abc')).toBeNull();
    expect(parseVndAmount('')).toBeNull();
    expect(parseVndAmount(1000.5)).toBeNull();
    expect(parseVndAmount(null)).toBeNull();
    expect(parseVndAmount(undefined)).toBeNull();
    expect(parseVndAmount({})).toBeNull();
  });
});

function makeContext(meta: Record<string, unknown>, request: Record<string, unknown>) {
  return {
    getHandler: () => Symbol('h'),
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

function makeGuard(meta: Record<string, unknown>): IdempotencyRequiredGuard {
  const reflector = { getAllAndOverride: (key: string) => meta[key] } as unknown as Reflector;
  return new IdempotencyRequiredGuard(reflector);
}

describe('IdempotencyRequiredGuard', () => {
  const required = { [REQUIRE_IDEMPOTENCY_KEY]: true };

  it('passes routes that did not opt in', () => {
    expect(makeGuard({}).canActivate(makeContext({}, { method: 'POST', headers: {} }))).toBe(true);
  });

  it('blocks a POST without the header', () => {
    expect(() =>
      makeGuard(required).canActivate(makeContext(required, { method: 'POST', headers: {} })),
    ).toThrowError(/Idempotency-Key/);
  });

  it('blocks a blank or over-long key', () => {
    const blank = makeContext(required, { method: 'POST', headers: { 'idempotency-key': '  ' } });
    expect(() => makeGuard(required).canActivate(blank)).toThrowError(/Idempotency-Key/);

    const long = 'k'.repeat(192);
    const over = makeContext(required, {
      method: 'POST',
      headers: { 'idempotency-key': long },
    });
    expect(() => makeGuard(required).canActivate(over)).toThrowError(/Idempotency-Key/);
  });

  it('accepts a present key and ignores non-POST', () => {
    const ok = makeContext(required, {
      method: 'POST',
      headers: { 'idempotency-key': 'key-1' },
    });
    expect(makeGuard(required).canActivate(ok)).toBe(true);

    const get = makeContext(required, { method: 'GET', headers: {} });
    expect(makeGuard(required).canActivate(get)).toBe(true);
  });
});
