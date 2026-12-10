import {
  findCompanyProfileProblems,
  normalizeCompanyCapabilities,
  normalizeCompanyProfileGroups,
  pruneCompanyProfileGroups,
} from '@cvc/shared';

import { detectStorefrontContactViolation } from './suppliers.service';

// H2 — dynamic company profile rules shared by API and web.
describe('H2 company profile helpers', () => {
  it('normalizes capabilities to known codes, de-duplicated, canonical order', () => {
    expect(normalizeCompanyCapabilities(['OEM', 'SAMPLE_MAKING', 'OEM', 'HACK', 7])).toEqual([
      'SAMPLE_MAKING',
      'OEM',
    ]);
    expect(normalizeCompanyCapabilities(null)).toEqual([]);
  });

  it('keeps standard keys only when valid and enforces limits', () => {
    const groups = normalizeCompanyProfileGroups([
      {
        key: 'intro',
        title: 'Giới thiệu',
        fields: [
          { key: 'workingLanguages', label: 'Ngôn ngữ', value: 'Tiếng Trung' },
          { key: 'notAStandardField', label: 'Tự thêm', value: 'x' },
        ],
        attachmentFileIds: ['a', 'a', 'b', 'c', 'd', 'e', 'f'],
      },
      { key: 'evil', title: '', fields: [] },
      { title: 'Phòng thí nghiệm', fields: [{ label: 'Thiết bị', value: 'Máy đo' }] },
      'junk',
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0]!.fields[0]).toEqual({
      key: 'workingLanguages',
      label: 'Ngôn ngữ',
      value: 'Tiếng Trung',
    });
    // Unknown field key becomes a custom field.
    expect(groups[0]!.fields[1]).toEqual({ label: 'Tự thêm', value: 'x' });
    expect(groups[0]!.attachmentFileIds).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(groups[1]).toMatchObject({ title: 'Phòng thí nghiệm' });
    expect(groups[1]!.key).toBeUndefined();

    const many = Array.from({ length: 30 }, (_, i) => ({ title: `M${i}`, fields: [] }));
    expect(normalizeCompanyProfileGroups(many)).toHaveLength(20);
  });

  it('hides empty fields and empty sections in the public view', () => {
    const pruned = pruneCompanyProfileGroups(
      normalizeCompanyProfileGroups([
        {
          key: 'factory',
          title: 'Nhà xưởng',
          fields: [
            { key: 'factoryArea', label: 'Diện tích', value: '' },
            { key: 'productionLines', label: 'Dây chuyền', value: '6' },
          ],
        },
        {
          key: 'quality',
          title: 'QC',
          fields: [{ key: 'inspectionProcess', label: 'x', value: ' ' }],
        },
        { title: 'Ảnh', fields: [], attachmentFileIds: ['f1'] },
      ]),
    );
    expect(pruned.map((g) => g.key ?? g.title)).toEqual(['factory', 'Ảnh']);
    expect(pruned[0]!.fields).toEqual([
      { key: 'productionLines', label: 'Dây chuyền', value: '6' },
    ]);
  });

  it('requires a name for filled custom fields and custom sections', () => {
    const problems = findCompanyProfileProblems([
      { title: '', fields: [{ label: '', value: 'có nội dung' }], attachmentFileIds: [] },
      {
        key: 'intro',
        title: 'Giới thiệu',
        fields: [{ label: '', value: 'x' }],
        attachmentFileIds: [],
      },
      { title: '', fields: [{ label: '', value: '' }], attachmentFileIds: [] },
    ]);
    expect(problems).toEqual([
      { groupIndex: 0, code: 'GROUP_TITLE_REQUIRED' },
      { groupIndex: 0, fieldIndex: 0, code: 'FIELD_LABEL_REQUIRED' },
      { groupIndex: 1, fieldIndex: 0, code: 'FIELD_LABEL_REQUIRED' },
    ]);
  });

  it('contact filter catches phone/email/WeChat typed into a custom profile field', () => {
    expect(detectStorefrontContactViolation('Liên hệ: 0987 654 321')).not.toBeNull();
    expect(detectStorefrontContactViolation('sales@factory.cn')).not.toBeNull();
    expect(detectStorefrontContactViolation('WeChat: abc123')).not.toBeNull();
    expect(detectStorefrontContactViolation('Máy đo độ bền kéo, tủ thử lão hóa')).toBeNull();
  });
});
