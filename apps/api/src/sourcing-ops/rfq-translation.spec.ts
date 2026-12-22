import { ConfigService } from '@nestjs/config';

import { translateRemote } from '../catalog/catalog-remote';
import type { PrismaService } from '../prisma/prisma.service';
import type { RedisService } from '../redis/redis.service';
import { checkTechnicalFields, RfqTranslationService } from './rfq-translation.service';

jest.mock('../catalog/catalog-remote', () => ({
  ...jest.requireActual('../catalog/catalog-remote'),
  translateRemote: jest.fn(),
}));

describe('J7.11 restricted RFQ translation', () => {
  const contact = {
    contactFullName: 'Nguyễn Minh',
    contactEmail: 'minh@example.test',
    contactPhone: '0912345678',
    companyName: 'CVC Test',
    additionalRequirements: 'In logo, liên hệ 0912345678',
  };
  const service = new RfqTranslationService(
    { sourcingRequest: { findUnique: async () => contact } } as unknown as PrismaService,
    new ConfigService({
      app: { nodeEnv: 'production' },
      catalogTranslate: { provider: 'google', dailyChars: 10000 },
    }),
    {
      get: async () => null,
      reserveQuota: async () => true,
      setWithTtl: jest.fn(),
    } as unknown as RedisService,
  );
  const remote = jest.mocked(translateRemote);
  beforeEach(() => remote.mockReset());
  it('checks short customer names as whole words', () => {
    const customer = { contactFullName: 'An' };
    expect(() =>
      checkTechnicalFields({ internalNotesForCn: 'Thời gian bảo hành' }, customer),
    ).not.toThrow();
    expect(() => checkTechnicalFields({ internalNotesForCn: 'Gọi An.' }, customer)).toThrow();
  });
  it('excludes contact values and preserves numeric markers and human edits', async () => {
    remote.mockImplementation(async (_route, text) => text.replace('Vải cotton', '棉布'));
    const result = await service.suggest(
      'qa',
      {
        normalizedProductNameVi: 'Vải cotton 300',
        normalizedSpecs: [{ key: '1', labelVi: 'Chiều cao', labelZh: '高度', valueVi: 'CVC Test' }],
      },
      true,
    );
    expect(remote).toHaveBeenCalledTimes(1);
    expect(remote.mock.calls[0]?.[1]).toBe('⟦0⟧ Vải cotton ⟦1⟧');
    expect(result.normalizedProductNameZh).toBe('棉布 300');
    expect(result.normalizedSpecs[0]?.labelZh).toBe('高度');
    expect(result.internalNotesForCn).toBeNull();
    expect(result.partial).toBe(true);
  });
  it('keeps untrusted or incomplete translations out and blocks cross-border contact fields', async () => {
    remote.mockResolvedValue('错误 9000');
    const result = await service.suggest('qa', { normalizedProductNameVi: 'Vải cotton 300' });
    expect(result.partial).toBe(true);
    expect(result.normalizedProductNameZh).toBeUndefined();
    for (const valueVi of [
      contact.contactFullName,
      contact.contactEmail,
      contact.contactPhone,
      contact.companyName,
      'Zalo: user01',
      'https://example.test',
    ]) {
      expect(() =>
        checkTechnicalFields(
          { normalizedSpecs: [{ key: '1', labelVi: 'Vật liệu', valueVi }] },
          contact,
        ),
      ).toThrow();
    }
  });
});
