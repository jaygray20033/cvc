import {
  CN_REVIEW_NOTES,
  CN_VERIFICATIONS,
  type CnManualReview,
  type CnVerification,
} from '@cvc/shared';
import { useTranslation } from 'react-i18next';

import type { OptionDraftState } from '../cn-sourcing-api';

const dependencies: Record<CnVerification, (keyof OptionDraftState)[]> = {
  contact: ['contactName', 'contactPhone', 'contactWechat', 'businessCardFileId'],
  legal: [
    'legalNameZh',
    'unifiedSocialCreditCode',
    'companyType',
    'province',
    'city',
    'companyAddress',
    'companyFiles',
    'businessLicenseFileId',
    'linkedUid',
  ],
  price: ['unitPriceCny', 'moqRaw', 'quantityRaw', 'unit', 'taxIncluded', 'tieredPrices'],
  capacity: ['quantityRaw'],
  specs: ['product', 'productName', 'model', 'specMatchStatus', 'specDiffNotes'],
  terms: [
    'leadTimeDaysRaw',
    'incoterms',
    'deliveryPlace',
    'preliminaryPayment',
    'fulfillment',
    'warrantyTerms',
    'validUntil',
    'quoteAttachmentFileIds',
  ],
};
export function editCnOption(
  o: OptionDraftState,
  patch: Partial<OptionDraftState>,
): OptionDraftState {
  const next = { ...o, ...patch };
  if ('uid' in patch)
    return {
      ...next,
      product: patch.product,
      manualReview: patch.manualReview,
      fulfillment: patch.fulfillment,
      reviewB: undefined,
      reviewD: undefined,
    };
  const invalid = CN_VERIFICATIONS.filter((key) =>
    dependencies[key].some((k) => k in patch && JSON.stringify(o[k]) !== JSON.stringify(patch[k])),
  );
  if (o.existingSupplier?.id !== next.existingSupplier?.id) invalid.push('legal', 'contact');
  if (invalid.includes('legal')) next.legalVerificationConfirmed = false;
  if (invalid.includes('specs')) {
    next.reviewB = undefined;
    if (next.product && !patch.product) next.product = { ...next.product, confirmed: false };
  }
  if (invalid.length) {
    next.reviewD = undefined;
    if (next.manualReview)
      next.manualReview = {
        ...next.manualReview,
        checked: next.manualReview.checked.filter((k) => !invalid.includes(k)),
      };
  }
  return next;
}

export function CnVerificationPanel({
  review = { checked: [] },
  disabled,
  specsReady,
  onChange,
}: {
  review?: CnManualReview;
  disabled: boolean;
  specsReady: boolean;
  onChange: (r: CnManualReview) => void;
}) {
  const { t } = useTranslation();
  return (
    <fieldset
      data-entry="verification"
      disabled={disabled}
      className="space-y-3 rounded-lg border border-line p-3"
    >
      <legend className="font-semibold">
        {t('cnReview.title')} · {review.checked.length}/{CN_VERIFICATIONS.length}
      </legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {CN_VERIFICATIONS.map((key) => (
          <label key={key} className="flex items-center gap-2">
            <input
              type="checkbox"
              data-testid={'cn-check-' + key}
              disabled={key === 'specs' && !specsReady}
              checked={review.checked.includes(key)}
              onChange={(e) =>
                onChange({
                  ...review,
                  checked: e.target.checked
                    ? [...review.checked, key]
                    : review.checked.filter((k) => k !== key),
                })
              }
            />
            {t('cnReview.' + key)}
          </label>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {CN_REVIEW_NOTES.map((key) => (
          <label key={key}>
            {t('cnReview.' + key)}
            <textarea
              data-entry={'review-' + key}
              className="block w-full rounded-md border border-line p-2"
              maxLength={2000}
              value={review[key] ?? ''}
              onChange={(e) => onChange({ ...review, [key]: e.target.value })}
            />
          </label>
        ))}
      </div>
    </fieldset>
  );
}
export function CnReviewSummary({ review }: { review?: CnManualReview | null }) {
  const { t } = useTranslation();
  if (!review) return null;
  return (
    <div className="break-words">
      <strong>
        {t('cnReview.title')} · {review.checked.length}/{CN_VERIFICATIONS.length}
      </strong>
      {CN_REVIEW_NOTES.map(
        (key) =>
          review[key] && (
            <p key={key} className="whitespace-pre-wrap">
              {t('cnReview.' + key)} · {review[key]}
            </p>
          ),
      )}
    </div>
  );
}
