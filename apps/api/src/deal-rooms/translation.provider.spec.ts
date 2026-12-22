import { ConfigService } from '@nestjs/config';

import { ProviderUnavailable, translateRemote } from '../catalog/catalog-remote';
import type { RedisService } from '../redis/redis.service';
import { chatProvider } from './translation.provider';

jest.mock('../catalog/catalog-remote', () => ({
  ...jest.requireActual('../catalog/catalog-remote'),
  translateRemote: jest.fn(),
}));

const remote = jest.mocked(translateRemote);
function setup(nodeEnv = 'production', provider = 'free') {
  const redis = { get: jest.fn().mockResolvedValue(null), setWithTtl: jest.fn() };
  const config = new ConfigService({
    app: { nodeEnv },
    catalogTranslate: { provider, geminiKey: 'test', geminiUnbilled: true, openrouterKey: 'test' },
  });
  return { redis, adapter: chatProvider(config, redis as unknown as RedisService) };
}
beforeEach(() => remote.mockReset());
it('keeps test and disabled configurations offline', async () => {
  expect(setup('test').adapter.name).toBe('stub');
  expect(setup('production', 'stub').adapter.name).toBe('off');
  await expect(
    setup('production', 'off').adapter.translate({ text: '你好', targetLang: 'vi' }),
  ).rejects.toThrow();
  expect(remote).not.toHaveBeenCalled();
});
it.each([
  '微信:abc',
  '电话 138 1234 5678',
  'Zalo: minh123',
  'WｅCｈat: user',
  'a＠example.com',
  'https://example.org',
  'SĐT: 090.111.2222',
  'địa chỉ 15 Lê Lợi',
  '加我 WX:wx123',
  '邮箱：abc',
  'test ⟦0⟧',
])('never sends private content %s', async (text) => {
  await expect(setup().adapter.translate({ text, targetLang: 'vi' })).rejects.toThrow();
  expect(remote).not.toHaveBeenCalled();
});
it('falls back on throttling and malformed markers, preserving terms', async () => {
  const { adapter, redis } = setup();
  remote
    .mockRejectedValueOnce(new ProviderUnavailable(429))
    .mockResolvedValueOnce('请报价 ⟦1⟧')
    .mockResolvedValueOnce('请报价 ⟦0⟧ 个 ⟦1⟧');
  await expect(
    adapter.translate({ text: 'Báo giá 200 chiếc RD-715', targetLang: 'zh' }),
  ).resolves.toBe('请报价 200 个 RD-715');
  expect(remote.mock.calls.map(([r]) => r.provider)).toEqual(['google', 'gemini', 'openrouter']);
  expect(remote.mock.calls[0]?.slice(1)).toEqual(['Báo giá ⟦0⟧ chiếc ⟦1⟧', 'zh', 'chat']);
  expect(redis.setWithTtl).toHaveBeenCalledWith('chat:cooldown:google', '1', 60000);
});
it('rejects invented numbers and translates Chinese into Vietnamese', async () => {
  remote.mockResolvedValueOnce('Giao 75 chiếc').mockResolvedValueOnce('Giao ⟦0⟧ chiếc');
  await expect(setup().adapter.translate({ text: '发货200件', targetLang: 'vi' })).resolves.toBe(
    'Giao 200 chiếc',
  );
  expect(remote).toHaveBeenCalledTimes(2);
});
