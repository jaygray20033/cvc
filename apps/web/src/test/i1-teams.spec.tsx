import '@/lib/i18n';

import { CN_SOURCING_TEAMS } from '@cvc/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { ToastProvider } from '@/components/ui';
import { SourcingTeamsPanel } from '@/features/admin/components/SourcingTeamsPanel';
import { WarehouseAccessPanel } from '@/features/admin/components/WarehouseAccessPanel';
import { ApiClientError, apiRequest } from '@/lib/api-client';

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
  fireEvent.click(screen.getByRole('checkbox', { name: /CN10/ }));
  expect(screen.getByRole('checkbox', { name: /CN10/ })).not.toBeChecked();
  fireEvent.click(screen.getByRole('checkbox', { name: /CN10/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
  await waitFor(() =>
    expect(mock).toHaveBeenCalledWith(path + '/members/u1', {
      method: 'PUT',
      body: { codes: ['CN10'], updatedAt: staff.updatedAt },
    }),
  );
});

it('checks the existing account, requires explicit sales access and selects only active teams', async () => {
  const path = '/api/v1/admin/sourcing-teams';
  const email = 'staff@example.com';
  const teams = [
    ...CN_SOURCING_TEAMS.map((team) => ({ ...team, isActive: true })),
    { code: 'CN10', nameVi: 'Gốm', isActive: false },
  ];
  const codes = CN_SOURCING_TEAMS.map((t) => t.code);
  const member = { id: 'u2', name: 'Lin', codes, updatedAt: '2026-12-15T00:00:00.000Z' };
  let created = false;
  const mock = vi
    .mocked(apiRequest)
    .mockReset()
    .mockImplementation(async (url) => {
      if (url === path + '/candidates')
        return { id: member.id, name: member.name, email, needsSales: true };
      if (url === path + '/members') {
        created = true;
        return member;
      }
      return { teams, staff: created ? [member] : [] };
    });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <SourcingTeamsPanel />
      </ToastProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByText('Tạo hồ sơ tìm nguồn Trung Quốc'));
  fireEvent.change(screen.getByLabelText('Email tài khoản hiện có'), { target: { value: email } });
  fireEvent.click(screen.getByText('Kiểm tra tài khoản'));
  const submit = await screen.findByRole('button', { name: 'Tạo hồ sơ và phân đội' });
  expect(mock).toHaveBeenCalledWith(path + '/candidates', { method: 'POST', body: { email } });
  expect(submit).toBeDisabled();
  expect(screen.queryByRole('checkbox', { name: /CN10/ })).toBeNull();
  fireEvent.click(screen.getByLabelText('Chọn tất cả đội đang nhận phiếu'));
  expect(submit).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: /Tôi xác nhận/ }));
  expect(submit).toBeEnabled();
  fireEvent.click(submit);
  await waitFor(() =>
    expect(mock).toHaveBeenCalledWith(path + '/members', {
      method: 'POST',
      body: { email, userId: member.id, codes, grantSales: true },
    }),
  );
  await waitFor(() => expect(screen.getByRole('combobox')).toHaveValue(member.id));
  expect(screen.getByRole('checkbox', { name: /CN09/ })).toBeChecked();
});

it('assigns a single team to existing sales staff without granting another platform role', async () => {
  const path = '/api/v1/admin/sourcing-teams';
  const email = 'sales@example.com';
  const mock = vi
    .mocked(apiRequest)
    .mockReset()
    .mockImplementation(async (url) => {
      if (url === path + '/candidates')
        return { id: 'existing', name: 'Li', email, needsSales: false };
      if (url === path + '/members')
        return {
          id: 'existing',
          name: 'Li',
          codes: ['CN03'],
          updatedAt: '2026-12-15T00:00:00.000Z',
        };
      return { teams: CN_SOURCING_TEAMS.map((t) => ({ ...t, isActive: true })), staff: [] };
    });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <SourcingTeamsPanel />
      </ToastProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByText('Tạo hồ sơ tìm nguồn Trung Quốc'));
  fireEvent.change(screen.getByLabelText('Email tài khoản hiện có'), { target: { value: email } });
  fireEvent.click(screen.getByText('Kiểm tra tài khoản'));
  fireEvent.click(await screen.findByRole('checkbox', { name: /CN03/ }));
  expect(screen.queryByRole('checkbox', { name: /Tôi xác nhận/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Tạo hồ sơ và phân đội' }));
  await waitFor(() =>
    expect(mock).toHaveBeenCalledWith(path + '/members', {
      method: 'POST',
      body: { email, userId: 'existing', codes: ['CN03'], grantSales: false },
    }),
  );
});

it('shows a duplicate profile error without creating or replacing staff', async () => {
  const mock = vi
    .mocked(apiRequest)
    .mockReset()
    .mockResolvedValueOnce({ teams: [], staff: [] })
    .mockRejectedValueOnce(
      new ApiClientError({ status: 409, message: 'conflict', code: 'CONFLICT' }),
    );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <SourcingTeamsPanel />
      </ToastProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByText('Tạo hồ sơ tìm nguồn Trung Quốc'));
  fireEvent.change(screen.getByLabelText('Email tài khoản hiện có'), {
    target: { value: 'staff@example.com' },
  });
  fireEvent.click(screen.getByText('Kiểm tra tài khoản'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Hồ sơ đã tồn tại');
  expect(mock).toHaveBeenCalledTimes(2);
});
