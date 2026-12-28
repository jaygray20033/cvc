import { expect, it, vi } from 'vitest';

import { apiRequest, uploadToPresignedUrl } from '@/lib/api-client';
import { normalizeUploadImage, uploadPlatformFile } from '@/lib/files-upload';
vi.mock('@/lib/api-client', () => ({ apiRequest: vi.fn(), uploadToPresignedUrl: vi.fn() }));
it('signs and uploads camera JPEG bytes saved as WebP with their true type', async () => {
  vi.mocked(apiRequest).mockResolvedValueOnce({ fileId: 'id', uploadUrl: 'url', isPublic: false });
  const input = new File([new Uint8Array([255, 216, 255, 224])], '厂房.webp', {
    type: 'image/webp',
  });
  const result = await uploadPlatformFile(input, 'cn_company');
  expect(result.name).toBe('厂房.jpg');
  expect(apiRequest).toHaveBeenCalledWith(
    '/api/v1/files/presign',
    expect.objectContaining({ body: { purpose: 'cn_company', mime: 'image/jpeg', sizeBytes: 4 } }),
  );
  expect(uploadToPresignedUrl).toHaveBeenCalledWith(
    'url',
    expect.objectContaining({ type: 'image/jpeg', size: 4 }),
    'image/jpeg',
    undefined,
  );
});
it('never promotes unknown content to an allowed image type', async () => {
  const file = new File(['%PDF-1.5'], 'bad.jpg', { type: 'image/jpeg' });
  expect(await normalizeUploadImage(file)).toBe(file);
});
