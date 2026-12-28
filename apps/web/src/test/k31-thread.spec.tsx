vi.mock('@/features/shared/FilePreview', () => ({ FilePreview: () => null }));
import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';

import { resolveNotificationTargetPath } from '@/features/shared/inbox-api';
import { CnProgressLinks } from '@/features/staff/pages/CnProgress';
import { StaffThread } from '@/features/staff/StaffThread';
import { apiRequest } from '@/lib/api-client';

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiRequest: vi.fn(),
}));
it('routes both staff notices to the exact message', () => {
  const data = { requestId: 'r1', taskId: 'task1', messageId: 'm1' };
  expect(resolveNotificationTargetPath('sales', 'sourcing.thread_vn', data)).toBe(
    '/app/staff/vn-intake/r1?thread=task1&messageId=m1',
  );
  expect(resolveNotificationTargetPath('sales', 'sourcing.thread_cn', data)).toBe(
    '/app/staff/cn-sourcing/task1?thread=task1&messageId=m1',
  );
});
it('keeps text and approved attachment on lost response and retries with the same key', async () => {
  const api = vi.mocked(apiRequest);
  const data = { side: 'VN', messages: [], canSend: true, files: [{ id: 'a1', kind: 'MEDIA' }] };
  api.mockResolvedValue(data);
  const client = new QueryClient();
  const view = render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <StaffThread task="t1" request="r1" />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  const input = await screen.findByRole('textbox');
  fireEvent.change(input, { target: { value: 'Mẫu đèn' } });
  const details = view.container.querySelector('details')!;
  details.open = true;
  fireEvent(details, new Event('toggle'));
  const checkbox = await screen.findByRole('checkbox');
  fireEvent.click(checkbox);
  const submit = view.container.querySelector('fieldset > button')!;
  api.mockRejectedValueOnce(new Error('lost'));
  fireEvent.click(submit);
  await screen.findByRole('alert');
  expect(input).toHaveValue('Mẫu đèn');
  expect(checkbox).toBeChecked();
  api.mockResolvedValueOnce({ id: 'm1' });
  fireEvent.click(submit);
  await waitFor(() => expect(input).toHaveValue(''));
  const sends = api.mock.calls.filter(
    ([url, opts]) => url.endsWith('/t1') && opts?.method === 'POST',
  );
  expect(sends).toHaveLength(2);
  expect(sends[0][1]?.body).toEqual({
    body: 'Mẫu đèn',
    attachments: ['a1'],
    clientKey: expect.any(String),
  });
  expect(sends[1][1]?.body).toEqual(sends[0][1]?.body);
  view.unmount();
  client.clear();
});
it('distinguishes CN requests from normal messages and clears the group after sending', async () => {
  const api = vi.mocked(apiRequest);
  api.mockReset();
  const data = { side: 'CN', messages: [], canSend: true, canRequest: true, files: [] };
  api.mockResolvedValue(data);
  const client = new QueryClient();
  const view = render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <StaffThread task="t2" />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  const select = await screen.findByRole('combobox');
  expect(select).toHaveValue('');
  expect(screen.getAllByRole('option')).toHaveLength(5);
  fireEvent.change(select, { target: { value: 'specs' } });
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: '?!' } });
  const submit = view.container.querySelector('fieldset > button')!;
  expect(submit).toBeDisabled();
  fireEvent.change(input, { target: { value: '请确认灯座' } });
  api.mockResolvedValueOnce({ id: 'm2' });
  fireEvent.click(submit);
  await waitFor(() => expect(select).toHaveValue(''));
  expect(api).toHaveBeenCalledWith(
    '/api/v1/staff/sourcing-thread/t2',
    expect.objectContaining({
      body: expect.objectContaining({ group: 'specs', body: '请确认灯座' }),
    }),
  );
  view.unmount();
  client.clear();
});
it('keeps incomplete requests distinct from unread messages and opens the requested group', async () => {
  const api = vi.mocked(apiRequest);
  api.mockReset();
  const messages = ['files', 'notes', 'product', 'specs'].map((group, i) => ({
    id: 'm' + i,
    speaker: 'CN',
    threadName: 'Li',
    threadTeam: 'CN01',
    occurredAt: '2026-12-26T03:30:00Z',
    body: '请补充' + group,
    attachments: [],
    seenAt: '2026-12-26T03:33:00Z',
    issue: { group, code: 'REQ-0' + (i + 1), replied: i >= 2, corrected: i === 3 },
  }));
  api.mockResolvedValue({ side: 'VN', messages, files: [], canSend: true, canRequest: false });
  const client = new QueryClient(),
    edit = vi.fn();
  const view = render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <StaffThread task="t3" request="r3" onEdit={edit} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  await screen.findByText('Còn 3 yêu cầu');
  expect(screen.getByRole('button', { name: 'Gửi bản đã lưu · REQ-03' })).toBeDisabled();
  expect(screen.getAllByText(/Chưa có bản bàn giao/)).toHaveLength(3);
  expect(screen.getByRole('combobox', { name: 'Chọn tệp mới đã duyệt' })).toBeVisible();
  expect(screen.getAllByText(/^0\/2/)).toHaveLength(2);
  expect(screen.getByText(/^1\/2/)).toBeVisible();
  expect(screen.getByText(/^2\/2/)).toBeVisible();
  const reply = screen.getByLabelText('Trả lời yêu cầu REQ-02');
  const send = screen.getAllByRole('button', { name: 'Trả lời yêu cầu' })[1];
  fireEvent.change(reply, { target: { value: '?!' } });
  expect(send).toBeDisabled();
  fireEvent.change(reply, { target: { value: 'Khách cần hộp xanh' } });
  fireEvent.click(send);
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      '/api/v1/staff/sourcing-thread/t3',
      expect.objectContaining({
        body: expect.objectContaining({ replyToId: 'm1', body: 'Khách cần hộp xanh' }),
      }),
    ),
  );
  const buttons = screen.getAllByRole('button', { name: 'Mở nhóm chỉnh sửa' });
  expect(buttons).toHaveLength(3);
  fireEvent.click(buttons[1]);
  expect(edit).toHaveBeenCalledWith(messages[1].issue, messages[1].body);
  view.unmount();
  client.clear();
});

