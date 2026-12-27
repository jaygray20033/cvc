import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';

import { buyerApi, type PublishedSourcingOption } from '@/features/buyer/api';
import { PublishedOptionsTable } from '@/features/buyer/components/PublishedOptionsTable';
import { ApiClientError } from '@/lib/api-client';
import { formatDateTime } from '@/lib/format';
import { i18n, setActiveLocale } from '@/lib/i18n';

afterEach(() => {
  vi.restoreAllMocks();
  act(() => setActiveLocale('vi'));
});
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <PublishedOptionsTable requestId="rfq" quantity={2000} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
it('shows loading and offers retry before showing an empty board', async () => {
  vi.spyOn(buyerApi, 'listProposals').mockRejectedValueOnce(new Error()).mockResolvedValueOnce([]);
  mount();
  expect(screen.getByRole('status').getAttribute('aria-busy')).toBe('true');
  fireEvent.click(await screen.findByRole('button', { name: i18n.t('common.retry') }));
  expect(await screen.findByText(i18n.t('buyer.rfq.waitingOptions'))).toBeTruthy();
  expect(screen.queryByRole('table')).toBeNull();
});
it('distinguishes denied access from an empty board', async () => {
  vi.spyOn(buyerApi, 'listProposals').mockRejectedValue(
    new ApiClientError({ status: 403, code: 'FORBIDDEN', message: 'denied' }),
  );
  mount();
  expect(await screen.findByText(i18n.t('errors.forbiddenTitle'))).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});
it('retains supplier data, units, precision and publication instant across locales', async () => {
  const publishedAt = '2026-12-27T07:00:00Z';
  const list = vi.spyOn(buyerApi, 'listProposals').mockResolvedValue(
    Array.from(
      { length: 10 },
      (_, i) =>
        ({
          id: String(i),
          optionLabel: 'NCC ' + (i + 1),
          publishedAt,
          displayUnitPriceCny: '15.1234',
          displayUnitPriceVnd: '52500',
          moq: 1000,
          incoterms: 'FOB',
          anonymizedSupplierSummary: { unit: 'kg' },
        }) as PublishedSourcingOption,
    ),
  );
  mount();
  await screen.findByRole('table');
  for (const locale of ['vi', 'zh', 'en'] as const) {
    act(() => setActiveLocale(locale));
    const region = screen.getByRole('region', { name: i18n.t('buyer.rfq.optionHeading') });
    expect(region.tabIndex).toBe(0);
    const times = region.querySelectorAll('time');
    expect(times).toHaveLength(10);
    expect(times[9].dateTime).toBe(publishedAt);
    expect(times[9].textContent).toBe(formatDateTime(publishedAt, locale));
    for (const value of [
      'kg',
      'FOB',
      locale === 'vi' ? '15,1234 CNY' : '15.1234 CNY',
      locale === 'vi' ? '105.000.000 ₫' : '105,000,000 ₫',
      (1000).toLocaleString(locale),
      (2000).toLocaleString(locale),
    ])
      expect(screen.getAllByText(value)).toHaveLength(10);
  }
  expect(list).toHaveBeenCalledTimes(1);
});
