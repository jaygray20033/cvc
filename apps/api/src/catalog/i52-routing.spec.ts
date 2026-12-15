import { ConfigService } from '@nestjs/config';
import { translate } from '@vitalets/google-translate-api';

import { RedisService } from '../redis/redis.service';
import { catalogRoutes } from './catalog-translation-routes';
import { CatalogTranslationTask, StubCatalogTranslator } from './catalog-translation-task';
import {
  catalogTranslationEnabled,
  CatalogTranslationsService,
} from './catalog-translations.service';

jest.mock('@vitalets/google-translate-api', () => ({ translate: jest.fn() }));

const output = 'Bình giữ nhiệt inox ⟦0⟧';
const completion = (content: string) =>
  Response.json({ choices: [{ finish_reason: 'stop', message: { content } }] });
function setup(provider = 'free', nodeEnv = 'production', overrides: Record<string, unknown> = {}) {
  const config = new ConfigService({
    app: { nodeEnv },
    catalogTranslate: {
      provider,
      dailyChars: 2000,
      geminiKey: 'example-a',
      geminiUnbilled: true,
      openrouterKey: 'example-b',
      ...overrides,
    },
  });
  const redis = {
    get: jest.fn().mockResolvedValue(null),
    reserveQuota: jest.fn().mockResolvedValue(true),
    setWithTtl: jest.fn(),
  };
  const translations = {
    pendingField: jest
      .fn()
      .mockResolvedValue({ original: '不锈钢保温杯 500ml', protectedTerms: [] }),
    record: jest.fn(),
  };
  const task = new CatalogTranslationTask(
    config,
    redis as unknown as RedisService,
    translations as unknown as CatalogTranslationsService,
    new StubCatalogTranslator(),
  );
  return { task, config, ...redis, ...translations };
}

describe('I5.2 production routing with simulated external services', () => {
  const google = jest.mocked(translate);
  let http: jest.SpiedFunction<typeof fetch>;
  beforeEach(() => {
    google.mockReset().mockRejectedValue(new Error('upstream error'));
    http = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no network'));
  });
  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['test', 'free'],
    ['development', 'google'],
    ['production', 'off'],
    ['production', 'stub'],
  ])('disables incompatible mode %s/%s before enqueue and execution', async (env, mode) => {
    const f = setup(mode, env);
    expect(catalogTranslationEnabled(f.config)).toBe(false);
    await f.task.run('id', true);
    expect(f.pendingField).not.toHaveBeenCalled();
    expect(http).not.toHaveBeenCalled();
    expect(google).not.toHaveBeenCalled();
  });

  it('requires explicit confirmation for Gemini and supports keyless Google', () => {
    const f = setup('free', 'production', { geminiUnbilled: false });
    expect(catalogRoutes(f.config).map((r) => r.provider)).toEqual(['google', 'openrouter']);
    const keyless = setup('free', 'production', { geminiKey: '', openrouterKey: '' });
    expect(catalogRoutes(keyless.config)).toEqual([{ provider: 'google' }]);
    expect(catalogRoutes(setup('google').config)).toEqual([{ provider: 'google' }]);
  });

  it('falls back from a rate limit and altered specs, charging per attempt', async () => {
    const f = setup();
    google.mockRejectedValueOnce(Object.assign(new Error('private'), { status: 429 }));
    http
      .mockResolvedValueOnce(completion('Bình giữ nhiệt inox 600ml'))
      .mockResolvedValueOnce(completion(output));
    await f.task.run('id', true);
    expect(f.setWithTtl).toHaveBeenCalledWith('catalog:cooldown:google', '1', 60000);
    expect(google).toHaveBeenCalledWith('不锈钢保温杯 ⟦0⟧', expect.anything());
    expect(http.mock.calls.map(([url]) => new URL(String(url)).host)).toEqual([
      'generativelanguage.googleapis.com',
      'openrouter.ai',
    ]);
    expect(f.reserveQuota).toHaveBeenCalledTimes(3);
    expect(f.record).toHaveBeenCalledTimes(1);
    expect(f.record).toHaveBeenCalledWith('id', { kind: 'machine', text: output });
  });

  it('skips paused services without spending quota and stops on success', async () => {
    const f = setup();
    f.get.mockResolvedValueOnce('1');
    http.mockResolvedValueOnce(completion(output));
    await f.task.run('id', false);
    expect(google).not.toHaveBeenCalled();
    expect(http).toHaveBeenCalledTimes(1);
    expect(f.reserveQuota).toHaveBeenCalledTimes(1);
    expect(f.record).toHaveBeenCalledWith('id', { kind: 'machine', text: output });
  });

  it('does not send a retired version to a fallback', async () => {
    const f = setup();
    google.mockImplementationOnce(async () => {
      f.pendingField.mockResolvedValue(undefined);
      throw new Error('timeout');
    });
    await f.task.run('id', true);
    expect(http).not.toHaveBeenCalled();
    expect(f.record).not.toHaveBeenCalled();
  });

  it('stops mid-chain when quota runs out', async () => {
    const f = setup();
    f.reserveQuota.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await f.task.run('id', false);
    expect(google).toHaveBeenCalledTimes(1);
    expect(http).not.toHaveBeenCalled();
    expect(f.record).toHaveBeenCalledWith('id', { kind: 'failed' });
  });

  it('pauses invalid credentials, redacts failures and preserves the original', async () => {
    const f = setup();
    http
      .mockResolvedValueOnce(new Response('private', { status: 401 }))
      .mockResolvedValueOnce(completion('Bình ⟦0⟧ ⟦0⟧'));
    await expect(f.task.run('id', true)).rejects.toThrow('CATALOG_TRANSLATION_FAILED');
    expect(f.setWithTtl).toHaveBeenCalledWith('catalog:cooldown:gemini', '1', 600000);
    expect(f.record).toHaveBeenCalledTimes(1);
    expect(f.record).toHaveBeenCalledWith('id', { kind: 'failed' });
  });
});
