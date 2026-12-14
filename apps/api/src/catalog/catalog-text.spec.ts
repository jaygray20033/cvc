import { productFields, protectText, restoreText, storeFields } from './catalog-text';

describe('I4.1 Chinese public catalog fields', () => {
  it('only collects public Chinese text and separates identity attributes from prose', () => {
    const product = {
      sku: 'TTH-15',
      name: '蓝海不锈钢保温杯 500ml',
      description: '双层真空设计',
      spec: '成本价 20元',
      costPrice: '99',
      supplierSku: '工厂机密',
      notes: '内部',
      videoUrl: 'https://private.cn',
      options: [
        { label: '颜色', values: ['天蓝色', '白色', '500ml'] },
        { label: '型号', values: ['星光'] },
      ],
      specs: [
        { key: '品牌', value: '蓝海' },
        { key: '材质', value: '不锈钢' },
        { key: '采购价', value: '内部' },
      ],
      packagingInfo: '每箱 12 件',
      deliveryInfo: '请联系微信 abc',
      certificationInfo: '符合 ISO 9001:2015 标准',
    };
    const fields = productFields(product);
    expect(fields.map((f) => f.path)).toEqual([
      'name',
      'description',
      'packagingInfo',
      'certificationInfo',
      'specs.1.key',
      'specs.1.value',
      'options.0.label',
      'options.0.values.0',
      'options.0.values.1',
    ]);
    expect(protectText(fields[0]!)).toEqual({
      text: '⟦0⟧不锈钢保温杯 ⟦1⟧',
      tokens: ['蓝海', '500ml'],
    });
    expect(restoreText(fields[0]!, 'Bình giữ nhiệt inox ⟦0⟧ ⟦1⟧')).toBe(
      'Bình giữ nhiệt inox 蓝海 500ml',
    );
    expect(protectText(fields[3]!).tokens).toEqual(['ISO 9001:2015']);
    const revised = productFields({ ...product, name: '蓝海不锈钢保温杯 750ml' });
    expect(revised[0]?.hash).not.toBe(fields[0]?.hash);
    expect(revised[1]?.hash).toBe(fields[1]?.hash);
  });

  it('keeps standard labels, legal names, attachment metadata and capability keys out of translation', () => {
    const store = {
      name: '蓝海',
      description: '蓝海制造有限公司支持 OEM 定制',
      capabilities: ['OEM'],
      draftData: { tagline: '草稿' },
      media: [{ id: 'photo', caption: '生产线' }],
      profileGroups: [
        {
          key: 'factory',
          title: '工厂',
          fields: [{ key: 'mainEquipment', label: '设备', value: '自动焊接机' }],
        },
        {
          title: '定制服务',
          attachmentFileIds: ['文件'],
          fields: [
            { label: '打样', value: '三天交付' },
            { label: '电话', value: '不公开' },
          ],
        },
      ],
    };
    const fields = storeFields(store, ['蓝海制造有限公司']);
    expect(fields.map((f) => f.path)).toEqual([
      'description',
      'media.photo.caption',
      'profileGroups.0.fields.0.value',
      'profileGroups.1.title',
      'profileGroups.1.fields.0.label',
      'profileGroups.1.fields.0.value',
    ]);
    expect(restoreText(fields[0]!, '⟦0⟧ nhận gia công ⟦1⟧')).toBe(
      '蓝海制造有限公司 nhận gia công OEM',
    );
    expect(restoreText(fields[2]!, 'Máy hàn tự động')).toBe('Máy hàn tự động');
    expect(restoreText(fields[3]!, 'Dịch vụ tùy chỉnh')).toBe('Dịch vụ tùy chỉnh');
  });

  it('preserves SKU, model, currency, units and rejects missing, altered, duplicate or unsafe output', () => {
    const field = productFields({
      sku: 'TTH-55',
      name: '水泵 TTH-55 XZ-18 3.5 kW USD',
      specs: [],
      options: null,
    })[0]!;
    expect(protectText(field).tokens).toEqual(['TTH-55', 'XZ-18', '3.5 kW', 'USD']);
    const text = 'Máy bơm ⟦0⟧ ⟦1⟧ ⟦2⟧ ⟦3⟧';
    expect(restoreText(field, text)).toBe('Máy bơm TTH-55 XZ-18 3.5 kW USD');
    for (const bad of [
      'Máy bơm',
      text + ' ⟦1⟧',
      text + ' ⟦9⟧',
      text + ' 750ml',
      text + ' a@b.vn',
      text + ' giá vốn',
    ])
      expect(() => restoreText(field, bad)).toThrow();
  });
});
