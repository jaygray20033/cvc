import { CN_EXCEL_MIMES } from '@cvc/shared';
// Real MIME detection from magic bytes (P2.17). Only the declared types the
// file service accepts are recognized here; anything else is 'unknown'.

export type DetectedMime =
  | 'image/jpeg'
  | 'image/png'
  | 'image/webp'
  | 'application/pdf'
  | (typeof CN_EXCEL_MIMES)[number]
  | 'application/xml'
  | 'video/mp4'
  | 'video/webm'
  | 'unknown';

export function detectMime(bytes: Buffer): DetectedMime {
  if (bytes.length >= 512 && bytes.subarray(0, 8).equals(Buffer.from('d0cf11e0a1b11ae1', 'hex'))) {
    // A compound document alone could also be Word. Require an Excel directory stream.
    for (let i = 512; i + 128 <= bytes.length; i += 128) {
      const size = bytes.readUInt16LE(i + 64);
      if (bytes[i + 66] !== 2 || size < 4 || size > 64) continue;
      const name = bytes.toString('utf16le', i, i + size - 2);
      if (name === 'Workbook' || name === 'Book') return CN_EXCEL_MIMES[0];
    }
  }
  if (bytes.length >= 22 && bytes.readUInt32LE(0) === 0x04034b50 && isSpreadsheetZip(bytes))
    return CN_EXCEL_MIMES[1];
  // JPEG: FF D8 FF
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  // WEBP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  // PDF: %PDF
  if (bytes.subarray(0, 4).toString('ascii') === '%PDF') {
    return 'application/pdf';
  }
  // MP4: ISO BMFF `ftyp` box at bytes 4..8
  if (bytes.length >= 12 && bytes.subarray(4, 8).toString('ascii') === 'ftyp') {
    return 'video/mp4';
  }
  // WebM: EBML header 1A 45 DF A3
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  ) {
    return 'video/webm';
  }
  // XML (P5.20 e-invoice XML): optional UTF-8 BOM (EF BB BF) + leading whitespace + <?xml
  if (bytes.length >= 5) {
    const start =
      bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
        ? bytes.subarray(3, 64)
        : bytes.subarray(0, 64);
    const prefix = start.toString('utf8').trimStart();
    if (prefix.startsWith('<?xml')) {
      return 'application/xml';
    }
  }
  return 'unknown';
}

// Read only the directory. Never inflate supplier-provided archives during MIME detection.
function isSpreadsheetZip(bytes: Buffer): boolean {
  const end = bytes.lastIndexOf(Buffer.from('504b0506', 'hex'));
  if (
    end < 0 ||
    end + 22 > bytes.length ||
    end + 22 + bytes.readUInt16LE(end + 20) !== bytes.length
  )
    return false;
  let pos = bytes.readUInt32LE(end + 16);
  const count = bytes.readUInt16LE(end + 10);
  let types = false,
    workbook = false,
    sheet = false;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > end || bytes.readUInt32LE(pos) !== 0x02014b50) return false;
    const offset = bytes.readUInt32LE(pos + 42),
      length = bytes.readUInt16LE(pos + 28);
    if (
      offset + 30 + length > pos ||
      bytes.readUInt32LE(offset) !== 0x04034b50 ||
      bytes.readUInt16LE(offset + 26) !== length ||
      pos + 46 + length > end
    )
      return false;
    const name = bytes.toString('utf8', pos + 46, pos + 46 + length);
    if (
      bytes.toString('utf8', offset + 30, offset + 30 + length) !== name ||
      /vbaProject\.bin$/i.test(name)
    )
      return false;
    if (name === '[Content_Types].xml') types = true;
    if (name === 'xl/workbook.xml') workbook = true;
    if (/^xl\/worksheets\/[^/]+\.xml$/.test(name)) sheet = true;
    pos += 46 + length + bytes.readUInt16LE(pos + 30) + bytes.readUInt16LE(pos + 32);
  }
  return pos === end && types && workbook && sheet;
}
