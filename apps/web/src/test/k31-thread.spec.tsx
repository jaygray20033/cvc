vi.mock('@/features/shared/FilePreview', () => ({ FilePreview: () => null }));
import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';

import { resolveNotificationTargetPath } from '@/features/shared/inbox-api';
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
