import '@/lib/i18n';

import type { CnRevisionInfo } from '@cvc/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';

import { resolveNotificationTargetPath } from '@/features/shared/inbox-api';
import { HandoffRevision } from '@/features/staff/pages/HandoffRevision';
import { apiRequest } from '@/lib/api-client';

vi.mock('@/lib/api-client', () => ({ apiRequest: vi.fn().mockResolvedValue({ ok: true }) }));
function show(pending: CnRevisionInfo['pending'], vn = false) {
  vi.mocked(apiRequest).mockClear();
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <HandoffRevision
          info={{ optionId: 'a', taskId: 'task', id: 'v1', version: 1, pending, history: [] }}
          quote={{ warrantyTerms: '12 tháng', quantity: 200 }}
          vn={vn}
        />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
it('opens only the requested field and resets D after another edit before confirming', async () => {
  show({ field: 'warrantyTerms', reason: 'Kiểm tra bảo hành', id: 'issue' });
  expect(screen.queryByRole('combobox')).toBeNull();
  const input = screen.getByLabelText('Bảo hành');
  expect(input).toHaveValue('12 tháng');
  const change = (value: string) => fireEvent.change(input, { target: { value } });
  change('24 tháng');
  const check = screen.getByRole('checkbox');
  fireEvent.click(check);
  change('30 tháng');
  expect(check).not.toBeChecked();
  expect(screen.getByText('Xem chênh lệch')).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Trả lời yêu cầu của VN'), {
    target: { value: 'Đã liên hệ nhà máy' },
  });
  fireEvent.click(check);
  fireEvent.click(screen.getByText('Xem chênh lệch'));
  expect(await screen.findByText('12 tháng → 30 tháng')).toBeVisible();
  expect(apiRequest).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Xác nhận và gửi bản mới'));
  await waitFor(() =>
    expect(apiRequest).toHaveBeenCalledWith('/api/v1/staff/sourcing-thread/task/handoff', {
      method: 'POST',
      body: expect.objectContaining({
        issueId: 'issue',
        field: 'warrantyTerms',
        value: '30 tháng',
        checked: ['terms'],
        confirmed: true,
      }),
    }),
  );
});
it('requires both price and capacity checks for a proactive quantity change and a reason', async () => {
  show(null);
  fireEvent.click(screen.getByText('Chủ động cập nhật'));
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'quantity' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Số lượng' }), { target: { value: '250' } });
  const checks = screen.getAllByRole('checkbox');
  fireEvent.click(checks[0]);
  expect(screen.getByText('Xem chênh lệch')).toBeDisabled();
  fireEvent.click(checks[1]);
  fireEvent.click(screen.getByText('Xem chênh lệch'));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(apiRequest).not.toHaveBeenCalled();
});
it('sends a request for this revision without altering the quotation', async () => {
  show(null, true);
  fireEvent.click(screen.getByText('Yêu cầu TQ sửa'));
  fireEvent.change(screen.getByLabelText('Lý do'), { target: { value: 'Xác minh lại' } });
  fireEvent.click(screen.getByText('Yêu cầu TQ sửa'));
  await waitFor(() =>
    expect(apiRequest).toHaveBeenCalledWith('/api/v1/staff/sourcing-thread/task/handoff', {
      method: 'POST',
      body: { action: 'request', field: 'warrantyTerms', reason: 'Xác minh lại', revisionId: 'v1' },
    }),
  );
});
it('routes notifications to the same option even after a subsequent revision', () => {
  const data = { taskId: 'task', requestId: 'req', messageId: 'msg', optionId: 'a' };
  expect(resolveNotificationTargetPath('sales', 'sourcing.thread_cn', data)).toBe(
    '/app/staff/cn-sourcing/task?handoff=a',
  );
  expect(resolveNotificationTargetPath('sales', 'sourcing.thread_vn', data)).toBe(
    '/app/staff/vn-intake/req?handoff=a',
  );
});
