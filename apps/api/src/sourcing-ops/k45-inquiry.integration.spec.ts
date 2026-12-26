import { buildFactoryInquiryTemplate, unsafeFactoryInquiry } from '@cvc/shared';

import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';

describeSourcingDb('K4.5 factory inquiry', () => {
  it('uses the accepted bilingual sheet without disclosing the buyer or writing a quote', async () => {
    const f = await createSourcingFixture();
    try {
      const normalized = {
        ...f.sheet,
        internalNotesForCn: '2 mẫu, đóng hộp riêng\n中文 · 两个样品，单独装盒',
      };
      const { taskPath } = await f.prepareQuote(normalized, {
        targetUnitPrice: 893.67,
        targetCurrency: 'CNY',
        contactFullName: 'Private Buyer',
        companyName: 'BuyerSecretLtd',
      });
      const { body } = await f.api.get(taskPath).set(f.cn.auth).expect(200);
      expect(body.task.requirement.targetUnitPrice).toBe('893.67');
      const { zh, vi } = body.toolkit.inquiryTemplate;
      for (const term of [
        f.sheet.normalizedProductNameZh,
        '200 个',
        '功率',
        '200W',
        '两个样品，单独装盒',
        'MOQ',
        '含税',
        '交货',
        '付款',
        '生产周期',
        '营业执照',
        '差异',
      ])
        expect(zh).toContain(term);
      for (const term of [
        f.sheet.normalizedProductNameVi,
        'Công suất',
        '200W',
        '2 mẫu, đóng hộp riêng',
        'MOQ',
        'thuế',
        'thanh toán',
        'giao hàng',
        'giấy phép',
        'khác',
      ])
        expect(vi).toContain(term);
      expect(vi).not.toContain('单独装盒');
      expect(zh).not.toContain('đóng hộp riêng');
      for (const text of [zh, vi]) {
        expect(unsafeFactoryInquiry(text)).toBe(false);
        for (const secret of [
          '893.67',
          'Private Buyer',
          'BuyerSecretLtd',
          ...Object.values(f.privateContact),
        ])
          expect(text).not.toContain(secret);
      }
      expect(body.task.submittedQuotes).toEqual([]);
      await f.api.get(taskPath).set(f.buyer.auth).expect(403);
    } finally {
      await f.close();
    }
  });
});
it('drops sensitive legacy fields and requests MOQ without inventing a quantity', () => {
  const result = buildFactoryInquiryTemplate({
    productNameVi: 'test@example.com',
    technicalNotes: 'Đóng hộp;Giá mục tiêu 325;微信: me;0908127456',
    specs: [
      { key: 'targetUnitPrice', labelVi: 'Giá', valueVi: '4567' },
      { key: 'power', labelVi: 'W', valueVi: '5W', unit: 'W' },
    ],
  });
  for (const text of Object.values(result)) {
    expect(text).toContain('MOQ');
    expect(text).toContain('Đóng hộp');
    expect(text).not.toMatch(/5W W|@|325|4567|微信|0908127456/);
  }
  for (const input of [
    '目标价 90',
    'Zalo: buyer',
    '12.50 USD',
    'https://example.org',
    'buyer@example.com',
  ])
    expect(unsafeFactoryInquiry(input)).toBe(true);
});
