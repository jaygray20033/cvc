import { CN_EXCEL_MIMES, CN_REQUIREMENTS } from '@cvc/shared';

import { presignFileSchema } from '../files/files.dto';
import { detectMime } from '../files/magic-bytes';
import { buildReportXlsx } from '../reports/report-export';
import { fulfillmentSchema } from './cn-fulfillment';

const ok = { available: true };
const offer = { sample: ok, packaging: ok, documents: ok };
describe('K5.6 per-requirement exceptions', () => {
  it.each(CN_REQUIREMENTS)('requires a separate response, reason and alternative for %s', (key) => {
    for (const row of [
      undefined,
      {},
      { available: false, reason: 'x' },
      { available: false, alternative: 'y' },
      { available: false, reason: ' ', alternative: 'y' },
    ])
      expect(fulfillmentSchema.safeParse({ ...offer, [key]: row }).success).toBe(false);
    expect(
      fulfillmentSchema.safeParse({
        ...offer,
        [key]: { available: false, reason: 'x', alternative: 'y' },
      }).success,
    ).toBe(true);
  });
  it('allows no fee or zero but not negative or stale fees', () => {
    for (const sampleFeeCny of [undefined, '0', '0.01', '12.3456'])
      expect(fulfillmentSchema.safeParse({ ...offer, sampleFeeCny }).success).toBe(true);
    for (const sampleFeeCny of [-1, '-1', '1e3', '0.00001', ''])
      expect(fulfillmentSchema.safeParse({ ...offer, sampleFeeCny }).success).toBe(false);
    expect(
      fulfillmentSchema.safeParse({
        ...offer,
        sample: { available: false, reason: 'x', alternative: 'y' },
        sampleFeeCny: '0',
      }).success,
    ).toBe(false);
  });
  it('limits new uploads to private purpose and each format limit', () => {
    for (const mime of [
      ...CN_EXCEL_MIMES,
      'application/pdf',
      'image/png',
      'image/jpeg',
      'image/webp',
    ]) {
      const sizeBytes =
        (mime.startsWith('image/') ? 5 : mime === 'application/pdf' ? 10 : 15) * 1024 * 1024;
      expect(presignFileSchema.safeParse({ purpose: 'cn_quote', mime, sizeBytes }).success).toBe(
        true,
      );
      expect(
        presignFileSchema.safeParse({ purpose: 'cn_quote', mime, sizeBytes: sizeBytes + 1 })
          .success,
      ).toBe(false);
    }
    for (const mime of CN_EXCEL_MIMES)
      expect(presignFileSchema.safeParse({ purpose: 'general', mime, sizeBytes: 1 }).success).toBe(
        false,
      );
  });
  it('recognizes workbook metadata, not arbitrary archives or compound documents', () => {
    const book = buildReportXlsx({ title: 'Test', subtitle: '', tables: [] });
    expect(detectMime(book)).toBe(CN_EXCEL_MIMES[1]);
    expect(detectMime(book.subarray(0, 200))).toBe('unknown');
    const ole = Buffer.alloc(1024);
    Buffer.from('d0cf11e0a1b11ae1', 'hex').copy(ole);
    expect(detectMime(ole)).toBe('unknown');
    ole.write('Workbook', 512, 'utf16le');
    ole.writeUInt16LE(18, 576);
    ole[578] = 2;
    expect(detectMime(ole)).toBe(CN_EXCEL_MIMES[0]);
  });
});
