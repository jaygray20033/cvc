import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { Candidate, Draft } from '@/features/staff/pages/PublishOptionsForm';
import { ReadyUpdate } from '@/features/staff/pages/ReadyUpdate';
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

function mount(ready = false, blocked = false) {
  vi.mocked(apiRequest).mockClear();
  const approved = { ...sent, quoteId: 'new', priceCny: '18', mediaFileIds: ['file'] } as Draft;
  const q = {
    ...quote,
    position: 2,
    reviewFiles: [{ id: 'file', group: 'photo', decision: 'SHARED', sequence: 1 }],
    approval: {
      token: 'token',
      blocked: blocked ? 'issue' : null,
      approved: ready ? approved : null,
    },
  } as Candidate;
  const props = {
    q,
    base: '/vn',
    labels: ['Công suất'],
    quantity: 200,
    review: review as UpdateReview,
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      {ready ? (
        <ReadyUpdate {...props} approved={approved} />
      ) : (
        <RevisionReview {...props} active />
      )}
    </QueryClientProvider>,
  );
}
it('blocks approval during a clarification', () => {
  mount(false, true);
  expect(screen.getByText('Duyệt cập nhật')).toBeDisabled();
});
it('clears checks on editing and approves without sending', async () => {
  mount();
  const check = () => screen.getAllByRole('checkbox').forEach((c) => fireEvent.click(c));
  check();
  fireEvent.change(screen.getByTestId('new-priceCny'), { target: { value: '18' } });
  expect(screen.getByText('Duyệt cập nhật')).toBeDisabled();
  check();
  fireEvent.click(screen.getByText('Duyệt cập nhật'));
  await waitFor(() =>
    expect(apiRequest).toHaveBeenCalledWith(
      '/vn/proposal-update-approvals',
      expect.objectContaining({
        body: expect.objectContaining({
          checks: { company: true, product: true, pricing: true, security: true },
        }),
      }),
    ),
  );
  expect(apiRequest).toHaveBeenCalledTimes(1);
});
it('compares both totals and sends only after an explicit confirmation', async () => {
  mount(true);
  expect(screen.getByText(/NCC 03 · Đã duyệt/)).toBeVisible();
  expect(screen.getByText(/10.500.000/)).toBeVisible();
  expect(screen.getByText(/12.600.000/)).toBeVisible();
  expect(screen.getByText(/Tệp 1/)).toBeVisible();
  fireEvent.click(screen.getByText('Gửi riêng bản cập nhật'));
  expect(apiRequest).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Xác nhận gửi khách'));
  await waitFor(() =>
    expect(apiRequest).toHaveBeenCalledWith('/vn/proposal-updates', {
      method: 'POST',
      body: { token: 'token', quoteId: 'new', confirmed: true },
    }),
  );
});
it('returns a waiting offer to draft before editing', async () => {
  mount(true);
  fireEvent.click(screen.getByText('Sửa và duyệt lại'));
  await waitFor(() =>
    expect(apiRequest).toHaveBeenCalledWith('/vn/proposal-update-drafts', expect.anything()),
  );
  expect(apiRequest).toHaveBeenCalledTimes(1);
});
