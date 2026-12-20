import { serviceCutoff } from './sourcing-buyers.service';

describe('J6.1 rolling service period', () => {
  it.each([
    ['2024-02-29', '2023-02-28'],
    ['2025-02-28', '2024-02-28'],
    ['2026-12-21', '2025-12-21'],
  ])('keeps the UTC time of day for %s', (date, expected) => {
    const time = 'T23:59:00.123Z';
    const now = new Date(date + time);
    expect(serviceCutoff(now).toISOString()).toBe(expected + time);
    expect(now.toISOString()).toBe(date + time);
  });
});
