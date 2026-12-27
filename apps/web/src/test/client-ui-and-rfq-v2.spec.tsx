import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor,within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';

import { buyerApi, type PublishedSourcingOption } from '@/features/buyer/api';
import { PublishedOptionsTable } from '@/features/buyer/components/PublishedOptionsTable';
import { vi as locale } from '@/lib/i18n/locales/vi';

afterEach(() => vi.restoreAllMocks());

it('compares RFQ terms and creates the order only after confirming the selected column', async () => {
  const option = {
    optionLabel: 'NCC 01',
    id: 'one',
    boardVersion: 3,
    displayUnitPriceCny: '10.5',
    displayUnitPriceVnd: '36750.00',
    moq: 20,
    specComparisonRows: [
      { key: 'power', label: 'Power', unit: 'W', requested: '200', offered: '200', matches: true },
    ],
  } as PublishedSourcingOption;
  vi.spyOn(buyerApi, 'listProposals').mockResolvedValue([
    option,
    {
      ...option,
      id: 'two',
      optionLabel: 'NCC 02',
      specComparisonRows: [{ ...option.specComparisonRows![0], matches: false, offered: '180' }],
    },
  ]);
  const select = vi.spyOn(buyerApi, 'selectProposal').mockResolvedValue({
    orderId: 'confirmed-order',
    dealRoomId: 'confirmed-room',
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<PublishedOptionsTable requestId="rfq-v2" quantity={20} />} />
          <Route path="/app/buyer/orders/confirmed-order" element={<p>Deal Room opened</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('columnheader', { name: 'NCC 02' })).toBeVisible();
  expect(screen.getByText('180 W', { exact: false })).toBeVisible();
  const buttons = within(screen.getByRole('table')).getAllByRole('button');
  const selectLabel = buttons[1].textContent!;
  await userEvent.click(buttons[1]);
  const dialog = screen.getByRole('dialog');
  expect(dialog).toHaveTextContent('NCC 02');
  expect(select).not.toHaveBeenCalled();
  await userEvent.click(within(dialog).getByRole('button', { name: selectLabel }));
  expect(await screen.findByText('Deal Room opened')).toBeVisible();
  expect(select).toHaveBeenCalledTimes(1);
  expect(select).toHaveBeenCalledWith('rfq-v2', 'two', 3);
});

it('requires a new confirmation if another supplier changes while the dialog is open', async () => {
  const original = {
    id: 'a',
    boardVersion: 1,
    optionLabel: 'NCC 01',
    displayUnitPriceVnd: '52500',
    moq: 2,
    status: 'PUBLISHED',
  } as PublishedSourcingOption;
  const updated = { ...original, boardVersion: 2 };
  vi.spyOn(buyerApi, 'listProposals')
    .mockResolvedValueOnce([original])
    .mockResolvedValue([updated, { ...updated, id: 'b', optionLabel: 'NCC 02' }]);
  const select = vi
    .spyOn(buyerApi, 'selectProposal')
    .mockResolvedValue({ orderId: 'order', dealRoomId: 'room' });
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <PublishedOptionsTable requestId="r82" quantity={200} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await userEvent.click(await screen.findByRole('button', { name: locale.buyer.rfq.openOption }));
  expect(screen.getByRole('dialog')).toHaveTextContent('Bảng số 1');
  expect(screen.getByRole('dialog')).toHaveTextContent('10.500.000');
  await client.invalidateQueries({ queryKey: ['buyer', 'published-options', 'r82'] });
  await screen.findByText(locale.buyer.rfq.boardChanged);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(select).not.toHaveBeenCalled();
  await userEvent.click(screen.getAllByRole('button', { name: locale.buyer.rfq.openOption })[0]);
  const dialog = screen.getByRole('dialog');
  expect(dialog).toHaveTextContent('Bảng số 2');
  await userEvent.click(within(dialog).getByRole('button', { name: locale.buyer.rfq.openOption }));
  await waitFor(() => expect(select).toHaveBeenCalledWith('r82', 'a', 2));
});
