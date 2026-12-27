import '@/lib/i18n';

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { createRef } from 'react';
import { expect, it } from 'vitest';

import type { PublishedSourcingOption } from '@/features/buyer/api';
import { OptionsComparison } from '@/features/buyer/components/PublishedOptionsTable';
import type { Candidate } from '@/features/staff/pages/PublishOptionsForm';
import { type PricingEditor, VnPricing } from '@/features/staff/pages/VnPricing';

function mount(quantity: number | null) {
  const ref = createRef<PricingEditor>();
  const quote = {
    id: 'a',
    incoterms: 'EXW',
    moq: 50,
    unitPriceCny: '4.50',
    unit: 'pcs',
    leadTimeDays: 12,
    warrantyTerms: '12 tháng',
  } as Candidate;
  render(
    <VnPricing selected active readOnly={false} quote={quote} quantity={quantity} ref={ref} />,
  );
  const set = (key: string, value: string) =>
    fireEvent.change(screen.getByTestId('a-' + key), { target: { value } });
  const validate = async () => {
    let result;
    await act(async () => {
      result = await ref.current!.validate();
    });
    return result;
  };
  return { set, validate, quote };
}
it('keeps private cost separate, handles invalid values inline and requires another check after edits', async () => {
  const { set, validate, quote } = mount(10000);
  set('priceCny', '-1');
  set('moq', '10001');
  set('leadTimeDays', '0');
  set('paymentTerms', 'Trả trước');
  expect(await validate()).toBeUndefined();
  for (const key of ['priceCny', 'exchangeRate', 'moq', 'leadTimeDays', 'deliveryConditions'])
    expect(screen.getByTestId('a-' + key)).toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByTestId('a-paymentTerms')).toHaveValue('Trả trước');
  set('priceCny', '5');
  set('exchangeRate', '3980');
  set('moq', '100');
  set('leadTimeDays', '15');
  set('deliveryConditions', 'Giao ở kho');
  const check = screen.getByRole('checkbox');
  fireEvent.click(check);
  set('warrantyTerms', '30 tháng');
  expect(check).not.toBeChecked();
  expect(await validate()).toBeUndefined();
  expect(screen.getByTestId('cost-column')).toHaveTextContent('45.000 CNY');
  const planned = screen.getByTestId('sales-price');
  expect(planned).toHaveTextContent('199.000.000 ₫');
  expect(planned).not.toHaveTextContent('45.000 CNY');
  fireEvent.click(check);
  expect(await validate()).toMatchObject({
    exchangeRate: '3980',
    terms: { warrantyTerms: '30 tháng', moq: 100, confirmed: true },
  });
  expect(quote.warrantyTerms).toBe('12 tháng');
});
it('shows only unit prices without a known quantity', () => {
  const { set } = mount(null);
  set('priceCny', '1,005');
  set('exchangeRate', '1');
  expect(screen.getByTestId('sales-price')).toHaveTextContent('1,01 ₫');
  expect(screen.queryByText(/Tổng vốn|Tổng tiền hàng/)).toBeNull();
});
it('preserves fractional VND in buyer preview and omits totals when demand is unknown', () => {
  const options = [
    { id: 'a', displayUnitPriceVnd: '1.01', optionLabel: 'A' } as PublishedSourcingOption,
  ];
  const view = render(<OptionsComparison quantity={3} options={options} />);
  expect(within(screen.getByRole('table')).getByText('3,03 ₫')).toBeVisible();
  view.rerender(<OptionsComparison quantity={null} options={options} />);
  expect(screen.queryByText(/Tổng tiền hàng/)).toBeNull();
});
