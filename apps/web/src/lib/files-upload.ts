import { apiRequest, uploadToPresignedUrl } from '@/lib/api-client';

export type UploadFilePurpose =
  | 'kyc'
  | 'payment_proof'
  | 'payout_proof'
  | 'withdrawal_proof'
  | 'fx_voucher'
  | 'shipping_proof'
  | 'invoice_doc'
  | 'sample_photo'
  | 'product_image'
  | 'banner_image'
  | 'store_image'
  | 'store_doc'
  | 'cn_quote'
  | 'cn_company'
  | 'general';

export interface UploadedFileResult {
  fileId: string;
  name: string;
  mime: string;
  sizeBytes: number;
  isPublic: boolean;
}

// Browsers infer MIME from the extension. Match the three supported raster
// signatures before signing. The API still checks the uploaded bytes.
export async function normalizeUploadImage(file: File): Promise<File> {
  if (!['image/webp', 'image/jpeg', 'image/png'].includes(file.type)) return file;
  const header = file.slice(0, 12);
  const bytes = new Uint8Array(
    await (typeof header.arrayBuffer === 'function'
      ? header.arrayBuffer()
      : new Promise<ArrayBuffer>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as ArrayBuffer);
          reader.onerror = () => reject(reader.error);
          reader.readAsArrayBuffer(header);
        })),
  );
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const actual = hex.startsWith('ffd8ff')
    ? 'image/jpeg'
    : hex.startsWith('89504e470d0a1a0a')
      ? 'image/png'
      : /^52494646.{8}57454250/.test(hex)
        ? 'image/webp'
        : null;
  if (!actual || actual === file.type) return file;
  const ext = actual === 'image/jpeg' ? 'jpg' : actual.slice(6);
  return new File([file], file.name.replace(/\.[^.]+$/, '') + '.' + ext, {
    type: actual,
    lastModified: file.lastModified,
  });
}

/**
 * Shared 3-step presigned S3 upload flow (`POST /files/presign` -> `PUT` -> `POST /files/:id/confirm`).
 * Never routes raw file bytes through JSON payloads.
 */
export async function uploadPlatformFile(
  file: File,
  purpose: UploadFilePurpose = 'general',
  onProgress?: (pct: number) => void,
): Promise<UploadedFileResult> {
  file = await normalizeUploadImage(file);
  const presigned = await apiRequest<{
    fileId: string;
    bucket: string;
    isPublic: boolean;
    uploadUrl: string;
    expiresIn: number;
  }>('/api/v1/files/presign', {
    method: 'POST',
    body: {
      purpose,
      mime: file.type || 'application/octet-stream',
      sizeBytes: file.size,
    },
  });

  await uploadToPresignedUrl(
    presigned.uploadUrl,
    file,
    file.type || 'application/octet-stream',
    onProgress,
  );

  await apiRequest(`/api/v1/files/${encodeURIComponent(presigned.fileId)}/confirm`, {
    method: 'POST',
  });

  return {
    fileId: presigned.fileId,
    name: file.name,
    mime: file.type,
    sizeBytes: file.size,
    isPublic: presigned.isPublic,
  };
}

export function getPrivateFileDownloadLink(fileId: string) {
  return apiRequest<{ url: string; expiresIn: number }>(
    `/api/v1/files/${encodeURIComponent(fileId)}/download`,
  );
}
