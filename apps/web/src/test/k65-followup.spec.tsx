import '@/lib/i18n';

import type { CnRevisionInfo } from '@cvc/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';

import { HandoffRevision } from '@/features/staff/pages/HandoffRevision';
import { apiRequest } from '@/lib/api-client';
import { uploadPlatformFile } from '@/lib/files-upload';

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
            offeredProduct: {
              brand: '',
              alternative: '',
              confirmed: true,
              link: '',
              values: [],
              files: [{ id: 'old', group: 'photo', name: 'old.png' }],
            },
          }}
        />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
it('previews a scanned replacement and binds the reply to the current issue', async () => {
  show(info);
  expect(screen.getByText(/Ảnh chi tiết/)).toBeVisible();
  expect(screen.getByRole('checkbox')).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Tệp cần thay'), { target: { value: 'old' } });
  fireEvent.change(screen.getByLabelText('Tài liệu sản phẩm'), {
    target: { files: [new File(['img'], 'new.png', { type: 'image/png' })] },
  });
  await screen.findByText('new.png');
  expect(uploadPlatformFile).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Ảnh thay thế' } });
  fireEvent.click(screen.getByText('Xem chênh lệch'));
  expect(await screen.findByText('old.png → new.png')).toBeVisible();
  fireEvent.click(screen.getByText('Xác nhận và gửi bản mới'));
  await waitFor(() =>
    expect(apiRequest).toHaveBeenCalledWith('/api/v1/staff/sourcing-thread/task/handoff', {
      method: 'POST',
      body: expect.objectContaining({
        issueId: 'issue',
        revisionId: 'r1',
        field: 'productFiles',
        file: { id: 'new', group: 'photo', name: 'new.png', replaceId: 'old' },
        checked: ['specs'],
      }),
    }),
  );
});
it('shows the current reason while waiting and prevents duplicate requests', () => {
  show(info, true);
  expect(screen.getByText(/Ảnh chi tiết/)).toBeVisible();
  expect(screen.queryByText('Yêu cầu TQ sửa')).toBeNull();
});
it('lets Sales read the latest reply and ask again for the new revision', async () => {
  show(
    {
      ...info,
      id: 'r2',
      version: 2,
      pending: null,
      history: [
        {
          version: 2,
          field: 'productFiles',
          before: 'old.png',
          after: 'new.png',
          reason: 'Ảnh thay thế',
          question: 'Ảnh chi tiết',
          unitPriceCny: '5',
        },
      ],
    },
    true,
  );
  expect(screen.getByText('old.png → new.png')).toBeVisible();
  expect(screen.getByText('Ảnh thay thế')).toBeVisible();
  fireEvent.click(screen.getByText('Yêu cầu TQ sửa'));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '  ' } });
  fireEvent.click(screen.getByText('Yêu cầu TQ sửa'));
  await screen.findByRole('alert');
  expect(apiRequest).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Xác minh bảo hành' } });
  fireEvent.click(screen.getByText('Yêu cầu TQ sửa'));
  await waitFor(() =>
    expect(apiRequest).toHaveBeenCalledWith('/api/v1/staff/sourcing-thread/task/handoff', {
      method: 'POST',
      body: expect.objectContaining({
        action: 'request',
        revisionId: 'r2',
        field: 'warrantyTerms',
      }),
    }),
  );
});
