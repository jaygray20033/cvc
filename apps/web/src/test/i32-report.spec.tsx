import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import { WarehouseReport } from '@/features/staff/pages/WarehouseReport';
import { apiDownloadBlob, apiRequest } from '@/lib/api-client';
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({ me: { id: 'vn' }, activeRole: 'sales' }),
}));
vi.mock('@/lib/api-client', async (original) => ({
  ...(await original<typeof import('@/lib/api-client')>()),
  apiRequest: vi.fn(),
  apiDownloadBlob: vi.fn(),
}));
beforeEach(() => {
  vi.clearAllMocks();
});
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

it('J6.2 shows demand before the first quote and filters by dynamic team without rounding away CNY changes', async () => {
  const overview = {
    rights: { costs: true, exportExcel: true },
    newSuppliers: { created: 3, linked: 1, external: 2 },
    demand: { requests: 2, buyers: 1, categories: [{ label: 'Dệt may', requests: 2, buyers: 1 }] },
    teams: [{ team: 'CN12', assigned: 3, accepted: 2, completed: 1, onTime: 1 }],
  };
  vi.mocked(apiRequest).mockResolvedValue({ ...overview, groups: [], prices: [] });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <WarehouseReport />
    </QueryClientProvider>,
  );
  expect(await screen.findByText('Dệt may')).toBeInTheDocument();
  expect(screen.getByText('CN12')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Xuất Excel' })).toBeEnabled();
  expect(screen.queryByText('Kết quả theo ngày báo giá')).not.toBeInTheDocument();
  const total = {
    label: 'total',
    requests: 2,
    won: 1,
    rate: 50,
    quotes: 4,
    buyers: 1,
    linked: 1,
    external: 1,
    suppliers: 2,
    added: 0,
  };
  vi.mocked(apiRequest).mockResolvedValue({
    ...overview,
    total,
    groups: [{ ...total, key: 'CN12', label: 'CN12' }],
    movement: { up: 1, down: 0, flat: 0 },
    prices: [
      {
        product: 'Đèn',
        quantity: 200,
        unit: 'cái',
        incoterms: 'EXW',
        taxIncluded: true,
        first: '10.0001',
        last: '10.0002',
        change: '0.0001',
        start: '2039-03-21',
        end: '2039-03-22',
      },
    ],
  });
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'team' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xem báo cáo' }));
  expect(await screen.findByText('(0,0001 CNY)')).toBeInTheDocument();
  expect(screen.getByText(/Tăng 1 · Giảm 0/)).toBeInTheDocument();
  expect(vi.mocked(apiRequest)).toHaveBeenLastCalledWith(
    expect.stringContaining('group=team'),
    expect.anything(),
  );
  vi.mocked(apiRequest).mockResolvedValue({
    ...overview,
    rights: { costs: false, exportExcel: false },
    total,
    groups: [{ ...total, key: 'CN12', label: 'CN12' }],
    prices: [],
  });
  fireEvent.click(screen.getByRole('button', { name: 'Xem báo cáo' }));
  await waitFor(() => expect(screen.queryByText('(0,0001 CNY)')).not.toBeInTheDocument());
  expect(screen.queryByRole('button', { name: 'Xuất Excel' })).not.toBeInTheDocument();
});
