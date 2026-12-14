import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it } from 'vitest';

import { useCatalogLanguage } from '@/features/public/catalog-language';
import { SourcingProductTile } from '@/features/public/components/SourcingProductTile';
import { i18n } from '@/lib/i18n';

const product = {
  id: 'p',
  sku: 'ABC',
  category: null,
  moq: 1,
  leadTimeDays: null,
  publishedAt: null,
  name: '杯子',
  spec: '蓝色',
  specs: [],
  images: [],
  translation: { vi: { name: 'Cốc', spec: 'Xanh' }, machine: true, failed: false, pending: false },
};
afterEach(async () => {
  await i18n.changeLanguage('vi');
});
it('keeps canonical links and restores the original on demand and in Chinese', async () => {
  render(
    <MemoryRouter>
      <SourcingProductTile product={product} />
    </MemoryRouter>,
  );
  const href = screen.getByText('Cốc').closest('a')?.href;
  expect(screen.getByText('Dịch máy')).toBeTruthy();
  fireEvent.click(screen.getByText('Xem bản gốc'));
  expect(screen.getByText('杯子').closest('a')?.href).toBe(href);
  expect(screen.getByText('蓝色')).toBeTruthy();
  fireEvent.click(screen.getByText('Xem bản dịch'));
  expect(screen.getByText('Xanh')).toBeTruthy();
  await act(async () => {
    await i18n.changeLanguage('zh');
  });
  expect(screen.queryByText('Cốc')).toBeNull();
  expect(screen.getByText('杯子')).toBeTruthy();
  await act(async () => {
    await i18n.changeLanguage('vi');
  });
  expect(screen.getByText('Cốc')).toBeTruthy();
  expect(product.name).toBe('杯子');
});
it('falls back while failed and recovers after approval', () => {
  const tile = (failed: boolean) => (
    <MemoryRouter>
      <SourcingProductTile
        product={{
          ...product,
          translation: {
            ...product.translation,
            vi: failed ? {} : product.translation.vi,
            machine: false,
            failed,
          },
        }}
      />
    </MemoryRouter>
  );
  const view = render(tile(true));
  expect(screen.getByText('Bản gốc · Chưa dịch được')).toBeTruthy();
  expect(screen.getByText('杯子')).toBeTruthy();
  view.rerender(tile(false));
  expect(screen.getByText('Bản dịch đã duyệt')).toBeTruthy();
  expect(screen.getByText('Cốc')).toBeTruthy();
});
it('localizes nested store text and media by ID while preserving original previews', () => {
  const source = {
    translation: {
      ...product.translation,
      vi: { 'media.abc.caption': 'Ảnh', 'profileGroups.0.title': 'Xưởng' },
    },
    media: [{ id: 'abc', caption: '照片' }],
    profileGroups: [{ title: '工厂' }],
    previewProducts: [product],
  };
  function Profile() {
    const { value, notice } = useCatalogLanguage(source);
    return (
      <>
        {notice}
        <p>
          {value.media[0]?.caption} {value.profileGroups[0]?.title} {value.previewProducts[0]?.name}
        </p>
      </>
    );
  }
  render(<Profile />);
  expect(screen.getByText('Ảnh Xưởng Cốc')).toBeTruthy();
  fireEvent.click(screen.getByText('Xem bản gốc'));
  expect(screen.getByText('照片 工厂 杯子')).toBeTruthy();
});
