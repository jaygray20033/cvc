import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { ToastProvider } from '@/components/ui';
import { SourcingTeamsPanel } from '@/features/admin/components/SourcingTeamsPanel';
import { WarehouseAccessPanel } from '@/features/admin/components/WarehouseAccessPanel';
import { apiRequest } from '@/lib/api-client';

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiRequest: vi.fn(),
}));

it('changes Excel permission independently', async () => {
  const path = '/api/v1/admin/sourcing-teams/warehouse-access';
  const rights = { contacts: false, costs: true, exportExcel: false };
  const mock = vi.mocked(apiRequest).mockResolvedValue([{ id: 'u1', name: 'Chen', rights }]);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <WarehouseAccessPanel />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Xuất Excel' }));
  await waitFor(() =>
    expect(mock).toHaveBeenCalledWith(path + '/u1', {
      method: 'PUT',
      body: { ...rights, exportExcel: true },
    }),
  );
});

it('creates CN10, pauses a team and sends versioned staff changes', async () => {
  const team = { code: 'CN10', nameVi: 'Gốm', nameEn: 'Ceramics', nameZh: '陶瓷', isActive: true };
  const staff = { id: 'u1', name: 'Chen', codes: [], updatedAt: '2026-12-14T00:00:00.000Z' };
  const path = '/api/v1/admin/sourcing-teams';
  const mock = vi.mocked(apiRequest).mockResolvedValue({ teams: [team], staff: [staff] });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <SourcingTeamsPanel />
      </ToastProvider>
    </QueryClientProvider>,
  );
  const inputs = await screen.findAllByRole('textbox');
  [team.code, team.nameVi, team.nameZh, team.nameEn].forEach((value, i) =>
    fireEvent.change(inputs[i]!, { target: { value } }),
  );
  fireEvent.submit(inputs[0]!.closest('form')!);
  await waitFor(() => expect(mock).toHaveBeenCalledWith(path, { method: 'POST', body: team }));
  const edit = screen.getAllByRole('button')[0]!;
  await waitFor(() => expect(edit).toBeEnabled());
  fireEvent.click(edit);
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.submit(inputs[0]!.closest('form')!);
  await waitFor(() =>
    expect(mock).toHaveBeenCalledWith(path + '/CN10', {
      method: 'PATCH',
      body: { nameVi: team.nameVi, nameZh: team.nameZh, nameEn: team.nameEn, isActive: false },
    }),
  );
  const select = screen.getByRole('combobox');
  await waitFor(() => expect(select).toBeEnabled());
  fireEvent.change(select, { target: { value: 'u1' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /CN10/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
  await waitFor(() =>
    expect(mock).toHaveBeenCalledWith(path + '/members/u1', {
      method: 'PUT',
      body: { codes: ['CN10'], updatedAt: staff.updatedAt },
    }),
  );
});
