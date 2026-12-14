import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { ToastProvider } from '@/components/ui';
import { TranslationReview } from '@/features/admin/components/TranslationReview';
import { apiRequest } from '@/lib/api-client';
vi.mock('@/lib/api-client', async (original) => ({
  ...(await original<typeof import('@/lib/api-client')>()),
  apiRequest: vi.fn(),
}));
const endpoint = '/api/v1/admin/catalog-translations';
function mount(status = 'MACHINE') {
  const mock = vi
    .mocked(apiRequest)
    .mockReset()
    .mockResolvedValue({
      enabled: true,
      total: 1,
      items: [
        {
          id: 'id',
          status,
          product: { sku: 'SKU' },
          original: '保温杯',
          translated: 'Bình',
          version: 1,
          path: 'name',
          updatedAt: 'now',
        },
      ],
    });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <TranslationReview />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return mock;
}
it('shows both texts and prevents approval before saving an edit', async () => {
  const api = mount();
  expect(await screen.findByText('保温杯')).toBeTruthy();
  fireEvent.change(screen.getByDisplayValue('Bình'), { target: { value: 'Bình giữ nhiệt' } });
  expect((screen.getByText('Duyệt bản dịch') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByText('Lưu bản sửa'));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(endpoint + '/id/review', {
      method: 'POST',
      body: { kind: 'manual', text: 'Bình giữ nhiệt', updatedAt: 'now' },
    }),
  );
});
it('approves exactly the displayed manual text and hides retry', async () => {
  const api = mount('MANUAL');
  fireEvent.click(await screen.findByText('Duyệt bản dịch'));
  expect(screen.queryByText('Yêu cầu dịch lại')).toBeNull();
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(endpoint + '/id/review', {
      method: 'POST',
      body: { kind: 'approve', expectedText: 'Bình', updatedAt: 'now' },
    }),
  );
});
