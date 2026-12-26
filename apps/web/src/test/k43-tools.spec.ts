import { describe, expect, it } from 'vitest';

import { searchAreas } from '@/features/staff/cn-area-search';

describe('K4.3 internal directory', () => {
  it('keeps 31 distinct areas and copyable Chinese terms even without a mapped team', () => {
    const areas = searchAreas('CN10', 'ALL', '', false);
    expect(new Set(areas.map((a) => a.prov.code)).size).toBe(31);
    expect(areas.every((a) => /\p{Script=Han}/u.test(a.keyword))).toBe(true);
    expect(searchAreas('CN10', 'ALL', '', true)).toEqual([]);
  });
  it('filters Vietnamese names, cities and Chinese belts independently of the task team', () => {
    const search = (q: string) => searchAreas('CN01', 'ALL', q, false);
    expect(search('  QUANG   DONG ').map((a) => a.prov.code)).toEqual(['GD']);
    expect(search('Cổ Trấn').map((a) => a.prov.code)).toEqual(['GD']);
    expect(search('Tham Quyen')[0]?.keyword).toContain('深圳');
    expect(search('华强北')[0]?.cluster?.id).toBe('gd-shenzhen-huaqiangbei');
    expect(searchAreas('CN01', 'ALL', '华强北', true)).toEqual([]);
    expect(searchAreas('CN02', 'EAST_CENTRAL', '华强北', true)).toHaveLength(1);
    expect(searchAreas('CN02', 'WEST_NORTHEAST', '华强北', true)).toEqual([]);
  });
});
