import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { Candidate } from '@/features/staff/pages/PublishOptionsForm';
import { RevisionReview, type UpdateReview } from '@/features/staff/pages/RevisionReview';
import { apiRequest } from '@/lib/api-client';
vi.mock('@/lib/api-client', () => ({ apiRequest: vi.fn().mockResolvedValue({ version: 2 }) }));
vi.mock('@/features/shared/FilePreview', () => ({ FilePreview: () => null }));
const sent = {
  quoteId: 'old',
  priceCny: '15',
  exchangeRate: '3500',
  terms: {
    confirmed: true,
    moq: 10,
    leadTimeDays: 15,
    incoterms: 'FOB',
    deliveryConditions: 'Giao tại cảng',
    paymentTerms: 'Trả trước',
    warrantyTerms: '12 tháng',
  },
  notes: 'Chào giá trước',
  specs: [{ key: 'spec_1', offered: '200W' }],
  mediaFileIds: ['removed'],
};
const review = { sourceVersion: 1, sent, removed: ['removed'] };
const quote = {
  id: 'new',
  updateReview: review,
  unitPriceCny: '5',
  moq: 10,
  quantity: 200,
  unit: 'pcs',
  leadTimeDays: 15,
  incoterms: 'FOB',
  warrantyTerms: '30 tháng',
  approval: { token: 'token', blocked: 'files', approved: null },
  reviewFiles: [{ id: 'file', group: 'photo', decision: 'PENDING', sequence: 0 }],
  handoffRevision: {
    version: 2,
    extraSpecs: [{ name: 'IP', value: 'IP65' }],
    history: [
      {
        version: 2,
        reason: 'Nhà máy xác nhận',
        changes: [
          { field: 'warrantyTerms', before: '12 tháng', after: '30 tháng' },
          { field: 'productFiles', fileId: 'file', before: 'Cũ.png', after: 'Mới.png' },
        ],
      },
    ],
  },
} as unknown as Candidate;
function mount(data: UpdateReview = review as UpdateReview) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <RevisionReview
        active
        base="/vn"
        q={{ ...quote, updateReview: data }}
        labels={['Công suất']}
        quantity={200}
        review={data}
      />
    </QueryClientProvider>,
  );
}
it('shows changed CN rows alongside published terms and saves edits without file grants or approval', async () => {
  mount();
  const left = within(screen.getByTestId('cost-column'));
  expect(left.getByText('12 tháng').tagName).toBe('DEL');
  expect(left.getByText('Mới.png')).toBeVisible();
  expect(screen.getByText(/Đã loại 1 tệp/)).toBeVisible();
  expect(screen.getByText(/Còn tệp chưa xử lý/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Duyệt phương án' })).toBeNull();
  expect(screen.getByTestId('new-warrantyTerms')).toHaveValue('12 tháng');
  fireEvent.change(screen.getByTestId('new-warrantyTerms'), { target: { value: '24 tháng' } });
  fireEvent.change(screen.getByDisplayValue('200W'), { target: { value: '225W' } });
  fireEvent.click(screen.getByText('Lưu nháp cập nhật'));
  await screen.findByText(/Đã lưu nháp/);
  expect(apiRequest).toHaveBeenCalledWith('/vn/proposal-update-drafts', {
    method: 'POST',
    body: {
      token: 'token',
      option: {
        quoteId: 'new',
        priceCny: '15',
        exchangeRate: '3500',
        terms: { ...sent.terms, warrantyTerms: '24 tháng' },
        notes: sent.notes,
        specs: [{ key: 'spec_1', offered: '225W' }],
      },
      extraSpecs: [{ name: 'IP', value: 'IP65' }],
    },
  });
});
it('restores the draft without replacing the customer baseline', () => {
  mount({
    ...review,
    draft: {
      option: { ...sent, quoteId: 'new', notes: 'Ghi chú nháp', priceCny: '18' },
      extraSpecs: [],
    },
  } as UpdateReview);
  expect(screen.getByTestId('new-priceCny')).toHaveValue('18');
  expect(screen.getByDisplayValue('Ghi chú nháp')).toBeVisible();
  expect(screen.getByText(/Khách đã nhận · Chào giá trước/)).toBeVisible();
});
