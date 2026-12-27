import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { BuyerMaterials, SharedMaterials } from '@/features/staff/pages/BuyerMaterials';
import { apiRequest } from '@/lib/api-client';
vi.mock('@/lib/api-client', () => ({ apiRequest: vi.fn() }));
vi.mock('@/features/shared/FilePreview', () => ({
  FilePreview: ({ onInspection }: { onInspection: (value: string) => void }) => (
    <button onClick={() => onInspection('receipt')}>Inspect</button>
  ),
}));
it('requires opening and five checks before sharing, supports internal and reconsideration', async () => {
  const client = new QueryClient();
  const draw = (decision: 'PENDING' | 'INTERNAL') => (
    <QueryClientProvider client={client}>
      <BuyerMaterials
        path="/materials/"
        files={[{ id: 'abc', group: 'photo', sequence: decision === 'PENDING' ? 0 : 1, decision }]}
      />
    </QueryClientProvider>
  );
  const { rerender } = render(draw('PENDING'));
  const share = screen.getByText('Chia sẻ với khách');
  const fields = screen.getAllByRole('checkbox');
  expect(fields).toHaveLength(5);
  expect(fields[0]).toBeDisabled();
  fireEvent.click(screen.getByText('Inspect'));
  for (const field of fields) {
    expect(share).toBeDisabled();
    fireEvent.click(field);
  }
  fireEvent.click(share);
  await waitFor(() =>
    expect(apiRequest).toHaveBeenCalledWith('/materials/abc/review', {
      method: 'POST',
      body: {
        proof: 'receipt',
        checks: { contact: true, cost: true, source: true, identity: true, internal: true },
        decision: 'SHARED',
        sequence: 0,
      },
    }),
  );
  await waitFor(() => expect(share).toBeEnabled());
  fireEvent.click(screen.getByText('Giữ nội bộ'));
  await waitFor(() =>
    expect(apiRequest).toHaveBeenCalledWith('/materials/abc/review', {
      method: 'POST',
      body: { decision: 'INTERNAL', sequence: 0 },
    }),
  );
  rerender(draw('INTERNAL'));
  await waitFor(() => expect(screen.getByText('Xét lại')).toBeEnabled());
  fireEvent.click(screen.getByText('Xét lại'));
  await waitFor(() =>
    expect(apiRequest).toHaveBeenCalledWith('/materials/abc/review', {
      method: 'POST',
      body: { decision: 'PENDING', sequence: 1 },
    }),
  );
});

it('revokes only the last active publication grant, including older versions', async () => {
  const row = {
    revisionId: 'v1',
    fileId: 'a',
    target: 'BUYER',
    sequence: 1,
    decision: 'SHARED',
    attachment: {
      revision: {
        kind: 'PUBLICATION',
        version: 1,
        proposal: { optionLabel: 'A', mediaFileIds: ['a'] },
      },
    },
  };
  const revoked = { ...row, decision: 'REVOKED', sequence: 2 };
  vi.mocked(apiRequest)
    .mockResolvedValueOnce([row, { ...row, revisionId: 'v2' }, { ...revoked, revisionId: 'v2' }])
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce([row, revoked]);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  try {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SharedMaterials base="/request" userId="u" />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByText('Thu hồi quyền xem của khách'));
    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith('/request/revisions/v1/files/a/revoke', {
        method: 'POST',
        body: { target: 'BUYER', confirmed: true },
      }),
    );
    await waitFor(() => expect(screen.queryByText('Thu hồi quyền xem của khách')).toBeNull());
  } finally {
    confirm.mockRestore();
  }
});
