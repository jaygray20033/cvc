import {
  buildVietQrPayload,
  crc16CcittFalse,
  formatOrderPaymentReference,
  formatVietQrAmount,
  parseVietQrPayload,
  resolveBankBin,
  sanitizeVietQrText,
} from '@cvc/shared';
import sharp from 'sharp';

import { QrCode, QrEcc, renderQrPng, renderQrSvg, renderQrSvgDataUrl } from './qr-code';

// P5.10 unit tests: EMVCo/NAPAS 247 VietQR specification compliance,
// CRC-16/CCITT-FALSE, bank BIN directory, payment reference codes, and QR SVG/PNG rendering.
describe('VietQR & server-side QR generation (P5.10)', () => {
  it('computes standard CRC-16/CCITT-FALSE checksum', () => {
    expect(crc16CcittFalse('123456789')).toBe('29B1');
  });

  it('resolves official 6-digit NAPAS BIN from BIN, bank code, or bank name', () => {
    expect(resolveBankBin({ bankBin: '970436' })).toBe('970436');
    expect(resolveBankBin({ bankCode: 'VCB' })).toBe('970436');
    expect(resolveBankBin({ bankCode: 'tcb' })).toBe('970407');
    expect(resolveBankBin({ bankName: 'Ngân hàng TMCP Ngoại thương Vietcombank' })).toBe('970436');
    expect(resolveBankBin({ bankName: 'Ngân hàng Quân đội MB' })).toBe('970422');
    expect(resolveBankBin({ bankName: 'Techcombank' })).toBe('970407');
    expect(resolveBankBin({ bankName: 'Unknown Overseas Bank' })).toBeNull();
  });

  it('builds a spec-compliant dynamic VietQR payload that round-trips exact amount and memo', () => {
    const payload = buildVietQrPayload({
      bankBin: '970436',
      accountNo: '1012345678',
      amount: '1500000.00',
      content: 'CVC-ORD-000123-C1',
    });

    const parsed = parseVietQrPayload(payload);
    expect(parsed.crcValid).toBe(true);
    expect(parsed.payloadFormat).toBe('01');
    expect(parsed.initiationMethod).toBe('12');
    expect(parsed.guid).toBe('A000000727');
    expect(parsed.bankBin).toBe('970436');
    expect(parsed.accountNo).toBe('1012345678');
    expect(parsed.serviceCode).toBe('QRIBFTTA');
    expect(parsed.currency).toBe('704');
    expect(parsed.amount).toBe('1500000');
    expect(parsed.countryCode).toBe('VN');
    expect(parsed.content).toBe('CVC-ORD-000123-C1');

    // Tampering any digit breaks the CRC check.
    const tampered = `${payload.slice(0, -1)}${payload.endsWith('0') ? '1' : '0'}`;
    expect(parseVietQrPayload(tampered).crcValid).toBe(false);
  });

  it('sanitizes Vietnamese diacritics in transfer content and formats amounts cleanly', () => {
    expect(sanitizeVietQrText('Thanh toán đặt cọc đơn #123')).toBe('Thanh toan dat coc don 123');
    expect(formatVietQrAmount('2500000.00')).toBe('2500000');
    expect(formatVietQrAmount('1000.50')).toBe('1000.5');
    expect(() => formatVietQrAmount('0')).toThrow();
    expect(() => formatVietQrAmount('-100')).toThrow();
    expect(() =>
      buildVietQrPayload({ bankBin: '123', accountNo: '1012345678', amount: 1000 }),
    ).toThrow();
  });

  it('formats unique bank-safe order payment reference codes (<= 32 chars)', () => {
    expect(formatOrderPaymentReference('CVC-ORD-000123', 'DEPOSIT', 1)).toBe('CVC-ORD-000123-C1');
    expect(formatOrderPaymentReference('CVC-ORD-000123', 'DEPOSIT', 2)).toBe('CVC-ORD-000123-C2');
    expect(formatOrderPaymentReference('CVC-ORD-000123', 'FINAL', 1)).toBe('CVC-ORD-000123-F1');
    expect(formatOrderPaymentReference('CVC-ORD-000123', 'SAMPLE_FEE', 1)).toBe(
      'CVC-ORD-000123-S1',
    );
    const longRef = formatOrderPaymentReference(
      'VERY-LONG-ORDER-NUMBER-1234567890-EXTRA',
      'DEPOSIT',
      12,
    );
    expect(longRef.length).toBeLessThanOrEqual(32);
    expect(longRef.startsWith('CVC-')).toBe(true);
    expect(longRef.endsWith('-C12')).toBe(true);
  });

  it('renders scannable server-side QR matrix, SVG, data URL, and PNG without paid APIs', async () => {
    const payload = buildVietQrPayload({
      bankBin: '970407',
      accountNo: '19036543210011',
      amount: 750_000,
      content: 'CVC-ORD-000999-C1',
    });

    const qr = QrCode.encodeText(payload, QrEcc.MEDIUM);
    expect(qr.size).toBeGreaterThanOrEqual(29);
    // Top-left, top-right, bottom-left finder centers must be dark.
    expect(qr.getModule(3, 3)).toBe(true);
    expect(qr.getModule(qr.size - 4, 3)).toBe(true);
    expect(qr.getModule(3, qr.size - 4)).toBe(true);

    const svg = renderQrSvg(payload);
    expect(svg).toContain('<svg ');
    expect(svg).toContain('<path d="M');
    const dataUrl = renderQrSvgDataUrl(svg);
    expect(dataUrl.startsWith('data:image/svg+xml;base64,')).toBe(true);

    const png = await renderQrPng(payload, { sizePx: 384 });
    expect(png.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const meta = await sharp(png).metadata();
    expect(meta.format).toBe('png');
    expect(meta.width).toBe(384);
    expect(meta.height).toBe(384);
  });
});
