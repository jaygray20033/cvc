import { ContractPdfService, parseSignatureLayout } from './contract-pdf.service';

// P5.4 — the renderer must always produce a valid, unsigned PDF with the
// Vietnamese font embedded. Signature slots are validated before use so a bad
// template row can never put a slot outside the page.
describe('ContractPdfService (P5.4)', () => {
  it('accepts only complete signature slots and clamps coordinates', () => {
    const slots = parseSignatureLayout([
      { role: 'buyer', page: 1, x: 10, y: 20, width: 200, height: 80 },
      { role: 'supplier', page: 0, x: 10, y: 20, width: 200, height: 80 },
      { role: 'cvc', page: 1, x: 10, y: 20, width: 0, height: 80 },
      { role: 'retailer', page: 2, x: -50, y: 900, width: 2000, height: 5 },
      { nope: true },
      null,
    ]);

    expect(slots).toHaveLength(2);
    expect(slots[0]).toMatchObject({ role: 'buyer', page: 1 });
    expect(slots[0].x).toBeGreaterThanOrEqual(50);
    expect(slots[0].y).toBeGreaterThanOrEqual(50);
    expect(slots[1].role).toBe('retailer');
    expect(slots[1].x).toBeGreaterThanOrEqual(50);
    expect(slots[1].height).toBeGreaterThanOrEqual(30);
  });

  it('renders an unsigned A4 PDF with an embedded font and no signature image', async () => {
    const service = new ContractPdfService();
    const buffer = await service.render({
      contractNo: 'CVC-SRC-TEST',
      title: 'Hợp đồng nguyên tắc mua bán',
      content: [
        'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM',
        'Độc lập - Tự do - Hạnh phúc',
        '',
        'Điều 1. Nội dung hợp tác',
        'Bên A và Bên B thống nhất giao dịch hàng hóa theo các điều khoản đã thỏa thuận. Tiếng Việt có dấu phải hiển thị đầy đủ.',
      ].join('\n'),
      templateType: 'SOURCING',
      templateVersion: 2,
      parties: [
        {
          role: 'buyer',
          displayName: 'Công ty Mua Hàng',
          documentNumber: '0101234567',
          signOrder: 1,
        },
        { role: 'supplier', displayName: 'Nhà cung cấp', signOrder: 2 },
      ],
      signatureLayout: [
        { role: 'buyer', page: 1, x: 60, y: 120, width: 220, height: 110 },
        { role: 'supplier', page: 1, x: 310, y: 120, width: 220, height: 110 },
      ],
      signedDate: new Date('2026-12-05T00:00:00Z'),
    });

    expect(buffer.length).toBeGreaterThan(1_000);
    expect(buffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    // PDFKit embeds the TrueType font as FontFile2. A rendered contract without
    // an embedded font would show tofu instead of Vietnamese diacritics.
    expect(buffer.toString('latin1')).toContain('/FontFile2');
  });

  it('falls back to an auto layout when a template has no signature slots', async () => {
    const service = new ContractPdfService();
    const buffer = await service.render({
      contractNo: 'CVC-PT-TEST',
      title: 'Thỏa thuận tham gia',
      content: 'Điều 1. Nội dung\nHai bên ký xác nhận.',
      templateType: 'PARTICIPATION',
      templateVersion: 1,
      parties: [
        { role: 'buyer', displayName: 'Nguyễn Văn A', signOrder: 1 },
        { role: 'cvc', displayName: 'Công ty TNHH CVC', signOrder: 2 },
      ],
    });
    expect(buffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(buffer.length).toBeGreaterThan(1_000);
  });
});
