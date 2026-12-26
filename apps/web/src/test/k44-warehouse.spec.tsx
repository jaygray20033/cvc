import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';

import { CnWarehouse } from '@/features/staff/pages/CnWarehouse';
import { i18n } from '@/lib/i18n';

vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({ me: { id: 'cn' }, activeRole: 'sales' }),
}));
const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ apiRequest: request }));
function View() {
  const [state, change] = useState({ q: '', page: 1, selected: '', account: '' });
  return <CnWarehouse state={state} change={change} />;
}
it.each([true, false])('search, back and warehouse permissions %s', async (allowed) => {
  await i18n.changeLanguage('vi');
  const supplier = { id: 'factory', legalNameZh: '灯具厂', account: 'linked' };
  request.mockImplementation(async (path: string) => {
    if (path.includes('/cooperation'))
      return {
        total: 1,
        items: [
          {
            orderNo: 'SO1',
            status: 'COMPLETED',
            createdAt: '2026-01-01',
            samples: [{ sampleNo: 'SMP44', requestedAt: '2026-01-01', status: 'APPROVED' }],
          },
        ],
      };
    if (path.includes('/factory?'))
      return {
        ...supplier,
        rights: { contacts: allowed, costs: allowed },
        supplierContactPhone: 'PHONE44',
        assessment: 'REVIEW44',
        certificationsSummary: 'ISO44',
        limit: 10,
        quoteCount: 1,
        quotes: [
          {
            id: 'q',
            quantity: 50,
            unitPriceCny: '123',
            quotedAt: '2026-01-01',
            unit: 'pcs',
            moq: 5,
            quoteAttachmentFileIds: [],
            warehouseProduct: { nameZh: 'LED', specs: [{ labelZh: '功率', valueZh: '22W' }] },
          },
        ],
      };
    return { total: 9, items: [supplier] };
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <View />
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'linked' } });
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'LED' } });
  fireEvent.click(await screen.findByText(i18n.t('common.nextPage')));
  fireEvent.click(await screen.findByText('灯具厂'));
  await screen.findByText(/灯具厂 ·/);
  expect(!!screen.queryByText('PHONE44')).toBe(allowed);
  fireEvent.click(screen.getByText('Hồ sơ & hình ảnh'));
  expect(screen.getByText(/ISO44/)).toBeVisible();
  fireEvent.click(screen.getByText('Sản phẩm & video'));
  expect(screen.getByText(/22W/)).toBeVisible();
  expect(!!screen.queryByText(/123/)).toBe(allowed);
  fireEvent.click(screen.getByText('Lịch sử & đánh giá'));
  expect(await screen.findByText(/SMP44/)).toBeVisible();
  expect(!!screen.queryByText('REVIEW44')).toBe(allowed);
  fireEvent.click(screen.getByText(/Quay lại kết quả/));
  await screen.findByText('灯具厂');
  expect(screen.getByRole('searchbox')).toHaveValue('LED');
  expect(screen.getByRole('combobox')).toHaveValue('linked');
  expect(screen.getByText(/2 \/ 2/)).toBeVisible();
});

it('K4.6 picks Boda profile and product name only from history and returns to an existing card', async () => {
  await i18n.changeLanguage('vi');
  const supplier = { id: 'boda', legalNameZh: 'Boda', account: 'external' };
  const pick = vi.fn();
  const client = new QueryClient();
  request.mockImplementation(async (path: string) =>
    path.includes('/boda?')
      ? {
          ...supplier,
          rights: { contacts: true, costs: true },
          limit: 10,
          quoteCount: 1,
          quotes: [
            {
              id: 'q1',
              quotedAt: '2026-01-01',
              unitPriceCny: '4.60',
              unit: 'pcs',
              quantity: 10000,
              moq: 100,
              quoteAttachmentFileIds: [],
              warehouseProduct: { nameZh: 'LED', specs: [{ labelZh: '型号', valueZh: 'BD-5E' }] },
            },
          ],
        }
      : { items: [supplier], total: 1 },
  );
  const view = (index: number) => (
    <QueryClientProvider client={client}>
      <CnWarehouse
        state={{ selected: 'boda', q: 'BD-5E', account: 'external', page: 1 }}
        change={vi.fn()}
        pick={pick}
        find={() => index}
      />
    </QueryClientProvider>
  );
  const { rerender } = render(view(-1));
  await screen.findByText(/Boda ·/);
  fireEvent.click(screen.getByText('Sản phẩm & video'));
  expect(screen.getByText(/BD-5E/)).toBeVisible();
  expect(screen.getByText(/4,6 CNY/)).toBeVisible();
  fireEvent.click(screen.getByTestId('cn-pick'));
  expect(pick).toHaveBeenCalledWith(supplier, 'LED');
  rerender(view(1));
  expect(screen.getByTestId('cn-pick')).toHaveTextContent('Xem phương án 2');
});
