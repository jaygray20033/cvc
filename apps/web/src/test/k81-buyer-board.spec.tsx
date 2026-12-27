import '@/lib/i18n';

import { Role } from '@cvc/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent,render, screen } from '@testing-library/react';
import { Link,MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';

import { ToastProvider } from '@/components/ui';
import {
  buyerApi,
  type PublishedSourcingOption,
  type SourcingRequestItem,
} from '@/features/buyer/api';
import BuyerRfqDetailPage from '@/features/buyer/pages/BuyerRfqDetailPage';
import BuyerRfqListPage from '@/features/buyer/pages/BuyerRfqListPage';
import { resolveNotificationTargetPath } from '@/features/shared/inbox-api';
import { vi as locale } from '@/lib/i18n/locales/vi';
afterEach(() => vi.restoreAllMocks());

it('reopens the same comparison from the RFQ list and an alert without reusing stale prices or confirmation', async () => {
  const rfq = {
    id: 'r81',
    requestNo: 'RFQ81',
    title: 'Đèn',
    quantity: 20,
    status: 'QUOTED',
  } as SourcingRequestItem;
  const option = {
    id: 'one',
    optionLabel: 'NCC 01',
    displayUnitPriceVnd: '35000',
    moq: 10,
    cvcAdvisorNotes: 'Bản đầu',
    status: 'PUBLISHED',
  } as PublishedSourcingOption;
  const other = { ...option, id: 'two', optionLabel: 'NCC 02', cvcAdvisorNotes: 'Giao tại kho' };
  vi.spyOn(buyerApi, 'listRfqs').mockResolvedValue({ items: [rfq], total: 1, page: 1, limit: 15 });
  vi.spyOn(buyerApi, 'getRfq').mockResolvedValue(rfq);
  vi.spyOn(buyerApi, 'listQuotes').mockResolvedValue({ items: [] });
  const list = vi
    .spyOn(buyerApi, 'listProposals')
    .mockResolvedValueOnce([option, other])
    .mockResolvedValue([
      { ...option, id: 'new', displayUnitPriceVnd: '42000', cvcAdvisorNotes: 'Đã cập nhật' },
      other,
    ]);
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  const alert = resolveNotificationTargetPath(Role.Buyer, 'sourcing.proposals_published', {
    requestId: rfq.id,
  })!;
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/app/buyer/rfqs']}>
        <ToastProvider>
          <Link to={alert}>Alert</Link>
          <Routes>
            <Route path="/app/buyer/rfqs" element={<BuyerRfqListPage />} />
            <Route path="/app/buyer/rfqs/:id" element={<BuyerRfqDetailPage />} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const link = (await screen.findByText(locale.buyer.rfq.viewAndCompare)).closest('a')!;
  expect(link.getAttribute('href')).toBe(alert);
  fireEvent.click(link);
  await screen.findByText('Bản đầu');
  fireEvent.click(screen.getAllByText(locale.buyer.rfq.openOption)[0]);
  expect(screen.getByRole('dialog')).toBeVisible();
  fireEvent.click(screen.getByText('Alert'));
  expect(await screen.findByText('Đã cập nhật')).toBeVisible();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('Bản đầu')).toBeNull();
  expect(screen.getByText('Giao tại kho')).toBeVisible();
  expect(list.mock.calls.map(([id]) => id)).toEqual(['r81', 'r81']);
});
