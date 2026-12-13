import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';

import { buyerApi, type PublishedSourcingOption } from '@/features/buyer/api';
import { PublishedOptionsTable } from '@/features/buyer/components/PublishedOptionsTable';

afterEach(() => vi.restoreAllMocks());

it('compares RFQ terms and creates the order only after confirming the selected column', async () => {
  const option = {
    optionLabel: 'NCC 01',
    id: 'one',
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
  expect(select).toHaveBeenCalledWith('rfq-v2', 'two');
});
