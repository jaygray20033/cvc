import { formatDateVn, formatVnd, renderContractTemplate } from './participation-contract';

// P4.32 — contract rendering helpers (pure).
describe('participation contract rendering (P4.32)', () => {
  it('fills known placeholders and keeps unknown ones visible', () => {
    const content = 'Số lượng: {{units}} — {{ totalAmount }} {{currency}} — {{unknownField}}';
    expect(
      renderContractTemplate(content, { units: 12, totalAmount: '1.200.000', currency: 'VND' }),
    ).toBe('Số lượng: 12 — 1.200.000 VND — {{unknownField}}');
  });

  it('treats empty or missing values as unfilled', () => {
    expect(renderContractTemplate('A={{a}} B={{b}}', { a: '', b: null })).toBe('A={{a}} B={{b}}');
  });

  it('formats VND with dot separators and dates the Vietnamese way', () => {
    expect(formatVnd(1200000)).toBe('1.200.000');
    expect(formatVnd('1200000.4')).toBe('1.200.000');
    expect(formatDateVn(new Date(Date.UTC(2026, 10, 30)))).toMatch(/\d{2}\/\d{2}\/2026/);
  });
});
