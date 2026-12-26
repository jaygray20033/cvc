import '@/lib/i18n';

import { fireEvent, render, screen } from '@testing-library/react';
import { type ComponentProps, useState } from 'react';
import { expect, it } from 'vitest';

import { CnTerms, CnTermsSummary, evaluateTerms } from '@/features/staff/pages/CnTerms';
import { setActiveLocale } from '@/lib/i18n';

it('keeps blank distinct from unconfirmed and clears incompatible fields on mode changes', () => {
  setActiveLocale('vi');
  function Form() {
    const [opt, setOpt] = useState<ComponentProps<typeof CnTerms>['opt']>({
      deliveryPlace: '上海',
      leadTimeDaysRaw: '12',
    });
    const terms = evaluateTerms(opt);
    return (
      <>
        <CnTerms opt={opt} disabled={false} change={(patch) => setOpt({ ...opt, ...patch })} />
        {terms && (
          <div data-testid="summary">
            <CnTermsSummary quote={terms} />
          </div>
        )}
      </>
    );
  }
  render(<Form />);
  const change = (label: RegExp, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const mode = /Hình thức thanh toán/;
  expect(screen.queryByTestId('summary')).toBeNull();
  change(mode, 'UNCONFIRMED');
  expect(screen.getByTestId('summary')).toHaveTextContent('Chưa xác nhận');
  change(mode, 'DEPOSIT');
  change(/Đặt cọc \(%/, '35,5');
  expect(screen.getByText(/Còn lại · 64.5%/)).toBeVisible();
  expect(screen.queryByTestId('summary')).toBeNull();
  change(/Thời điểm trả/, 'AFTER_RECEIPT');
  expect(screen.getByTestId('summary')).toHaveTextContent('Sau khi nhận hàng');
  change(mode, 'DEFERRED');
  change(/Số ngày trả chậm/, '1.5');
  expect(screen.queryByTestId('summary')).toBeNull();
  change(/Số ngày trả chậm/, '30');
  expect(screen.getByTestId('summary')).toHaveTextContent('30 ngày');
  change(mode, 'OTHER');
  change(/Mô tả điều kiện/, '   ');
  expect(screen.queryByTestId('summary')).toBeNull();
  change(/Mô tả điều kiện/, 'Chia ba đợt');
  expect(screen.getByTestId('summary')).toHaveTextContent('Chia ba đợt');
  change(mode, 'PREPAID');
  expect(screen.getByTestId('summary')).toHaveTextContent('100%');
  change(mode, 'DEPOSIT');
  expect(screen.getByLabelText(/Đặt cọc \(%/)).toHaveValue('');
});
