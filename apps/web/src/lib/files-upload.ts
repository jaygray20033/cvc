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

/**
 * Shared 3-step presigned S3 upload flow (`POST /files/presign` -> `PUT` -> `POST /files/:id/confirm`).
 * Never routes raw file bytes through JSON payloads.
 */
export async function uploadPlatformFile(
  file: File,
  purpose: UploadFilePurpose = 'general',
  onProgress?: (pct: number) => void,
): Promise<UploadedFileResult> {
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
