import '@/lib/i18n';

import { type CnFulfillmentDraft, normalizeFulfillment } from '@cvc/shared';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it } from 'vitest';

import {
  CnFulfillmentPanel,
  CnFulfillmentSummary,
} from '@/features/staff/pages/CnFulfillmentPanel';
import { setActiveLocale } from '@/lib/i18n';

it('validates each exception separately and clears obsolete sample fees', () => {
  setActiveLocale('vi');
  function Form() {
    const [value, change] = useState<CnFulfillmentDraft>({});
    return (
      <>
        <CnFulfillmentPanel value={value} change={change} disabled={false} />
        <div data-testid="summary">
          <CnFulfillmentSummary value={normalizeFulfillment(value)} />
        </div>
      </>
    );
  }
  render(<Form />);
  const set = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
  const answer = (key: string, value: string) => set(screen.getByTestId('cn-cap-' + key), value);
  const summary = screen.getByTestId('summary');
  answer('sample', 'yes');
  set(screen.getByLabelText(/Số lượng và mô tả mẫu/), '2 bóng mẫu');
  set(screen.getByLabelText(/Phí mẫu/), '-1');
  expect(screen.getByText(/Phí mẫu phải/)).toBeVisible();
  answer('packaging', 'no');
  set(screen.getByLabelText(/Yêu cầu đóng gói/), '100 cái/thùng');
  set(screen.getByTestId('cn-packaging-reason'), 'Thùng nhỏ');
  answer('documents', 'yes');
  set(screen.getByLabelText(/Phí mẫu/), '0');
  expect(summary).toBeEmptyDOMElement();
  set(screen.getByTestId('cn-packaging-alternative'), '50 cái/thùng × 200 thùng');
  expect(summary).toHaveTextContent('2 bóng mẫu');
  expect(summary).toHaveTextContent('0 CNY');
  expect(summary).toHaveTextContent('50 cái/thùng × 200 thùng');
  answer('documents', 'no');
  expect(summary).toBeEmptyDOMElement();
  answer('documents', 'yes');
  answer('sample', 'no');
  expect(screen.queryByLabelText(/Phí mẫu/)).toBeNull();
  answer('sample', 'yes');
  expect(screen.getByLabelText(/Phí mẫu/)).toHaveValue('');
  answer('packaging', 'yes');
  expect(summary).not.toHaveTextContent('Thùng nhỏ');
});
