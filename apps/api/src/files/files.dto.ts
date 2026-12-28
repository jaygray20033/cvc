import { CN_EXCEL_MIMES, CN_QUOTE_MIMES, cnQuoteFileLimit } from '@cvc/shared';
import { z } from 'zod';

// Purposes gate which file types are allowed (extend as modules land).
export const FILE_PURPOSES = [
  'kyc',
  'payment_proof',
  'payout_proof',
  'withdrawal_proof',
  'fx_voucher',
  'shipping_proof',
  'invoice_doc',
  'sample_photo',
  'product_image',
  'banner_image',
  'store_image',
  'store_doc',
  'general',
  'cn_quote',
  'cn_company',
] as const;
export type FilePurpose = (typeof FILE_PURPOSES)[number];

export const FILE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'application/xml',
  ...CN_EXCEL_MIMES,
  'video/mp4',
  'video/webm',
] as const;

// Size limits per type (P2.17 defaults; overridden at runtime by the
// settings keys files.maxImageMb / files.maxPdfMb since P2.22).
export const SIZE_LIMITS: Record<string, number> = {
  'image/jpeg': 5 * 1024 * 1024,
  'image/png': 5 * 1024 * 1024,
  'image/webp': 5 * 1024 * 1024,
  'application/pdf': 10 * 1024 * 1024,
  [CN_EXCEL_MIMES[0]]: 15 * 1024 * 1024,
  [CN_EXCEL_MIMES[1]]: 15 * 1024 * 1024,
  'application/xml': 5 * 1024 * 1024,
  'video/mp4': 25 * 1024 * 1024,
  'video/webm': 25 * 1024 * 1024,
};

// True when the declared MIME is an image kind (drives the MB setting).
export function isImageMime(mime: string): boolean {
  return mime.startsWith('image/');
}

export const companyLimitMb = (mime: string) =>
  mime === 'application/pdf'
    ? 25
    : ['image/jpeg', 'image/png', 'image/webp'].includes(mime)
      ? 15
      : 0;

export const presignFileSchema = z
  .object({
    purpose: z.enum(FILE_PURPOSES).default('general'),
    mime: z.enum(FILE_MIME_TYPES),
    sizeBytes: z
      .number()
      .int()
      .positive()
      .max(50 * 1024 * 1024),
  })
  .refine(
    ({ purpose, mime, sizeBytes }) =>
      purpose !== 'cn_company' || sizeBytes <= companyLimitMb(mime) * 1024 * 1024,
    {
      path: ['sizeBytes'],
      message: 'Hồ sơ NCC chỉ nhận PDF tối đa 25 MB hoặc ảnh JPEG, PNG, WebP tối đa 15 MB.',
    },
  )
  .refine(
    ({ purpose, mime, sizeBytes }) =>
      purpose === 'cn_quote'
        ? CN_QUOTE_MIMES.includes(mime) && sizeBytes <= cnQuoteFileLimit(mime)
        : !CN_EXCEL_MIMES.some((excel) => excel === mime),
    { path: ['mime'], message: 'Định dạng hoặc dung lượng tệp báo giá không hợp lệ.' },
  )
  .refine((input) => input.mime !== 'application/xml' || input.purpose === 'invoice_doc', {
    message: 'Định dạng XML chỉ được phép tải lên cho chứng từ hóa đơn điện tử (invoice_doc).',
    path: ['mime'],
  })
  .refine((input) => !input.mime.startsWith('video/') || input.purpose === 'general', {
    message: 'Định dạng video chỉ được phép tải lên cho tệp đính kèm chung (chat / khiếu nại).',
    path: ['mime'],
  })
  .refine(
    (input) =>
      !['sample_photo', 'product_image', 'banner_image', 'store_image'].includes(input.purpose) ||
      isImageMime(input.mime),
    {
      message:
        'Ảnh sản phẩm / gian hàng / banner đối tác phải thuộc định dạng ảnh (JPEG/PNG/WebP).',
      path: ['mime'],
    },
  )
  .refine((input) => input.purpose !== 'store_doc' || input.mime === 'application/pdf', {
    message: 'Chứng chỉ gian hàng (store_doc) chỉ chấp nhận định dạng PDF (application/pdf).',
    path: ['mime'],
  });
export type PresignFileInput = z.infer<typeof presignFileSchema>;

export class PresignFileDto {
  static schema = presignFileSchema;
  purpose!: PresignFileInput['purpose'];
  mime!: PresignFileInput['mime'];
  sizeBytes!: number;
}
