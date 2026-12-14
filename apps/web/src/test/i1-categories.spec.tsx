import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { ToastProvider } from '@/components/ui';
import { CategoryManager } from '@/features/admin/components/CategoryManager';
import { buildCategoryTrail, suggestCategories } from '@/features/buyer/rfq-form-config';
import { apiRequest } from '@/lib/api-client';

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiRequest: vi.fn(),
}));

const parent = {
  id: 'a',
  name: 'Gia dụng',
  nameZh: null,
  slug: 'gia-dung',
  cnTeamCode: null,
  hidden: false,
  updatedAt: '2026-12-14T00:00:00.000Z',
  parentId: null,
  sortIndex: 0,
  productCount: 0,
};
const child = {
  ...parent,
  id: 'b',
  name: 'Bình giữ nhiệt',
  nameZh: '保温杯',
  slug: 'binh-giu-nhiet',
  cnTeamCode: 'CN10',
  parentId: 'a',
};
const url = '/api/v1/admin/categories';
function mount() {
  const mock = vi
    .mocked(apiRequest)
    .mockReset()
    .mockResolvedValue({
      items: [parent, child],
      teams: [
        { code: 'CN10', nameVi: 'Gia dụng', isActive: true },
        { code: 'CN11', isActive: false },
      ],
    });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <CategoryManager />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return mock;
}
it('adds a bilingual child with an active team, showing the warning until assigned', async () => {
  const mock = mount();
  await screen.findByText(/nhân viên Việt Nam cần chọn đội/);
  expect(screen.queryByRole('option', { name: /CN11/ })).toBeNull();
  const change = (label: RegExp, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  change(/Tên tiếng Việt/, 'Cốc sứ');
  change(/Tên tiếng Trung/, '瓷杯');
  change(/Ngành cha/, 'a');
  change(/Đội phụ trách/, 'CN10');
  expect(screen.queryByText(/nhân viên Việt Nam cần chọn đội/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Tạo danh mục mới' }));
  await waitFor(() =>
    expect(mock).toHaveBeenCalledWith(url, {
      method: 'POST',
      body: { name: 'Cốc sứ', slug: 'coc-su', nameZh: '瓷杯', parentId: 'a', cnTeamCode: 'CN10' },
    }),
  );
});
it('prevents invalid parents and hides children using versioned updates', async () => {
  const mock = mount();
  const [root, leaf] = await screen.findAllByRole('listitem');
  expect(within(root!).getByRole('button', { name: 'Ẩn' })).toBeDisabled();
  fireEvent.click(within(root!).getByRole('button', { name: 'Chỉnh sửa' }));
  expect(within(screen.getByLabelText(/Ngành cha/)).getAllByRole('option')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Hủy' }));
  fireEvent.click(within(leaf!).getByRole('button', { name: 'Ẩn' }));
  await waitFor(() =>
    expect(mock).toHaveBeenCalledWith(url + '/b', {
      method: 'PUT',
      body: { updatedAt: child.updatedAt, hidden: true },
    }),
  );
});
it('edits an existing category without moving its products', async () => {
  const mock = mount();
  const [, leaf] = await screen.findAllByRole('listitem');
  fireEvent.click(within(leaf!).getByRole('button', { name: 'Chỉnh sửa' }));
  expect(screen.getByLabelText(/Ngành cha/)).toHaveValue('a');
  expect(screen.getByLabelText(/Đội phụ trách/)).toHaveValue('CN10');
  fireEvent.change(screen.getByLabelText(/Tên tiếng Trung/), { target: { value: '保温壶' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
  await waitFor(() =>
    expect(mock).toHaveBeenCalledWith(url + '/b', {
      method: 'PUT',
      body: {
        name: child.name,
        nameZh: '保温壶',
        slug: child.slug,
        parentId: 'a',
        cnTeamCode: 'CN10',
        updatedAt: child.updatedAt,
      },
    }),
  );
});
it('shows real parent paths in RFQ suggestions', () => {
  expect(buildCategoryTrail(child, '', [parent, child])).toEqual([parent.name, child.name]);
  expect(suggestCategories('bình giữ nhiệt', [parent, child])[0]?.trail).toEqual([
    parent.name,
    child.name,
  ]);
});
