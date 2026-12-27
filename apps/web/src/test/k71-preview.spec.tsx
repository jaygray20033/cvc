import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { PublishedSourcingOption } from '@/features/buyer/api';
import type { Candidate } from '@/features/staff/pages/PublishOptionsForm';
import { SalesPreview, SentOptions } from '@/features/staff/pages/SalesPreview';
import { apiRequest } from '@/lib/api-client';
vi.mock('@/lib/api-client', () => ({ apiRequest: vi.fn() }));
const quotes = [
  { id: 'qa', position: 0, model: 'A' },
  {
    id: 'qb',
    position: 1,
    model: 'B',
    handoffRevision: { pending: { reason: 'Kiểm tra lại kho', field: 'quantity' } },
  },
  {
    id: 'qc',
    position: 2,
    model: 'C',
    reviewFiles: [
      { id: 'internal-only', decision: 'INTERNAL' },
      { id: 'ok', decision: 'SHARED' },
    ],
  },
] as Candidate[];
const options = ['01', '03'].map((code) => ({
  id: code,
  optionCode: code,
  optionLabel: 'NCC ' + code,
  status: 'PUBLISHED',
  anonymizedSupplierSummary: { name: 'Ánh Sáng', companyAddress: 'Hà Nội', estimatedRate: '3500' },
  displayUnitPriceVnd: '56000',
  mediaFileIds: code === '03' ? ['ok'] : [],
})) as PublishedSourcingOption[];
it('separates internal reasons and file decisions from the two selected columns', () => {
  render(<SalesPreview quotes={quotes} options={options} quantity={200} />);
  expect(screen.getByText(/Kiểm tra lại kho/)).toBeVisible();
  const copy = screen.getByTestId('customer-copy');
  expect(copy).not.toHaveTextContent(/Kiểm tra lại kho|NCC 02|internal-only|Chỉ dùng nội bộ/);
  expect(copy).toHaveTextContent('NCC 03');
  expect(copy).toHaveTextContent('Ánh Sáng');
  expect(copy).toHaveTextContent('Hà Nội');
  expect(copy).toHaveTextContent('11.200.000');
  expect(copy).toHaveTextContent('Ảnh và catalogue 1');
  expect(within(copy).queryByRole('button')).toBeNull();
  expect(within(copy).queryByRole('link')).toBeNull();
});
it('reopens the sent version without buyer actions or newly revoked documents', async () => {
  vi.mocked(apiRequest)
    .mockResolvedValueOnce(options)
    .mockResolvedValueOnce(options.map((o) => ({ ...o, mediaFileIds: [] })));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SentOptions base="/staff/r" userId="vn" quotes={quotes} quantity={null} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByText('Xem lại bảng đã gửi'));
  expect(await screen.findByRole('table')).toHaveTextContent('Ảnh và catalogue 1');
  fireEvent.click(screen.getByRole('button', { name: 'NCC 01' }));
  expect(screen.getByRole('table')).not.toHaveTextContent('NCC 03');
  fireEvent.click(screen.getByRole('button', { name: 'Tất cả phương án' }));
  expect(screen.getByRole('table')).toHaveTextContent('NCC 03');
  fireEvent.click(screen.getByText('Đóng bảng đã gửi'));
  fireEvent.click(screen.getByText('Xem lại bảng đã gửi'));
  const table = await screen.findByRole('table');
  expect(table).not.toHaveTextContent('Ảnh và catalogue 1');
  expect(within(table).queryByRole('button')).toBeNull();
  expect(apiRequest).toHaveBeenCalledTimes(2);
});
