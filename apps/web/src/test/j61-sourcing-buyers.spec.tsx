import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { type ServiceHistory, staffApi } from '@/features/staff/api';
import { SourcingBuyerDirectory } from '@/features/staff/pages/SourcingBuyerDirectory';
import { ApiClientError } from '@/lib/api-client';
import { vi as labels } from '@/lib/i18n/locales/vi';

vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({ me: { id: 'vn' }, activeRole: 'sales' }),
}));

const policy = { purpose: 'SERVICE', marketingAllowed: false, retentionMonths: 12 } as const;
const date = '2026-12-21T10:15:00Z';
const first = {
  buyerId: 'buyer-1',
  name: 'Mai',
  latestRequestNo: 'RFQ-101',
  latestProduct: 'Khăn',
  requestCount: 2,
  updatedAt: date,
};
const list = {
  policy,
  page: 1,
  total: 2,
  limit: 10,
  items: [first, { ...first, buyerId: 'buyer-2', latestRequestNo: 'RFQ-102' }],
};
const detail: ServiceHistory = {
  policy,
  page: 1,
  limit: 10,
  total: 1,
  activityPage: 1,
  activityTotal: 1,
  activities: [
    {
      requestNo: 'RFQ-102',
      type: 'CALL',
      subject: 'Đã gọi lại',
      content: 'Nhận mẫu',
      occurredAt: date,
    },
  ],
  items: [
    {
      requestNo: 'RFQ-102',
      category: 'Dệt may',
      product: 'Khăn',
      quantity: null,
      unit: 'Cái',
      status: 'CONVERTED',
      updatedAt: date,
      market: 'VN',
      target: { amount: '12345.67', currency: 'USD', unitPrice: true },
      offers: [
        {
          label: 'NCC B',
          amount: '11.9281',
          currency: 'CNY',
          selected: true,
          status: 'SELECTED',
          sentAt: date,
        },
      ],
      support: [{ createdAt: date, joinedAt: date, endedAt: null }],
      orders: [{ orderNo: 'ORD-102', status: 'COMPLETED' }],
    },
  ],
};
const show = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SourcingBuyerDirectory />
    </QueryClientProvider>,
  );
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
describe('J6.1 sourcing buyer directory', () => {
  it('opens the correct namesake, shows exact prices, decisions and service, then searches', async () => {
    const search = vi.spyOn(staffApi, 'sourcingBuyers').mockResolvedValue(list);
    const history = vi.spyOn(staffApi, 'sourcingHistory').mockResolvedValue(detail);
    show();
    expect(await screen.findAllByText('Mai')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: /RFQ-102/ }));
    expect(await screen.findByText('Đã gọi lại')).toBeInTheDocument();
    expect(history).toHaveBeenCalledWith('buyer-2', 1, 1, expect.anything());
    for (const text of [
      'Dệt may',
      'Chưa xác định',
      '12.345,67 USD',
      '11,9281 CNY',
      'Đã chọn',
      'ORD-102 · Đã hoàn tất',
      'Đã vào hỗ trợ',
    ]) {
      expect(screen.getByText(text, { exact: false })).toBeInTheDocument();
    }
    expect(screen.getByText(labels.staff.crm.policy)).toBeInTheDocument();
    expect(screen.queryByText(/tiếp thị/i, { selector: 'button' })).toBeNull();
    fireEvent.click(screen.getByText(labels.common.back));
    await screen.findAllByText('Mai');
    search.mockResolvedValue({ ...list, total: 0, items: [] });
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '  RFQ-404  ' } });
    fireEvent.click(screen.getByText(labels.staff.crm.find));
    expect(await screen.findByText(labels.common.noResults)).toBeInTheDocument();
    expect(search).toHaveBeenLastCalledWith('RFQ-404', 1, expect.anything());
  });
  it('allows retry and hides data on denied access', async () => {
    vi.spyOn(staffApi, 'sourcingBuyers')
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(
        new ApiClientError({ status: 403, code: 'FORBIDDEN', message: 'Forbidden' }),
      );
    show();
    fireEvent.click(await screen.findByText(labels.common.retry));
    expect(await screen.findByText(labels.errors.forbiddenBody)).toBeInTheDocument();
    expect(screen.queryByText('Mai')).not.toBeInTheDocument();
  });
});
