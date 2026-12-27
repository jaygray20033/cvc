import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { PublicationHistory } from '@/features/staff/pages/PublicationHistory';
import { apiRequest } from '@/lib/api-client';
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiRequest: vi.fn(),
}));

it('loads on demand, separates price and MOQ and reopens the whole old board', async () => {
  const boards = [3, 2, 1].map((version) => ({
    version,
    by: 'Sales',
    at: '2026-12-27T00:00:00Z',
    members: [
      { id: String(version), code: '01' },
      { id: 'same', code: '02' },
    ],
  }));
  const versions = ['same', '1', '2', '3'].map((id) => ({
    id,
    version: id === 'same' ? 1 : Number(id),
    reason: id === '3' ? 'MOQ mới' : id === '2' ? 'Giá mới' : null,
    values: { moq: id === '3' ? '10' : '1', unitPrice: '52500', notes: 'Báo giá ' + id },
    labels: {},
    files: ['lamp.png'],
    changes: id === '3' ? [{ key: 'moq', before: '1', after: '10' }] : [],
    fileChanges: id === '2' ? [{ before: 'lamp.png', after: 'lamp.png' }] : [],
  }));
  vi.mocked(apiRequest).mockResolvedValue({ boards, versions });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PublicationHistory base="/sheet" userId="vn" />
    </QueryClientProvider>,
  );
  expect(apiRequest).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Lịch sử gửi khách'));
  await screen.findByText(/MOQ mới/);
  expect(screen.getByText(/1 → 10/)).toBeTruthy();
  expect(screen.getByText('Giữ nguyên từ lần trước')).toBeTruthy();
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '2' } });
  expect(screen.getByText(/Thay tệp · lamp.png → lamp.png/)).toBeTruthy();
  expect(screen.queryByText(/MOQ mới/)).toBeNull();
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '1' } });
  fireEvent.click(screen.getAllByText('Xem bản đã gửi')[0]);
  expect(screen.getByText('Báo giá 1')).toBeVisible();
  expect(screen.getByText('Báo giá same')).toBeTruthy();
});
