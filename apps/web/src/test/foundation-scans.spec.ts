import fs from 'node:fs';
import path from 'node:path';

import { Currency } from '@cvc/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { sessionStore } from '@/features/auth/session-store';
import { ApiClientError, apiRequest, refreshAccessTokenSingleFlight } from '@/lib/api-client';
import { formatMoney } from '@/lib/format';
import { en } from '@/lib/i18n/locales/en';
import { vi as viLocale } from '@/lib/i18n/locales/vi';
import { zh } from '@/lib/i18n/locales/zh';

const SRC_ROOT = path.resolve(process.cwd(), 'src');

function walkFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'generated' || entry.name === 'test') continue;
      results.push(...walkFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(spec|test)\.(ts|tsx)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

function collectLeafPaths(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...collectLeafPaths(v as Record<string, unknown>, next));
    } else {
      keys.push(next);
    }
  }
  return keys.sort();
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

describe('Phase 6A.1 static & foundation invariants (F8, F9, F12)', () => {
  afterEach(() => {
    sessionStore.clearAllTabs();
    vi.restoreAllMocks();
  });

  it('J4.3 ignores refreshes from another login or an in-flight request after logout', async () => {
    const stop = sessionStore.subscribe(() => undefined);
    const tab = new BroadcastChannel('cvc-auth-sync');
    sessionStore.setTokens('old', 'previous-refresh');
    const oldScope = sessionStorage.getItem('cvc.session.scope');
    sessionStore.setTokens('new', 'current-refresh');
    tab.postMessage({ type: 'SESSION_REFRESHED', scope: oldScope, refreshToken: 'stale-refresh' });
    expect(sessionStore.getRefreshToken()).toBe('current-refresh');
    tab.postMessage({
      type: 'SESSION_REFRESHED',
      scope: sessionStorage.getItem('cvc.session.scope'),
      refreshToken: 'rotated',
    });
    expect(sessionStore.getRefreshToken()).toBe('rotated');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({ accessToken: 'late', refreshToken: 'late-refresh' }),
    );
    const pending = refreshAccessTokenSingleFlight();
    sessionStore.clearAllTabs();
    expect(await pending).toBeNull();
    expect(sessionStore.getAccessToken()).toBeNull();
    expect(sessionStore.getRefreshToken()).toBeNull();
    stop();
    tab.close();
  });

  it('J7.9 propagates 429 from refresh without replaying a write, but clears revoked credentials', async () => {
    sessionStore.setTokens('expired', 'valid-refresh');
    const request = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '3' } }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    await expect(
      apiRequest('/api/v1/retail/sales', { method: 'POST', body: {} }),
    ).rejects.toMatchObject({ status: 429, retryAfterSeconds: 3 });
    expect(request).toHaveBeenCalledTimes(2);
    expect(sessionStore.getRefreshToken()).toBe('valid-refresh');
    await expect(refreshAccessTokenSingleFlight()).resolves.toBeNull();
    expect(sessionStore.getRefreshToken()).toBeNull();
  });

  it('F9: maintains 100% translation key parity across vi, en, and zh', () => {
    const viKeys = collectLeafPaths(viLocale as unknown as Record<string, unknown>);
    const enKeys = collectLeafPaths(en as unknown as Record<string, unknown>);
    const zhKeys = collectLeafPaths(zh as unknown as Record<string, unknown>);

    expect(viKeys.length).toBeGreaterThan(150);
    expect(enKeys).toEqual(viKeys);
    expect(zhKeys).toEqual(viKeys);
  });

  it('F9: has zero hardcoded Vietnamese diacritics in UI component/page files outside locales/', () => {
    const vietnameseDiacriticRe =
      /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ]/;

    const offenders: string[] = [];
    for (const file of walkFiles(SRC_ROOT)) {
      const rel = path.relative(SRC_ROOT, file).replace(/\\/g, '/');
      if (rel.startsWith('lib/i18n/locales/')) continue;
      if (rel === 'features/styleguide/StyleGuidePage.tsx') continue;
      const code = stripComments(fs.readFileSync(file, 'utf8'));
      if (vietnameseDiacriticRe.test(code)) {
        offenders.push(rel);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('F9: formats VND and CNY via formatMoney without floating-point precision loss', () => {
    expect(formatMoney('12500000', Currency.VND, 'vi')).toBe('12.500.000 ₫');
    expect(formatMoney('12500000', Currency.VND, 'en')).toBe('12,500,000 ₫');
    expect(formatMoney('999999999999999', Currency.VND, 'en')).toBe('999,999,999,999,999 ₫');
    expect(formatMoney('3680.50', Currency.CNY, 'vi')).toBe('3.680,5 CNY');
    expect(formatMoney('11.9281', Currency.CNY, 'vi', 4)).toBe('11,9281 CNY');
    expect(formatMoney('0.0001', Currency.CNY, 'zh', 4)).toBe('0.0001 CNY');
    expect(formatMoney('3680.25', Currency.CNY, 'en')).toBe('3,680.25 CNY');
    expect(formatMoney('3680.25', Currency.CNY, 'zh')).toBe('3,680.25 CNY');
  });

  it('F8: forbids scattered raw fetch() calls outside src/lib/api-client.ts', () => {
    const offenders: string[] = [];
    for (const file of walkFiles(SRC_ROOT)) {
      const rel = path.relative(SRC_ROOT, file).replace(/\\/g, '/');
      if (rel === 'lib/api-client.ts') continue;
      const code = stripComments(fs.readFileSync(file, 'utf8'));
      if (/\bfetch\s*\(/.test(code)) {
        offenders.push(rel);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('F8: attaches Idempotency-Key on money POSTs, parses requestId on errors, and rotates 401 tokens once', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    // 1) Money POST automatically receives Idempotency-Key and surfaces server requestId on 500
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          code: 'LEDGER_BUSY',
          message: 'Temporary conflict',
          requestId: 'req-abc-999',
        }),
        { status: 409, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    await expect(
      apiRequest('/api/v1/orders/ord-1/payments', {
        method: 'POST',
        body: { kind: 'DEPOSIT' },
        retries: 0,
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: 'LEDGER_BUSY',
      requestId: 'req-abc-999',
    } satisfies Partial<ApiClientError>);

    const [, firstInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    const sentHeaders = firstInit.headers as Record<string, string>;
    expect(sentHeaders['Idempotency-Key']).toBeTruthy();

    // 2) 401 triggers single-flight /auth/refresh and retries original request with new accessToken
    sessionStore.setTokens('expired-access', 'valid-refresh-token-1234567890');
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 'UNAUTHORIZED' }), { status: 401 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            accessToken: 'fresh-access-token',
            refreshToken: 'rotated-refresh-token-1234567890',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'u1', activeRole: 'buyer', roles: ['buyer'] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

    const me = await apiRequest<{ id: string }>('/api/v1/me');
    expect(me.id).toBe('u1');
    expect(sessionStore.getAccessToken()).toBe('fresh-access-token');
  });

  it('F12: contains zero DEMO or xem-thu remnants in non-comment source code', () => {
    const offenders: string[] = [];
    for (const file of walkFiles(SRC_ROOT)) {
      const rel = path.relative(SRC_ROOT, file).replace(/\\/g, '/');
      if (rel === 'features/styleguide/StyleGuidePage.tsx') continue;
      const code = stripComments(fs.readFileSync(file, 'utf8'));
      if (/\bdemo\b/i.test(code) || /xem-thu/i.test(code)) {
        offenders.push(rel);
      }
    }
    expect(offenders).toEqual([]);
  });
});
