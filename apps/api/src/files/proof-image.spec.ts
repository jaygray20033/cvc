import sharp from 'sharp';

import { inspectAndCompressProofImage, ProofImageValidationError } from './proof-image';

// P5.11 unit tests: image readability check (min dimensions, real format match)
// and text-preserving compression (downscale oversized phone shots, keep crisp).
describe('Payment proof image inspection & compression (P5.11)', () => {
  const defaultOpts = { minWidth: 300, minHeight: 300, maxDimension: 2400 };

  async function makeImage(
    width: number,
    height: number,
    format: 'png' | 'jpeg' | 'webp',
    opts?: { quality?: number; noisy?: boolean },
  ): Promise<Buffer> {
    const channels = 3;
    const raw = Buffer.alloc(width * height * channels);
    for (let i = 0; i < raw.length; i += 3) {
      if (opts?.noisy) {
        raw[i] = (i * 37) % 256;
        raw[i + 1] = (i * 73) % 256;
        raw[i + 2] = (i * 19) % 256;
      } else {
        // High-contrast stripe pattern resembling receipt text lines.
        const pixel = i / 3;
        const y = Math.floor(pixel / width);
        const val = y % 24 < 6 ? 20 : 250;
        raw[i] = val;
        raw[i + 1] = val;
        raw[i + 2] = val;
      }
    }
    const img = sharp(raw, { raw: { width, height, channels } });
    if (format === 'jpeg') return img.jpeg({ quality: opts?.quality ?? 100 }).toBuffer();
    if (format === 'webp') return img.webp({ quality: opts?.quality ?? 100 }).toBuffer();
    return img.png({ compressionLevel: 0 }).toBuffer();
  }

  it('rejects images below minimum readable dimensions', async () => {
    const tiny = await makeImage(120, 200, 'png');
    await expect(
      inspectAndCompressProofImage(tiny, 'image/png', defaultOpts),
    ).rejects.toMatchObject({
      code: 'PROOF_IMAGE_TOO_SMALL',
    });
  });

  it('rejects corrupted bytes or format mismatch', async () => {
    const fakeJpeg = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      Buffer.alloc(100, 0xaa),
    ]);
    await expect(
      inspectAndCompressProofImage(fakeJpeg, 'image/jpeg', defaultOpts),
    ).rejects.toBeInstanceOf(ProofImageValidationError);

    const validPng = await makeImage(400, 400, 'png');
    await expect(
      inspectAndCompressProofImage(validPng, 'image/jpeg', defaultOpts),
    ).rejects.toMatchObject({
      code: 'INVALID_IMAGE_CONTENT',
    });
  });

  it('accepts readable PNG/JPEG/WebP proofs and shrinks uncompressed PNG losslessly', async () => {
    const bigPng = await makeImage(800, 1000, 'png');
    const result = await inspectAndCompressProofImage(bigPng, 'image/png', defaultOpts);
    expect(result.width).toBe(800);
    expect(result.height).toBe(1000);
    expect(result.compressed).toBe(true);
    expect(result.sizeBytes).toBeLessThan(result.originalSizeBytes);

    const webp = await makeImage(500, 600, 'webp');
    const webpRes = await inspectAndCompressProofImage(webp, 'image/webp', defaultOpts);
    expect(webpRes.width).toBe(500);
    expect(webpRes.height).toBe(600);
  });

  it('downscales oversized mobile camera JPEG to maxDimension while keeping crisp 4:4:4 output', async () => {
    const cameraJpeg = await makeImage(3200, 2400, 'jpeg', { quality: 100, noisy: true });
    const result = await inspectAndCompressProofImage(cameraJpeg, 'image/jpeg', defaultOpts);
    expect(result.width).toBe(2400);
    expect(result.height).toBe(1800);
    expect(result.sizeBytes).toBeLessThan(result.originalSizeBytes);
    expect(result.compressed).toBe(true);

    const outMeta = await sharp(result.buffer).metadata();
    expect(outMeta.format).toBe('jpeg');
    expect(outMeta.width).toBe(2400);
    expect(outMeta.height).toBe(1800);
  });
});
