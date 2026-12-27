import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { VnIntakeDetailResponse } from '../vn-intake-api';
import type { Candidate } from './PublishOptionsForm';

type Profile = {
  name: string | null;
  companyAddress: string | null;
  factoryScale: string | null;
  establishedYear: number | null;
  certificationsSummary: string | null;
};
export interface OfferComparison {
  company: Profile;
  productNameVi?: string | null;
  categoryVi?: string | null;
  specs: { key: string; label: string; unit?: string; requested: string; offered: string | null }[];
  internal: {
    originalName: string;
    originalProduct?: string;
    supplierContactName?: string;
    supplierContactPhone?: string;
    supplierContactWechat?: string;
  };
  preview: Profile & {
    productNameVi?: string | null;
    categoryVi?: string | null;
    specs: (string | null)[];
  };
}
const states = ['waiting', 'checking', 'updated', 'sent'] as const;
export function offerState(q: Candidate) {
  if (q.handoffRevision?.pending) return 'waiting';
  if (q.sentToBuyer) return 'sent';
  return (q.handoffRevision?.version ?? 1) > 1 ? 'updated' : 'checking';
}
export function OfferCounts({ items }: { items: Candidate[] }) {
  const { t } = useTranslation();
  const count = (rows: Candidate[]) => new Set(rows.map((q) => q.supplierKey ?? q.id)).size;
  return (
    <div role="status" className="flex flex-wrap items-center gap-2 text-sm">
      <strong>{t('vnCompare.received', { count: count(items), offers: items.length })}</strong>
      {states.map((key) => (
        <span className="rounded-md bg-surface-alt px-2 py-1" key={key}>
          {t('vnCompare.' + key)} · {count(items.filter((q) => offerState(q) === key))}
        </span>
      ))}
    </div>
  );
}
export function VnOfferComparison({
  q,
  detail,
  children,
}: {
  q: Candidate;
  detail: VnIntakeDetailResponse;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { intakeSheet: sheet, customerOriginal: request } = detail;
  const data = q.comparison;
  const preview = data?.preview;
  const internal = data?.internal;
  const title = sheet.normalizedProductNameVi || request.productName;
  const category = sheet.confirmedCategory?.name || request.category?.name;
  const specs = data?.specs.length
    ? data.specs
    : sheet.normalizedSpecs.map((row) => ({
        key: row.key,
        label: row.labelVi,
        unit: row.unit,
        requested: row.valueVi,
        offered: null,
      }));
  const fields = [
    'name',
    'companyAddress',
    'factoryScale',
    'establishedYear',
    'certificationsSummary',
  ] as const;
  function pair(key: string, label: string, left: ReactNode, right: ReactNode) {
    return (
      <div
        key={key}
        className="grid min-w-0 grid-cols-1 border-b border-line sm:grid-cols-2"
        data-testid="compare-row"
      >
        {[left, right].map((value, i) => (
          <div
            key={i}
            data-side={i ? 'preview' : 'internal'}
            className={
              'min-w-0 whitespace-pre-wrap p-3 ' + (i ? 'bg-teal/5 sm:border-l sm:border-line' : '')
            }
          >
            <div className="text-xs text-muted">
              <span className="sm:hidden">
                {t(i ? 'vnCompare.preview' : 'vnCompare.original')} ·{' '}
              </span>
              {label}
            </div>
            <div className="mt-1 font-medium">{value || '—'}</div>
          </div>
        ))}
      </div>
    );
  }
  return (
    <section className="min-w-0 overflow-hidden rounded-lg border border-line text-sm [overflow-wrap:anywhere]">
      <div className="hidden grid-cols-2 bg-surface-alt font-semibold sm:grid">
        <h4 className="p-3">{t('vnCompare.original')}</h4>
        <h4 className="p-3 text-teal">{t('vnCompare.preview')}</h4>
      </div>
      <p className="border-b border-line p-3 text-xs text-muted">{t('vnCompare.private')}</p>
      {fields.map((k) => pair(k, t('vnCompare.' + k), data?.company[k], preview?.[k]))}
      {pair(
        'product',
        t('vnCompare.product'),
        data?.productNameVi || title,
        data?.productNameVi ? preview?.productNameVi : title,
      )}
      {pair(
        'category',
        t('vnCompare.category'),
        data?.categoryVi || category,
        data?.categoryVi ? preview?.categoryVi : category,
      )}
      {pair(
        'qty',
        t('vnCompare.quantity'),
        q.quantity,
        sheet.normalizedQuantity ?? request.quantity,
      )}
      {pair('unit', t('vnCompare.unit'), q.unit, sheet.normalizedUnit || request.quantityUnit)}
      {specs.map((spec, i) =>
        pair(
          'spec-' + i,
          [spec.label, spec.unit].filter(Boolean).join(' · '),
          spec.offered,
          data?.specs.length ? preview?.specs[i] : spec.requested,
        ),
      )}
      {!specs.length &&
        pair('spec', t('vnCompare.specs'), q.actualDetails || q.specDiffNotes, null)}
      <aside className="min-w-0 space-y-2 bg-surface-alt p-3 sm:w-1/2" data-testid="internal-only">
        <h4 className="font-bold">{t('vnCompare.internal')}</h4>
        <p>
          {t('vnCompare.originalName')} ·{' '}
          {internal?.originalName || q.warehouseSupplier.legalNameZh}
        </p>
        {internal?.originalProduct && <p>{internal.originalProduct}</p>}
        <p>
          {t('vnCompare.contact')} ·{' '}
          {[
            internal?.supplierContactName,
            internal?.supplierContactPhone,
            internal?.supplierContactWechat,
          ]
            .filter(Boolean)
            .join(' · ') || '—'}
        </p>
        {children}
      </aside>
    </section>
  );
}
