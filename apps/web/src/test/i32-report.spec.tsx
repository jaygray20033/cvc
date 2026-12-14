import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { WarehouseReport } from '@/features/staff/pages/WarehouseReport';
import { apiDownloadBlob, apiRequest } from '@/lib/api-client';
vi.mock('@/lib/api-client', async (original) => ({
  ...(await original<typeof import('@/lib/api-client')>()),
  apiRequest: vi.fn(),
  apiDownloadBlob: vi.fn(),
}));
it('filters the reporting period and hides cost history when denied', async () => {
  const total = {
    label: 'total',
    suppliers: 2,
    added: 1,
    quotes: 4,
    requests: 2,
    won: 1,
    rate: 50,
  };
  vi.mocked(apiRequest).mockResolvedValue({
    rights: { costs: false, exportExcel: false },
    total,
    groups: [{ ...total, key: '1688', rate: 100 }],
    prices: [{ product: 'restricted' }],
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <WarehouseReport />
    </QueryClientProvider>,
  );
  expect(await screen.findByText('50%')).toBeInTheDocument();
  expect(screen.queryByText('restricted')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Xuất Excel' })).toBeNull();
  vi.mocked(apiRequest).mockResolvedValue({
    rights: { costs: false, exportExcel: true },
    total,
    groups: [{ ...total, key: '2026-12' }],
    prices: [],
  });
  vi.mocked(apiDownloadBlob).mockRejectedValue(new Error('403'));
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'month' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xem báo cáo' }));
  await waitFor(() =>
    expect(apiRequest).toHaveBeenCalledWith(
      expect.stringContaining('group=month'),
      expect.anything(),
    ),
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Xuất Excel' }));
  await waitFor(() =>
    expect(apiDownloadBlob).toHaveBeenCalledWith(
      expect.stringMatching(/reports\/export\?.*group=month/),
    ),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(/Không thể tải tài liệu/);
});
