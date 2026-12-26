import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { FilePreview } from '@/features/shared/FilePreview';
import { apiDownloadBlob, apiRequest } from '@/lib/api-client';
// jsdom's Blob lacks text(). Keep the browser Blob type for download mocks.
class TestBlob extends Blob {
  constructor(private data: string[]) {
    super(data);
  }
  override slice(start?: number, end?: number) {
    return new TestBlob([this.data.join('').slice(start, end)]);
  }
  override async text() {
    return this.data.join('');
  }
}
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

it('requires opening a readable PDF, resets consent on reconsideration and keeps broken files internal', async () => {
  vi.mocked(apiRequest).mockReset();
  const url = '/api/v1/staff/rfq-content/proof';
  const ticket = { url, mime: 'application/pdf', expiresIn: 300 };
  vi.mocked(apiRequest).mockResolvedValue(ticket);
  vi.mocked(apiDownloadBlob)
    .mockResolvedValueOnce({ blob: new TestBlob(['bad']), filename: 'a.pdf' })
    .mockResolvedValueOnce({ blob: new TestBlob(['%PDF-1.7']), filename: 'a.pdf' });
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = () => 'blob:pdf';
      static revokeObjectURL = vi.fn();
    },
  );
  const open = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <FilePreview label="PDF" endpoint="/file/download" review={{ fileId: 'abc' }} />
    </QueryClientProvider>,
  );
  try {
    const link = await screen.findByText('Mở tệp gốc');
    expect(screen.getByRole('checkbox')).toBeDisabled();
    fireEvent.click(link);
    expect(await screen.findByText('Bổ sung bản thay thế')).toBeVisible();
    expect(screen.getByRole('checkbox')).toBeDisabled();
    fireEvent.click(screen.getByText('Thử lại'));
    fireEvent.click(await screen.findByText('Mở tệp gốc'));
    await waitFor(() => expect(screen.getByRole('checkbox')).toBeEnabled());
    expect(open).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByText('Xác nhận tệp an toàn cho đội TQ'));
    fireEvent.click(await screen.findByText(/Xét lại/));
    expect(await screen.findByRole('checkbox')).toBeDisabled();
    fireEvent.click(screen.getByText('Giữ nội bộ'));
    expect(await screen.findByText('Chỉ dùng nội bộ VN')).toBeVisible();
  } finally {
    view.unmount();
    open.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('waits for video playback and withdraws confirmation on a decoding error', async () => {
  const url = '/api/v1/staff/rfq-content/movie';
  vi.mocked(apiRequest).mockResolvedValue({ url, mime: 'video/mp4', expiresIn: 300 });
  vi.mocked(apiDownloadBlob).mockResolvedValue({ blob: new Blob(['movie']), filename: 'test.mp4' });
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = () => 'blob:video';
      static revokeObjectURL = vi.fn();
    },
  );
  vi.stubGlobal('scrollTo', vi.fn());
  const proto = HTMLDialogElement.prototype;
  const before = Object.getOwnPropertyDescriptors(proto);
  Object.defineProperties(proto, {
    showModal: {
      configurable: true,
      value() {
        this.open = true;
      },
    },
    close: {
      configurable: true,
      value() {
        this.open = false;
      },
    },
  });
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <FilePreview label="MP4" endpoint="/movie/download" review={{ fileId: 'xyz' }} />
    </QueryClientProvider>,
  );
  try {
    fireEvent.click(await screen.findByText('Mở tệp gốc'));
    const movie = (await screen.findByRole('dialog')).querySelector('video')!;
    expect(movie.controls).toBe(true);
    expect(screen.getByRole('checkbox')).toBeDisabled();
    fireEvent.playing(movie);
    expect(screen.getByRole('checkbox')).toBeEnabled();
    fireEvent.error(movie);
    expect(screen.getByRole('checkbox')).toBeDisabled();
    expect(screen.getByRole('alert')).toBeVisible();
  } finally {
    view.unmount();
    for (const key of ['showModal', 'close'] as const) {
      if (before[key]) Object.defineProperty(proto, key, before[key]);
      else Reflect.deleteProperty(proto, key);
    }
    vi.unstubAllGlobals();
  }
});

it.each(['application/pdf', 'video/mp4'])(
  'opens approved %s as a CN reader with a fresh ticket',
  async (mime) => {
    const url = '/api/v1/staff/rfq-content/approved';
    const endpoint = '/api/v1/staff/cn-sourcing/task/attachments/file/download';
    vi.mocked(apiRequest).mockClear().mockResolvedValue({ url, mime, expiresIn: 300 });
    vi.mocked(apiDownloadBlob).mockResolvedValue({
      blob: new TestBlob([mime === 'application/pdf' ? '%PDF-1.7' : 'movie']),
      filename: 'test',
    });
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = () => 'blob:approved';
        static revokeObjectURL = vi.fn();
      },
    );
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const proto = HTMLDialogElement.prototype;
    const before = Object.getOwnPropertyDescriptors(proto);
    Object.defineProperties(proto, {
      showModal: {
        configurable: true,
        value() {
          this.open = true;
        },
      },
      close: {
        configurable: true,
        value() {
          this.open = false;
        },
      },
    });
    const view = render(
      <QueryClientProvider client={new QueryClient()}>
        <FilePreview expandMedia label="file" endpoint={endpoint} />
      </QueryClientProvider>,
    );
    try {
      fireEvent.click(await screen.findByText('Mở tệp gốc'));
      if (mime === 'application/pdf') {
        await waitFor(() => expect(click).toHaveBeenCalledOnce());
        expect(click.mock.contexts[0]).toMatchObject({
          target: '_blank',
          rel: 'noopener noreferrer',
          href: 'blob:approved',
        });
      } else {
        const movie = (await screen.findByRole('dialog')).querySelector('video')!;
        expect(movie.controls).toBe(true);
        expect(movie).toHaveAttribute('src', 'blob:approved');
        fireEvent.playing(movie);
      }
      expect(apiRequest).toHaveBeenCalledTimes(2);
      expect(apiRequest).toHaveBeenLastCalledWith(endpoint);
      expect(screen.queryByRole('checkbox')).toBeNull();
    } finally {
      view.unmount();
      click.mockRestore();
      for (const key of ['showModal', 'close'] as const) {
        if (before[key]) Object.defineProperty(proto, key, before[key]);
        else Reflect.deleteProperty(proto, key);
      }
      vi.unstubAllGlobals();
    }
  },
);
