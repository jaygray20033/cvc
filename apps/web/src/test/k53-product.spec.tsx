import '@/lib/i18n';

import { emptyCnProduct } from '@cvc/shared';
import { fireEvent, render, screen } from '@testing-library/react';
import { type ComponentProps, useState } from 'react';
import { expect, it, vi } from 'vitest';

import { CnProductPanel } from '@/features/staff/pages/CnProductPanel';
import { setActiveLocale } from '@/lib/i18n';
it('asks for actual details instead of confirming a match on drawing-only requests', () => {
  setActiveLocale('vi');
  function Drawing() {
    const [card, setCard] = useState<ComponentProps<typeof CnProductPanel>['card']>({
      uid: 'opt-1',
      model: '',
      productName: 'LED',
      specDiffNotes: '',
      specMatchStatus: 'EXACT_MATCH',
      product: { ...emptyCnProduct(), files: [{ id: 'file', name: 'photo.jpg', group: 'photo' }] },
    });
    return (
      <>
        <CnProductPanel
          card={card}
          rows={[]}
          disabled={false}
          change={(patch) => setCard({ ...card, ...patch })}
          upload={vi.fn()}
        />
        <output>{card.specMatchStatus}</output>
      </>
    );
  }
  render(<Drawing />);
  const confirm = screen.getByTestId('product-confirm');
  expect(confirm).toBeDisabled();
  expect(screen.getByText('Cần đối chiếu')).toBeVisible();
  expect(screen.queryByTestId('product-copy')).toBeNull();
  fireEvent.change(screen.getByTestId('product-details'), { target: { value: 'E27, 5W' } });
  fireEvent.click(confirm);
  expect(confirm).toBeChecked();
  expect(screen.getByRole('status')).toHaveTextContent('NEEDS_REVIEW');
  fireEvent.change(screen.getByTestId('product-details'), { target: { value: 'Chưa rõ' } });
  expect(confirm).not.toBeChecked();
  expect(confirm).toBeDisabled();
});

it.each(['vi', 'zh'] as const)(
  'displays and copies the requested value in %s and blocks malformed video URLs',
  (locale) => {
    setActiveLocale(locale);
    const change = vi.fn();
    const expected = locale === 'vi' ? 'Nhựa' : '塑料';
    const { unmount } = render(
      <CnProductPanel
        card={{
          uid: 'card',
          model: '',
          productName: 'LED',
          specDiffNotes: '',
          specMatchStatus: 'EXACT_MATCH',
          product: {
            ...emptyCnProduct(),
            values: ['Nhựa'],
            link: 'https://video:99999/',
            files: [{ id: 'img', name: 'a.png', group: 'photo' }],
          },
        }}
        rows={[{ key: 'shell', labelVi: 'Vỏ', labelZh: '外壳', valueVi: 'Nhựa', valueZh: '塑料' }]}
        disabled={false}
        change={change}
        upload={vi.fn()}
      />,
    );
    expect(screen.getByText(expected)).toBeVisible();
    expect(screen.getByTestId('product-confirm')).toBeDisabled();
    fireEvent.click(screen.getByTestId('product-copy'));
    fireEvent.click(screen.getByTestId('product-overwrite'));
    expect(change).toHaveBeenCalledWith(
      expect.objectContaining({
        product: expect.objectContaining({ values: [expected], confirmed: false }),
      }),
    );
    unmount();
    setActiveLocale('vi');
  },
);
