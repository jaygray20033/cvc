import { CN_VERIFICATIONS, type CnManualReview, completeCnReview } from '@cvc/shared';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it } from 'vitest';

import type { OptionDraftState } from '@/features/staff/cn-sourcing-api';
import { CnVerificationPanel, editCnOption } from '@/features/staff/pages/CnVerification';
import { setActiveLocale } from '@/lib/i18n';

const card = {
  manualReview: { checked: [...CN_VERIFICATIONS], comment: 'A' },
  product: { confirmed: true },
  legalVerificationConfirmed: true,
  unitPriceCny: '5',
} as OptionDraftState;
it.each([
  ['contactName', 'contact'],
  ['contactPhone', 'contact'],
  ['contactWechat', 'contact'],
  ['unifiedSocialCreditCode', 'legal'],
  ['companyAddress', 'legal'],
  ['unitPriceCny', 'price'],
  ['moqRaw', 'price'],
  ['tieredPrices', 'price'],
  ['taxIncluded', 'price'],
  ['quantityRaw', 'price,capacity'],
  ['model', 'specs'],
  ['specDiffNotes', 'specs'],
  ['leadTimeDaysRaw', 'terms'],
  ['incoterms', 'terms'],
  ['deliveryPlace', 'terms'],
  ['preliminaryPayment', 'terms'],
  ['fulfillment', 'terms'],
  ['validUntil', 'terms'],
  ['warrantyTerms', 'terms'],
  ['sourceChannel', ''],
])('invalidates only the checks linked to %s', (field, removed) => {
  const next = editCnOption(card, { [field]: 'changed' });
  expect(next.manualReview).toEqual({
    checked: CN_VERIFICATIONS.filter((k) => !removed.split(',').includes(k)),
    comment: 'A',
  });
  expect(next.product?.confirmed).toBe(removed !== 'specs');
  expect(next.legalVerificationConfirmed).toBe(removed !== 'legal');
  expect(completeCnReview(card.manualReview)).toBe(true);
});
it('requires fresh confirmation after a price change and after rechecking B', () => {
  expect(completeCnReview(editCnOption(card, { unitPriceCny: '5' }).manualReview)).toBe(true);
  const changed = editCnOption(card, { unitPriceCny: '6' });
  expect(completeCnReview(editCnOption(changed, { unitPriceCny: '5' }).manualReview)).toBe(false);
  const revised = editCnOption(card, { product: { ...card.product!, confirmed: false } });
  expect(editCnOption(revised, { product: card.product }).manualReview?.checked).not.toContain(
    'specs',
  );
});
it('requires individual clicks and keeps separate supplier notes', () => {
  setActiveLocale('vi');
  function Form() {
    const [review, onChange] = useState<CnManualReview>({ checked: [] });
    return <CnVerificationPanel review={review} disabled={false} specsReady onChange={onChange} />;
  }
  render(<Form />);
  for (const k of CN_VERIFICATIONS) fireEvent.click(screen.getByTestId('cn-check-' + k));
  expect(screen.getByText(/6\/6/)).toBeVisible();
  const notes = screen.getAllByRole('textbox');
  expect(notes).toHaveLength(4);
  fireEvent.change(notes[0], { target: { value: 'A' } });
  fireEvent.click(screen.getByTestId('cn-check-price'));
  expect(screen.getByText(/5\/6/)).toBeVisible();
  expect(notes[0]).toHaveValue('A');
  expect(notes[3]).toHaveValue('');
});
