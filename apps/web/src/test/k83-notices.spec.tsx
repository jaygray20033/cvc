import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';

import { buyerApi, type PublishedSourcingOption } from '@/features/buyer/api';
import { PublishedOptionsTable } from '@/features/buyer/components/PublishedOptionsTable';
import { resolveNotificationTargetPath as path } from '@/features/shared/inbox-api';

it('links legacy technical questions, replies, and handoffs to their recipient workspace', () => {
  const data = { taskId: 'cn1', requestId: 'r1', clarificationId: 'q1' };
  expect(path('sales', 'sourcing.cn_clarification_asked', data)).toBe(
    '/app/staff/vn-intake/r1?thread=cn1&clarification=q1',
  );
  expect(path('sales', 'sourcing.vn_clarification_replied', data)).toBe(
    '/app/staff/cn-sourcing/cn1?clarification=q1',
  );
  expect(path('sales', 'sourcing.cn_results_submitted', data)).toBe(
    '/app/staff/vn-intake/r1?offers=1',
  );
  expect(path('buyer', 'sourcing.proposals_published', { ...data, updatedOptionCode: '11' })).toBe(
    '/app/buyer/rfqs/r1',
  );
});
it('focuses the updated supplier after fetching the comparison', async () => {
  const link = path('buyer', 'sourcing.proposals_published', {
    requestId: 'r1',
    updatedOptionCode: '02',
  });
  expect(link).toBe('/app/buyer/rfqs/r1?option=02');
  const list = vi.spyOn(buyerApi, 'listProposals').mockResolvedValue(
    ['01', '02'].map(
      (code) =>
        ({
          id: code,
          optionCode: code,
          optionLabel: 'NCC ' + code,
          displayUnitPriceVnd: '50000',
        }) as PublishedSourcingOption,
    ),
  );
  try {
    render(
      <MemoryRouter initialEntries={[link!]}>
        <QueryClientProvider client={new QueryClient()}>
          <PublishedOptionsTable requestId="r1" quantity={5} />
        </QueryClientProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByRole('columnheader', { name: 'NCC 02' })).toHaveFocus();
  } finally {
    list.mockRestore();
  }
});
