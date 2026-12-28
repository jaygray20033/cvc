import type { CnProgress, NormalizedBilingualSpec } from '@cvc/shared';
import { useTranslation } from 'react-i18next';
const labels: Record<string, string> = {
  lookup: 'cnSourcing.selectExistingSupplierLabel',
  supplier: 'cnSourcing.legalNameZhLabel',
  'company-code': 'cnCompany.code',
  'company-type': 'cnCompany.type',
  'company-province': 'cnSourcing.provinceLabel',
  'company-city': 'cnSourcing.cityLabel',
  'company-companyAddress': 'cnCompany.companyAddress',
  'company-mainProducts': 'cnCompany.mainProducts',
  'company-contactName': 'cnSourcing.contactNameLabel',
  'company-contactPhone': 'cnCompany.contact',
  'company-contactWechat': 'cnSourcing.contactWechatLabel',
  year: 'supplierDirectory.invalidYear',
  source: 'cnSourcing.sourceChannelLabel',
  sourceNote: 'cnSourcing.sourceNoteLabel',
  match: 'cnCards.productName',
  'product-photo': 'cnProduct.photo',
  link: 'cnProduct.link',
  'product-details': 'cnProduct.drawing',
  'product-copy': 'cnProduct.copy',
  'product-reason': 'cnProduct.reason',
  'product-alternative': 'cnProduct.alternative',
  'product-confirm': 'cnProduct.confirm',
  reviewB: 'thread.reviewB',
  reviewD: 'thread.reviewD',
  price: 'cnSourcing.unitPriceCnyLabel',
  quantityRaw: 'cnSourcing.quantityLabel',
  unit: 'cnSourcing.unitLabel',
  moqRaw: 'cnSourcing.moqLabel',
  taxIncluded: 'cnSourcing.quoteTax',
  validUntil: 'cnSourcing.validUntil',
  incoterms: 'cnSourcing.incotermsLabel',
  deliveryPlace: 'cnTerms.place',
  leadTimeDaysRaw: 'cnSourcing.leadTimeDaysLabel',
  warrantyTerms: 'cnSourcing.warrantyTermsLabel',
  mode: 'cnTerms.mode',
  note: 'cnTerms.note',
  depositPercent: 'cnTerms.deposit',
  balanceTiming: 'cnTerms.timing',
  creditDays: 'cnTerms.credit',
  description: 'cnTerms.description',
  fee: 'cnFulfillment.fee',
};
export function CnProgressLinks({
  progress,
  rows,
  jump,
  blocked,
}: {
  progress: CnProgress;
  rows: NormalizedBilingualSpec[];
  jump?: (field: string) => void;
  blocked: boolean;
}) {
  const { t, i18n } = useTranslation();
  function label(field: string) {
    const [prefix, key, part] = field.split('-');
    if (prefix === 'actual') {
      const row = rows[Number(key)];
      return (
        (i18n.language.startsWith('zh') && row?.labelZh) || row?.labelVi || t('cnProduct.actual')
      );
    }
    if (prefix === 'tier')
      return (
        t('cnSourcing.tieredPricesTitle') +
        ' ' +
        (Number(part) + 1) +
        ' · ' +
        t(
          'cnSourcing.' +
            {
              min: 'tierMinQtyPlaceholder',
              max: 'tierMaxQtyPlaceholder',
              price: 'tierPriceCnyPlaceholder',
            }[key],
        )
      );
    if (prefix === 'cn') {
      if (key === 'check') return t('cnReview.' + part);
      if (key === 'cap') return t('cnFulfillment.' + part);
      return t('cnFulfillment.' + key) + ' · ' + t('cnFulfillment.' + part);
    }
    return t(labels[field]);
  }
  return (
    <div className="mt-2 flex flex-wrap gap-1 text-xs">
      <div className="flex w-full flex-wrap gap-2 font-semibold">
        {Object.entries(progress.missing).map(([section, fields]) => (
          <span key={section} className={fields.length ? 'text-muted' : 'text-teal'}>
            {section} {fields.length ? '○' : '✓'}
          </span>
        ))}
      </div>
      {progress.ready ? (
        <strong className={blocked ? 'text-warning' : 'text-teal'}>
          {blocked ? t('thread.waitVn') : t('desk.ready')}
        </strong>
      ) : (
        <span className="w-full text-muted">{t('desk.missing')}</span>
      )}
      {Object.entries(progress.missing).map(([section, fields]) =>
        fields.map((field) => {
          const title = section + ' · ' + label(field);
          return jump ? (
            <button
              type="button"
              key={field}
              data-missing={field}
              onClick={() => jump(field)}
              className="max-w-full rounded-md border border-line px-2 py-1.5 text-left text-teal hover:bg-teal/10"
            >
              {title}
            </button>
          ) : (
            <span key={field}>{title}</span>
          );
        }),
      )}
    </div>
  );
}
