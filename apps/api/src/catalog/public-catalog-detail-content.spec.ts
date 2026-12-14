import { normalizeProductOptions, PublicCatalogService } from './public-catalog.service';

// H1.4 — product detail content exposed by the public catalog.
describe('PublicCatalogService — H1.4 product detail content', () => {
  const service = new PublicCatalogService(
    {} as never,
    {} as never,
    {} as never,
    { get: () => undefined } as never,
  );

  const baseRow = {
    id: 'p1',
    sku: 'CVC-BOX-700',
    name: 'Hộp cơm bã mía',
    spec: 'Bã mía tự hủy',
    moq: 1000,
    leadTimeDays: 20,
    publishedAt: new Date('2026-12-01T00:00:00Z'),
    category: { id: 'c1', name: 'Bao bì', slug: 'bao-bi' },
    images: [],
    specs: [{ key: 'Chất liệu', value: 'Bã mía', sortIndex: 0 }],
    // Internal columns that must never leak even if a query selects them.
    priceRef: 12.5,
    currency: 'CNY',
    supplierProducts: [],
  };

  it('exposes description, options, packaging, delivery, certification and https video', () => {
    const mapped = service.mapProduct({
      ...baseRow,
      description: 'Hộp dùng một lần',
      options: [{ label: 'Dung tích', values: ['500 ml', '700 ml'] }],
      packagingInfo: '50 hộp / túi',
      deliveryInfo: 'FOB Ninh Ba',
      certificationInfo: 'FDA',
      videoUrl: 'https://video.example.com/box.mp4',
    } as never);

    expect(mapped.description).toBe('Hộp dùng một lần');
    expect(mapped.options).toEqual([{ label: 'Dung tích', values: ['500 ml', '700 ml'] }]);
    expect(mapped.packagingInfo).toBe('50 hộp / túi');
    expect(mapped.deliveryInfo).toBe('FOB Ninh Ba');
    expect(mapped.certificationInfo).toBe('FDA');
    expect(mapped.videoUrl).toBe('https://video.example.com/box.mp4');

    const raw = JSON.stringify(mapped);
    expect(raw).not.toContain('priceRef');
    expect(raw).not.toContain('currency');
    expect(raw).not.toMatch(/supplierId|costPrice/);
  });

  it('drops non-https video links (javascript:, http:, garbage)', () => {
    for (const videoUrl of ['javascript:alert(1)', 'http://insecure.example/v.mp4', 'not a url']) {
      const mapped = service.mapProduct({ ...baseRow, videoUrl } as never);
      expect(mapped.videoUrl).toBeNull();
    }
  });

  it('omits workbook purchase prices while preserving technical details', () => {
    const variantPrice = 'Giá 110V (công suất 80%): 1234 NDT';
    const addOnPrice = 'Thêm màn hình điều khiển: +567 CNY.';
    const mapped = service.mapProduct({
      ...baseRow,
      spec: 'Điện áp: AC110V • ' + variantPrice,
      description: 'Điện áp: AC110V\n' + variantPrice,
      packagingInfo: '1 bộ / thùng\nPhí đóng gói: 800 RMB',
      deliveryInfo: 'FOB Ninh Ba\n' + addOnPrice,
      options: [
        { label: 'Điện áp', values: ['AC110V', 'AC220V', 'AC220V: ￥998'] },
        { label: 'Giá bản ghép song song', values: ['4321'] },
      ],
      specs: [
        { key: 'Giá đỡ', value: 'Thép', sortIndex: 0 },
        { key: 'Giá 110V (công suất 80%)', value: '1234 NDT', sortIndex: 1 },
        { key: 'Thông tin', value: addOnPrice, sortIndex: 2 },
      ],
    });

    expect(mapped.spec).toBe('Điện áp: AC110V');
    expect(mapped.description).toBe('Điện áp: AC110V');
    expect(mapped.packagingInfo).toBe('1 bộ / thùng');
    expect(mapped.deliveryInfo).toBe('FOB Ninh Ba');
    expect(mapped.options).toEqual([{ label: 'Điện áp', values: ['AC110V', 'AC220V'] }]);
    expect(mapped.specs).toEqual([{ key: 'Giá đỡ', value: 'Thép' }]);
  });

  it('returns empty/null detail fields for older rows without the new columns', () => {
    const mapped = service.mapProduct(baseRow as never);
    expect(mapped.options).toEqual([]);
    expect(mapped.description).toBeNull();
    expect(mapped.videoUrl).toBeNull();
  });

  it('normalizeProductOptions keeps only well-formed {label, values[]} entries', () => {
    expect(normalizeProductOptions(null)).toEqual([]);
    expect(normalizeProductOptions('x')).toEqual([]);
    expect(
      normalizeProductOptions([
        { label: ' Dung tích ', values: [' 500 ml ', '', 7, '700 ml'] },
        { label: '', values: ['a'] },
        { label: 'Màu', values: [] },
        { values: ['x'] },
        'junk',
      ]),
    ).toEqual([{ label: 'Dung tích', values: ['500 ml', '700 ml'] }]);
    const many = Array.from({ length: 8 }, (_, i) => ({ label: `L${i}`, values: ['v'] }));
    expect(normalizeProductOptions(many)).toHaveLength(5);
  });
});
