import { ConfigService } from '@nestjs/config';
import { translate } from '@vitalets/google-translate-api';

import type { PrismaService } from '../prisma/prisma.service';
import type { RedisService } from '../redis/redis.service';
import { RfqTranslationService } from './rfq-translation.service';

jest.mock('@vitalets/google-translate-api', () => ({ translate: jest.fn() }));
const google = jest.mocked(translate);
const ok = (content: string) =>
  Response.json({ choices: [{ finish_reason: 'stop', message: { content } }] });
const input = {
  normalizedProductNameVi: 'Đèn đọc sách 12W',
  normalizedSpecs: [{ key: 'k', labelVi: 'Kiểu công tắc', valueVi: 'Cảm ứng chạm' }],
  internalNotesForCn: 'Đóng hộp giấy',
};
const chinese = '⟦0⟧ 阅读灯 ⟦1⟧\n⟦2⟧ 开关类型\n⟦3⟧ 触摸开关\n⟦4⟧ 纸盒包装';
const config = new ConfigService({
  app: { nodeEnv: 'production' },
  catalogTranslate: {
    provider: 'free',
    dailyChars: 10000,
    geminiKey: 'fixture',
    geminiUnbilled: true,
    openrouterKey: 'fixture',
  },
});

function setup(additionalRequirements?: string) {
  const http = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected request'));
  const redis = {
    get: jest.fn().mockResolvedValue(null),
    reserveQuota: jest.fn().mockResolvedValue(true),
    setWithTtl: jest.fn(),
  };
  const db = {
    sourcingRequest: {
      findUnique: async () => ({ contactEmail: 'test@example.test', additionalRequirements }),
    },
  };
  const service = new RfqTranslationService(
    db as unknown as PrismaService,
    config,
    redis as unknown as RedisService,
  );
  return { http, redis, service, run: () => service.suggest('fixture', input) };
}

describe('J7.13 RFQ fallback using the provider adapters without external network', () => {
  beforeEach(() =>
    google.mockReset().mockRejectedValue(Object.assign(new Error(), { status: 503 })),
  );
  afterEach(() => jest.restoreAllMocks());

  it('recovers joined Gemini rows by their field markers without splitting numeric tokens', async () => {
    const { http, run } = setup();
    http.mockResolvedValueOnce(ok(chinese.replaceAll('\n', '')));
    const result = await run();
    expect(result.partial).toBe(false);
    expect(result.normalizedProductNameZh).toBe('阅读灯 12W');
    expect(result.normalizedSpecs[0]).toMatchObject({ labelZh: '开关类型', valueZh: '触摸开关' });
    expect(result.internalNotesForCn).toContain('纸盒包装');
    expect(google).toHaveBeenCalledTimes(1);
    expect(http).toHaveBeenCalledTimes(1);
    expect(String(http.mock.calls[0]![0])).toContain('generativelanguage.googleapis.com');
  });
  it.each([
    chinese.replace('⟦2⟧', '⟦3⟧'),
    chinese.replace('⟦1⟧', '25'),
    chinese.replace('⟦3⟧ 触摸开关', ''),
    chinese.replace('⟦2⟧ 开关类型', '开关类型⟦2⟧'),
    chinese.replace('纸盒包装', 'test@example.test'),
  ])('rejects malformed Gemini result %# and tries free OpenRouter', async (invalid) => {
    const { http, run } = setup();
    http.mockResolvedValueOnce(ok(invalid)).mockResolvedValueOnce(ok(chinese));
    expect((await run()).partial).toBe(false);
    expect(http.mock.calls.map(([url]) => new URL(String(url)).hostname)).toEqual([
      'generativelanguage.googleapis.com',
      'openrouter.ai',
    ]);
    const payload = JSON.parse(String(http.mock.calls[1]![1]?.body));
    expect(payload.model).toBe('openrouter/free');
    expect(payload.provider).toMatchObject({
      data_collection: 'deny',
      max_price: { prompt: 0, completion: 0 },
    });
  });
  it('handles quota errors, skips providers on cooldown and never caches a failed result', async () => {
    const { http, redis, run } = setup();
    google.mockRejectedValueOnce(Object.assign(new Error(), { status: 429 }));
    http
      .mockResolvedValueOnce(new Response('', { status: 429 }))
      .mockResolvedValueOnce(new Response('', { status: 503 }));
    const r = await run();
    expect(r.partial).toBe(true);
    expect(r.normalizedProductNameZh).toBeUndefined();
    expect(r.normalizedSpecs).toEqual(input.normalizedSpecs);
    expect(redis.setWithTtl.mock.calls).toEqual([
      ['catalog:cooldown:google', '1', 60000],
      ['catalog:cooldown:gemini', '1', 60000],
    ]);
    redis.get.mockImplementation(async (key: string) =>
      ['catalog:cooldown:google', 'catalog:cooldown:gemini'].includes(key) ? '1' : null,
    );
    http.mockResolvedValueOnce(ok(chinese));
    expect((await run()).partial).toBe(false);
    expect(google).toHaveBeenCalledTimes(1);
    expect(String(http.mock.calls[2]![0])).toContain('openrouter.ai');
  });
  it('keeps reviewed-safe requirements for a manual retry after all providers failed', async () => {
    const { service, http } = setup(input.internalNotesForCn);
    const unsaved = { ...input, internalNotesForCn: undefined };
    const first = await service.suggest('fixture', unsaved, true);
    expect(first.partial).toBe(true);
    expect(first.internalNotesForCn).toBe(input.internalNotesForCn);
    http.mockResolvedValueOnce(ok(chinese));
    const retried = await service.suggest('fixture', {
      ...input,
      internalNotesForCn: first.internalNotesForCn,
    });
    expect(retried.partial).toBe(false);
    expect(retried.internalNotesForCn).toContain('纸盒包装');
  });
  it('does not copy private buyer notes into the retry or provider payload', async () => {
    const { service, http } = setup('Liên hệ test@example.test');
    const result = await service.suggest(
      'fixture',
      { ...input, internalNotesForCn: undefined },
      true,
    );
    expect(result.partial).toBe(true);
    expect(result.internalNotesForCn).toBeNull();
    for (const [, args] of http.mock.calls)
      expect(String(args?.body)).not.toContain('test@example.test');
  });
  it('moves on when Gemini stalls after headers and aborts a stalled OpenRouter body', async () => {
    jest.useFakeTimers();
    try {
      const { http, run } = setup();
      const stalled = () =>
        new Response(
          new ReadableStream({
            start() {
              /* intentionally open */
            },
          }),
        );
      http.mockResolvedValueOnce(stalled()).mockResolvedValueOnce(stalled());
      const result = run();
      await jest.advanceTimersByTimeAsync(8001);
      expect(http.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
      expect(http).toHaveBeenCalledTimes(2);
      await jest.advanceTimersByTimeAsync(15001);
      expect(http.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
      expect((await result).partial).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });
  it('honours the shared daily limit on fallback', async () => {
    const { http, redis, run } = setup();
    redis.reserveQuota.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect((await run()).partial).toBe(true);
    expect(google).toHaveBeenCalledTimes(1);
    expect(http).not.toHaveBeenCalled();
  });
});