it('K3.4 shows current and previous values without marking unchanged rows', async () => {
  const api = vi.mocked(apiRequest);
  api.mockReset();
  api.mockResolvedValueOnce({
    side: 'CN',
    messages: [],
    canSend: true,
    files: [],
    baseRevision: 'v2',
  });
  const client = new QueryClient();
  const view = render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <StaffThread task="history-test" />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  const button = await screen.findByRole('button', { name: /Lịch sử bàn giao/ });
  const common = {
    approvedAt: '2026-12-26T10:00:00Z',
    category: ['Đèn'],
    product: ['LED'],
    quantity: [100, 'pcs'],
    notes: null,
    attachments: [],
  };
  const kelvin = { key: 'color', labelVi: 'Màu', valueVi: '3500', unit: 'K' };
  const size = { key: 'size', labelVi: 'Cỡ', valueVi: '60 × 110', unit: 'mm' };
  api.mockResolvedValueOnce({
    revisions: [
      {
        ...common,
        id: 'v2',
        version: 2,
        code: 'REQ-01',
        specifications: [kelvin, size, { key: 'base', labelVi: 'Đui', valueVi: 'E27' }],
      },
      {
        ...common,
        id: 'v1',
        version: 1,
        specifications: [kelvin, { ...size, valueVi: '50 × 90' }],
      },
    ],
  });
  fireEvent.click(button);
  await screen.findByText(/Đang áp dụng · v2/);
  const current = view.container.querySelector('details[open]')!;
  expect(current).toHaveTextContent('3500 K');
  expect(current.querySelector('del')).toHaveTextContent('50 × 90 mm');
  expect([...current.querySelectorAll('strong')].map((n) => n.textContent)).toEqual([
    'Cỡ · 60 × 110 mm',
    'Đui · E27',
  ]);
  expect(view.container.querySelector('details:not([open])')).not.toHaveTextContent('E27');
  view.unmount();
  client.clear();
});

it('distinguishes complete cards waiting for VN from missing B and D checks', () => {
  const progress = { uid: '1', ready: true, percent: 100, missing: { A: [], B: [], C: [], D: [] } };
  const view = render(<CnProgressLinks progress={progress} rows={[]} blocked />);
  expect(screen.getByText(/Chờ VN xử lý/)).toBeVisible();
  expect(screen.queryByText('Rà lại B và D')).toBeNull();
  view.rerender(
    <CnProgressLinks
      progress={{
        ...progress,
        ready: false,
        percent: 50,
        missing: { A: [], B: ['reviewB'], C: [], D: ['reviewD'] },
      }}
      rows={[]}
      blocked={false}
      jump={vi.fn()}
    />,
  );
  expect(screen.getByRole('button', { name: /Đã đối chiếu sản phẩm/ })).toBeVisible();
  expect(screen.getByRole('button', { name: /Đã xác nhận lại thông số/ })).toBeVisible();
});

it('sends only the saved version for the linked requirement after a reply', async () => {
  const api = vi.mocked(apiRequest);
  api.mockReset();
  const issue = { group: 'specs', code: 'REQ-01', replied: true, corrected: false };
  const msg = {
    id: 'm9',
    speaker: 'CN',
    threadName: 'Li',
    threadTeam: 'CN01',
    occurredAt: '2026-12-26T03:30:00Z',
    body: '灯头',
    attachments: [],
    seenAt: '2026-12-26T03:33:00Z',
  };
  const url = '/api/v1/staff/sourcing-thread/t9';
  let sent = false;
  api.mockImplementation(async (path) => {
    if (path === url + '/m9/correction') {
      sent = true;
      return { id: 'm9' };
    }
    return {
      side: 'VN',
      canSend: true,
      files: [],
      baseRevision: 'v1',
      messages: [{ ...msg, issue: { ...issue, corrected: sent } }],
    };
  });
  const client = new QueryClient();
  const view = render(
    <MemoryRouter initialEntries={['/?thread=t9&messageId=m9']}>
      <QueryClientProvider client={client}>
        <StaffThread task="t9" request="r9" version="saved" onEdit={vi.fn()} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  const button = await screen.findByRole('button', { name: 'Gửi bản đã lưu · REQ-01' });
  expect(sent).toBe(false);
  fireEvent.click(button);
  await screen.findByText(/^2\/2/);
  expect(api).toHaveBeenCalledWith(url + '/m9/correction', {
    method: 'POST',
    body: { expectedVersion: 'saved', baseRevision: 'v1' },
  });
  view.unmount();
  client.clear();
});
