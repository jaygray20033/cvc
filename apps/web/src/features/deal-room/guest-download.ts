import { apiDownloadBlob } from '@/lib/api-client';

export async function downloadGuestFile(path: string, token: string) {
  const { blob, filename } = await apiDownloadBlob(path, undefined, token);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
