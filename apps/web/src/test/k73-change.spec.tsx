import '@/lib/i18n';

import type { CnRevisionInfo } from '@cvc/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';

import { HandoffRevision } from '@/features/staff/pages/HandoffRevision';
import { apiRequest } from '@/lib/api-client';

vi.mock('@/lib/api-client', () => ({
  apiRequest: vi.fn().mockResolvedValue({ scanStatus: 'CLEAN' }),
}));
vi.mock('@/lib/files-upload', () => ({
  uploadPlatformFile: vi.fn().mockResolvedValue({ fileId: 'new', name: 'new.png' }),
}));
const info: CnRevisionInfo = {
  optionId: 'a',
  taskId: 'task',
  id: 'r1',
  version: 1,
  pending: { field: 'productFiles', id: 'issue', reason: 'Ảnh chi tiết' },
  history: [],
};
function show(data: CnRevisionInfo, vn = false) {
  vi.mocked(apiRequest).mockClear();
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <HandoffRevision
          info={data}
          vn={vn}
          quote={{
            unitPriceCny: '4.5',
            offeredProduct: {
              brand: '',
              alternative: '',
              confirmed: true,
              link: '',
              values: ['200W'],
              files: [{ id: 'old', group: 'photo', name: 'old.png' }],
            },
          }}
        />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

const choose = (value: string) =>
  fireEvent.change(screen.getByLabelText('Trường cần sửa'), { target: { value } });
const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
it('allows a price-only revision and warns on equivalent decimals', async () => {
  show({ ...info, pending: null });
  fireEvent.click(screen.getByText('Chủ động cập nhật'));
  choose('unitPriceCny');
  fill('Đơn giá CNY', '04.5000');
  expect(screen.getByRole('status')).toHaveTextContent('Chưa có khác biệt');
  expect(screen.getByText('Xem chênh lệch')).toBeDisabled();
  fill('Đơn giá CNY', '5.25');
  fill('Lý do', 'Thay đổi giá');
  expect(screen.getByRole('status')).toHaveTextContent('1 trường thay đổi · 0 tệp thay đổi');
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByText('Xem chênh lệch'));
  fireEvent.click(await screen.findByText('Xác nhận và gửi bản mới'));
  await waitFor(() =>
    expect(apiRequest).toHaveBeenCalledWith(
      expect.stringContaining('/task/handoff'),
      expect.objectContaining({
        body: expect.objectContaining({ field: 'unitPriceCny', value: '5.25', checked: ['price'] }),
      }),
    ),
  );
});
it('can restore a removed file, combine the requested removal with a new spec and return to the draft', async () => {
  show(info);
  fill('Tệp cần thay', 'old');
  fireEvent.click(screen.getByText('Bỏ tệp'));
  fireEvent.click(screen.getByText('Giữ thay đổi và sửa tiếp'));
  expect(screen.getByText(/old.png →/)).toBeVisible();
  fireEvent.click(screen.getByText('Khôi phục'));
  expect(screen.getByText('Xem chênh lệch')).toBeDisabled();
  fill('Tệp cần thay', 'old');
  fireEvent.click(screen.getByText('Bỏ tệp'));
  fireEvent.click(screen.getByText('Giữ thay đổi và sửa tiếp'));
  choose('productSpec');
  fill('Tên thông số', 'IP');
  fill('Thông số sản phẩm', 'IP65');
  fill('Trả lời yêu cầu của VN', 'Kiểm tra lại');
  expect(screen.getByRole('status')).toHaveTextContent('1 trường thay đổi · 1 tệp thay đổi');
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByText('Xem chênh lệch'));
  fireEvent.click(await screen.findByText('Quay lại sửa'));
  expect(screen.getByDisplayValue('IP65')).toBeVisible();
  fireEvent.click(screen.getByText('Xem chênh lệch'));
  fireEvent.click(await screen.findByText('Xác nhận và gửi bản mới'));
  await waitFor(() =>
    expect(apiRequest).toHaveBeenCalledWith(
      expect.stringContaining('/task/handoff'),
      expect.objectContaining({
        body: expect.objectContaining({
          field: 'productFiles',
          removeId: 'old',
          issueId: 'issue',
          additional: [{ field: 'productSpec', value: 'IP65', specName: 'IP' }],
        }),
      }),
    ),
  );
});
