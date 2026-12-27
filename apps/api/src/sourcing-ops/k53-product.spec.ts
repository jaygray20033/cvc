import { cnProductComparison, knownCnValue, validCnProductLink } from '@cvc/shared';
describe('K5.3 product comparison', () => {
  it('requires clarification of the missing lamp base in the nine-row customer example', () => {
    const rows = [
      ['Công suất', '5 W', '5 W'],
      ['Nhiệt độ màu', '3500 K', '3500 K'],
      ['Chất liệu vỏ', 'Nhựa bọc nhôm', '塑包铝'],
      ['Bảo hành', '12 tháng', '12 个月'],
      ['Điện áp', '220 V', '220 V'],
      ['Quang thông', '450 lm', '450 lm'],
      ['Cấp bảo vệ', 'IP65', 'IP65'],
      ['Góc chiếu sáng', '180°', '180°'],
      ['Đui đèn', 'Chưa cung cấp', '未提供'],
    ].map(([labelVi, valueVi, valueZh]) => ({ key: labelVi, labelVi, valueVi, valueZh }));
    const values = rows.map((r) => r.valueZh);
    expect(cnProductComparison(rows, values).states[8]).toBe('missing');
    values[8] = 'E27';
    expect(cnProductComparison(rows, values).complete).toBe(false);
    const corrected = rows.map((r, i) => (i === 8 ? { ...r, valueVi: 'E27', valueZh: 'E27' } : r));
    expect(cnProductComparison(corrected, values).exact).toBe(true);
    values[3] = '24 个月';
    expect(cnProductComparison(corrected, values).states[3]).toBe('different');
    expect(cnProductComparison(corrected, [...values.slice(0, 8), '未提供']).complete).toBe(false);
  });
  it.each([1, 3, 9, 17, 50])('compares %i dynamic lines in order', (n) => {
    const rows = Array.from({ length: n }, (_, i) => ({
      key: String(i),
      labelVi: 'Mục ' + i,
      valueVi: i + ' tháng',
      valueZh: i + '个月',
    }));
    const values = rows.map((r) => r.valueZh);
    expect(cnProductComparison(rows, values).exact).toBe(true);
    values[n - 1] = '99个月';
    expect(cnProductComparison(rows, values)).toMatchObject({ complete: true, exact: false });
    values[n - 1] = '待确认';
    expect(cnProductComparison(rows, values).complete).toBe(false);
    expect(cnProductComparison(rows, values.slice(1)).exact).toBe(false);
  });
  it('rejects invalid video hosts and ports before reporting readiness', () => {
    for (const url of ['https://:80', 'https://host:abc/v', 'https://host:65536', 'https://[abc'])
      expect(validCnProductLink(url)).toBe(false);
    expect(validCnProductLink('https://例子.中国/视频')).toBe(true);
  });
  it('never treats missing or unknown requirements as matched', () => {
    expect(cnProductComparison([], []).exact).toBe(false);
    for (const v of ['', '—', ' ？', '未知', 'chưa rõ', 'CHƯA XÁC NHẬN', 'TBD', 'N/A'])
      expect(knownCnValue(v)).toBe(false);
    expect(validCnProductLink('javascript:alert(1)')).toBe(false);
    expect(validCnProductLink('https://a:b@example.com')).toBe(false);
    expect(validCnProductLink('https://shop.example.com/items/1')).toBe(true);
  });
});
