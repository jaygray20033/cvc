// Real MIME detection from magic bytes (P2.17). Only the declared types the
// file service accepts are recognized here; anything else is 'unknown'.

export type DetectedMime =
  | 'image/jpeg'
  | 'image/png'
  | 'image/webp'
  | 'application/pdf'
  | 'application/xml'
  | 'video/mp4'
  | 'video/webm'
  | 'unknown';

export function detectMime(bytes: Buffer): DetectedMime {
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
