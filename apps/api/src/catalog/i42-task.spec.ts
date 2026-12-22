import { ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { RedisService } from '../redis/redis.service';
import { CatalogTranslationTask, StubCatalogTranslator } from './catalog-translation-task';
import { CatalogTranslationsService } from './catalog-translations.service';

function setup(nodeEnv = 'test', provider = 'stub') {
  const config = new ConfigService({
    app: { nodeEnv },
    catalogTranslate: { provider, dailyChars: 100 },
  });
  const reserveQuota = jest.fn().mockResolvedValue(true);
  const pendingField = jest
    .fn()
    .mockResolvedValue({ original: '不锈钢保温杯 500ml', protectedTerms: [] });
  const record = jest.fn();
  const adapter = new StubCatalogTranslator();
  const translate = jest.spyOn(adapter, 'translate');
  const task = new CatalogTranslationTask(
    config,
    { reserveQuota } as unknown as RedisService,
    { pendingField, record } as unknown as CatalogTranslationsService,
    adapter,
  );
  return { task, reserveQuota, pendingField, record, translate };
}

describe('catalog translation jobs', () => {
  it.each([
    ['production', 'stub'],
    ['development', 'off'],
  ])('blocks %s/%s', async (env, provider) => {
    const f = setup(env, provider);
    await f.task.run('id', true);
    expect(f.pendingField).not.toHaveBeenCalled();
  });
  it('charges only fresh protected text and drops late results', async () => {
    const f = setup();
    f.pendingField.mockResolvedValueOnce(undefined);
    await f.task.run('id', false);
    expect(f.reserveQuota).not.toHaveBeenCalled();
    f.record.mockRejectedValueOnce(new ConflictException());
    await f.task.run('id', true);
    expect(f.translate).toHaveBeenCalledWith('不锈钢保温杯 ⟦0⟧');
    expect(f.record).toHaveBeenCalledWith('id', {
      kind: 'machine',
      text: 'Bình giữ nhiệt inox ⟦0⟧',
    });
    expect(f.record).toHaveBeenCalledTimes(1);
  });
  it('uses exact industry terms for dynamic fields without charging the external quota', async () => {
    const f = setup();
    f.pendingField.mockResolvedValueOnce({
      original: '打样周期',
      path: 'profileGroups.0.fields.0.label',
      protectedTerms: [],
    });
    await f.task.run('id', true);
    expect(f.record).toHaveBeenCalledWith('id', { kind: 'machine', text: 'Thời gian làm mẫu' });
    expect(f.reserveQuota).not.toHaveBeenCalled();
    expect(f.translate).not.toHaveBeenCalled();
  });
  it('stops at the quota before translation', async () => {
    const f = setup();
    f.reserveQuota.mockResolvedValue(false);
    await f.task.run('id', false);
    expect(f.translate).not.toHaveBeenCalled();
    expect(f.record).toHaveBeenCalledWith('id', { kind: 'failed' });
  });
  it('sanitizes failures and waits until retries are exhausted', async () => {
    const f = setup();
    f.translate.mockRejectedValue(new Error('private'));
    await expect(f.task.run('id', false)).rejects.toThrow('CATALOG_TRANSLATION_FAILED');
    expect(f.record).not.toHaveBeenCalled();
    await expect(f.task.run('id', true)).rejects.toThrow('CATALOG_TRANSLATION_FAILED');
    expect(f.record).toHaveBeenCalledWith('id', { kind: 'failed' });
  });
});
