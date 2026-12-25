import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { FilePreview } from '@/features/shared/FilePreview';
import { apiDownloadBlob, apiRequest } from '@/lib/api-client';
vi.mock('@/lib/api-client', () => ({ apiRequest: vi.fn(), apiDownloadBlob: vi.fn() }));
it('loads private previews with authentication and rechecks access on open', async () => {
  const url = '/api/v1/staff/rfq-content/id';
  const revoke = vi.fn();
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = () => 'blob:preview';
      static revokeObjectURL = revoke;
    },
  );
  try {
    vi.mocked(apiRequest)
      .mockResolvedValueOnce({ url, mime: 'image/jpeg', expiresIn: 300 })
      .mockRejectedValueOnce(new Error('403'));
    vi.mocked(apiDownloadBlob).mockResolvedValue({
      blob: new Blob(['test']),
      filename: 'test.jpg',
    });
    const view = render(
      <QueryClientProvider client={new QueryClient()}>
        <FilePreview label="image" endpoint="/file/download" />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('img')).toHaveAttribute('src', 'blob:preview');
    expect(apiDownloadBlob).toHaveBeenCalledWith(url, expect.anything());
    fireEvent.click(screen.getByRole('img'));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(apiDownloadBlob).toHaveBeenCalledTimes(1);
    view.unmount();
    await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:preview'));
  } finally {
    vi.unstubAllGlobals();
  }
});
