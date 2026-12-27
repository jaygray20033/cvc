import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ToastProvider } from '@/components/ui';
import BuyerReportsPage from '@/features/buyer/pages/BuyerReportsPage';
import { apiDownloadBlob, apiRequest } from '@/lib/api-client';

vi.mock('@/lib/api-client', async (load) => ({
  ...(await load<typeof import('@/lib/api-client')>()),
  apiRequest: vi.fn(),
  apiDownloadBlob: vi.fn(),
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('uses customer reports, displays labelled metrics and downloads via the authenticated client', async () => {
  vi.mocked(apiRequest).mockImplementation(async (path) => {
    if (path === '/api/v1/reports/exports') {
      return [
        {
          id: 'example',
          status: 'READY',
          fileName: 'test.xlsx',
          format: 'xlsx',
          createdAt: '2026-12-27T12:00:00Z',
        },
      ];
    }
    return {
      report: 'customer',
      currency: 'VND',
      summary: [{ key: 'orderCount', label: 'Orders in period', value: 3 }],
      sections: [{ key: 'orders', rows: [{ status: 'OPEN' }] }],
    };
  });
  vi.mocked(apiDownloadBlob).mockResolvedValue({ blob: new Blob(), filename: 'test.xlsx' });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL() {
        return 'blob:test';
      }
      static revokeObjectURL() {}
    },
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <BuyerReportsPage />
      </ToastProvider>
    </QueryClientProvider>,
  );
  expect(await screen.findByText('Orders in period')).toBeInTheDocument();
  expect(apiRequest).toHaveBeenCalledWith('/api/v1/reports/customer', expect.anything());
  fireEvent.click(screen.getByRole('button', { name: /xlsx|excel/i }));
  await waitFor(() =>
    expect(apiRequest).toHaveBeenCalledWith(
      '/api/v1/reports/customer/export',
      expect.objectContaining({ method: 'POST' }),
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: /tải xuống|download/i }));
  await waitFor(() => expect(click).toHaveBeenCalled());
  expect(apiDownloadBlob).toHaveBeenCalledWith('/api/v1/reports/exports/example/download');
});
