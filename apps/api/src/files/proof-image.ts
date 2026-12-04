// P5.11 — Image readability check and text-preserving compression for payment
// proof uploads. Validates real decodable image format, enforces minimum pixel
// dimensions so receipt text stays legible, normalizes EXIF orientation, and
// compresses without chroma-subsampling blur (JPEG 4:4:4, lossless PNG, high-Q WebP).

export type ProofImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

export class ProofImageValidationError extends Error {
  constructor(
    public readonly code: 'INVALID_IMAGE_CONTENT' | 'PROOF_IMAGE_TOO_SMALL',
    message: string,
  ) {
    super(message);
    this.name = 'ProofImageValidationError';
  }
}

export interface ProofImageOptions {
  minWidth: number;
  minHeight: number;
  maxDimension: number;
}

export interface ProofImageResult {
  buffer: Buffer;
  width: number;
  height: number;
  compressed: boolean;
  originalSizeBytes: number;
  sizeBytes: number;
}

const MIME_TO_SHARP_FORMAT: Record<ProofImageMime, string> = {
  'image/jpeg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export async function inspectAndCompressProofImage(
  bytes: Buffer,
  mime: ProofImageMime,
  options: ProofImageOptions,
): Promise<ProofImageResult> {
  const sharp = (await import('sharp')).default;

  let meta: { width?: number; height?: number; format?: string; orientation?: number };
  try {
    meta = await sharp(bytes, { failOn: 'error' }).metadata();
  } catch {
    throw new ProofImageValidationError(
      'INVALID_IMAGE_CONTENT',
      'Tệp ảnh minh chứng bị lỗi hoặc không thể đọc được.',
    );
  }

  const expectedFormat = MIME_TO_SHARP_FORMAT[mime];
  if (!meta.format || meta.format !== expectedFormat || !meta.width || !meta.height) {
    throw new ProofImageValidationError(
      'INVALID_IMAGE_CONTENT',
      'Nội dung ảnh minh chứng không hợp lệ hoặc không khớp định dạng.',
    );
  }

  // EXIF orientations 5..8 rotate the image 90/270 degrees, swapping width/height.
  const swapped = (meta.orientation ?? 1) >= 5 && (meta.orientation ?? 1) <= 8;
  const effectiveWidth = swapped ? meta.height : meta.width;
  const effectiveHeight = swapped ? meta.width : meta.height;

  if (effectiveWidth < options.minWidth || effectiveHeight < options.minHeight) {
    throw new ProofImageValidationError(
      'PROOF_IMAGE_TOO_SMALL',
      `Ảnh minh chứng quá nhỏ (${effectiveWidth}×${effectiveHeight}px). Kích thước tối thiểu ${options.minWidth}×${options.minHeight}px để đọc rõ chữ.`,
    );
  }

  const needsResize =
    effectiveWidth > options.maxDimension || effectiveHeight > options.maxDimension;
  const needsRotate = (meta.orientation ?? 1) > 1;

  let pipeline = sharp(bytes, { failOn: 'error' }).rotate();
  if (needsResize) {
    pipeline = pipeline.resize(options.maxDimension, options.maxDimension, {
      fit: 'inside',
      withoutEnlargement: true,
      kernel: 'lanczos3',
    });
  }

  // Text-preserving encoding: 4:4:4 JPEG avoids colored-text haloing/blur;
  // PNG stays lossless; WebP uses high quality without aggressive subsampling.
  if (mime === 'image/jpeg') {
    pipeline = pipeline.jpeg({ quality: 88, chromaSubsampling: '4:4:4', mozjpeg: true });
  } else if (mime === 'image/png') {
    pipeline = pipeline.png({ compressionLevel: 9, adaptiveFiltering: true });
  } else {
    pipeline = pipeline.webp({ quality: 88, smartSubsample: false, effort: 4 });
  }

  let output: { data: Buffer; info: { width: number; height: number } };
  try {
    output = await pipeline.toBuffer({ resolveWithObject: true });
  } catch {
    throw new ProofImageValidationError(
      'INVALID_IMAGE_CONTENT',
      'Không thể xử lý ảnh minh chứng; vui lòng chụp hoặc xuất lại ảnh.',
    );
  }

  const useCompressed = needsResize || needsRotate || output.data.length < bytes.length;
  const finalBuffer = useCompressed ? output.data : bytes;
  const finalWidth = useCompressed ? output.info.width : effectiveWidth;
  const finalHeight = useCompressed ? output.info.height : effectiveHeight;

  return {
    buffer: finalBuffer,
    width: finalWidth,
    height: finalHeight,
    compressed: useCompressed && finalBuffer.length < bytes.length,
    originalSizeBytes: bytes.length,
    sizeBytes: finalBuffer.length,
  };
}
