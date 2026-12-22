import { describe, expect, it } from 'vitest';

import { applySpecTemplate, getSpecFields } from '@/features/buyer/rfq-form-config';
import { formatSpec } from '@/lib/spec-unit';
describe('J7.11 RFQ', () => {
  it('keeps populated rows through a change of sector and back to the LED suggestion', () => {
    const lights = getSpecFields({ slug: 'den-thanh-pham' });
    const filled = applySpecTemplate([], lights);
    filled[0]!.value = '5W';
    const changed = applySpecTemplate(filled, getSpecFields(null));
    expect(changed.some((row) => row.value === '5W')).toBe(true);
    const result = applySpecTemplate(changed, lights);
    expect(result.filter((row) => row.value === '5W')).toHaveLength(1);
    expect(result[0]?.value).toBe('5W');
  });
  it('avoids repeating units on new rows and legacy values', () => {
    expect(formatSpec('5W', 'W')).toBe('5 W');
    expect(formatSpec('3500 K', 'K')).toBe('3500 K');
    expect(formatSpec('12', 'tháng')).toBe('12 tháng');
  });
});
