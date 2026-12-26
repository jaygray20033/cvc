import './cn-handoff.css';

import {
  CN_REQUIREMENTS,
  CN_REVIEW_NOTES,
  cnProductComparison,
  type CnProgress,
  type CnSourcingChannel,
  isCnQuotePrice,
  type NormalizedBilingualSpec,
  normalizeFulfillment,
} from '@cvc/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui';
import { formatMoney } from '@/lib/format';

import { cnDifferences, type evaluatePricing } from '../cn-pricing';
import type { OptionDraftState } from '../cn-sourcing-api';
import { CnFulfillmentSummary } from './CnFulfillmentPanel';
import { CnProgressLinks } from './CnProgress';
import { CnTermsSummary, evaluateTerms } from './CnTerms';

type Entry = {
  index?: number;
  opt: OptionDraftState;
  name?: string | null;
  pricing: ReturnType<typeof evaluatePricing>;
  progress: CnProgress;
};
interface Props {
  preview: boolean;
  entries: Entry[];
  rows: NormalizedBilingualSpec[];
  channels: CnSourcingChannel[];
  notes: string;
  request: string;
  blocked: boolean;
  edit: (uid: string, field?: string) => void;
  close: () => void;
}
type Cell = { label: string; field: string; value?: string | null; different?: boolean };
export function CnHandoff({
  preview,
  entries,
  rows,
  channels,
  notes,
  request,
  blocked,
  edit,
  close,
}: Props) {
  const { t, i18n } = useTranslation();
  const [reference, setReference] = useState(entries[0]?.opt.uid);
  const base = entries.find((e) => e.opt.uid === reference) ?? entries[0];
  if (!base) return <p>{t('cnComparison.none')}</p>;
  const money = (amount: string | null) =>
    amount === null ? '—' : formatMoney(amount, 'CNY', i18n.language, 4);
  const delta = (amount: string | null) =>
    amount && !amount.startsWith('-') && amount !== '0' ? '+' + money(amount) : money(amount);
  const heading = (i: number) =>
    t('cnSourcing.optionCardHeading', { index: (entries[i].index ?? i) + 1 });
  const columns = entries.map(({ opt: o, name, pricing, progress }, index) => {
    const diff = cnDifferences(pricing, base.pricing);
    const states = cnProductComparison(rows, o.product?.values ?? []).states;
    const tax =
      o.taxIncluded === null
        ? '—'
        : t(o.taxIncluded ? 'vnIntake.warehouseTaxIncluded' : 'vnIntake.warehouseTaxExcluded');
    const price = isCnQuotePrice(pricing.input.unitPriceCny)
      ? money(pricing.input.unitPriceCny)
      : '—';
    const details: Cell[] = [
      {
        label: t('desk.supplier'),
        field: o.mode === 'EXISTING' ? 'lookup' : 'supplier',
        value: name,
      },
      { label: t('cnCards.productName'), field: 'match', value: o.productName },
      { label: t('cnCards.model'), field: 'cn-model', value: o.model },
      { label: t('cnProduct.brand'), field: 'cn-brand', value: o.product?.brand },
      { label: t('cnSourcing.unitPriceCnyLabel'), field: 'price', value: price },
      ...(!preview
        ? [{ label: t('cnComparison.unitDelta'), field: 'price', value: delta(diff.unit) }]
        : []),
      {
        label: t('cnSourcing.quantityLabel'),
        field: 'quantityRaw',
        value: o.quantityRaw ? o.quantityRaw + ' ' + o.unit : '',
      },
      { label: t('cnSourcing.moqLabel'), field: 'moqRaw', value: o.moqRaw },
      { label: t('cnComparison.total'), field: 'quantityRaw', value: money(pricing.total) },
      ...(!preview
        ? [{ label: t('cnComparison.totalDelta'), field: 'quantityRaw', value: delta(diff.total) }]
        : []),
      { label: t('cnSourcing.quoteTax'), field: 'taxIncluded', value: tax },
      { label: t('cnSourcing.incotermsLabel'), field: 'incoterms', value: o.incoterms },
      { label: t('cnTerms.place'), field: 'deliveryPlace', value: o.deliveryPlace },
      {
        label: t('cnSourcing.leadTimeDaysLabel'),
        field: 'leadTimeDaysRaw',
        value: o.leadTimeDaysRaw,
      },
      { label: t('cnSourcing.validUntil'), field: 'validUntil', value: o.validUntil },
      {
        label: t('cnTerms.mode'),
        field: 'mode',
        value: o.preliminaryPayment?.mode ? t('cnTerms.' + o.preliminaryPayment.mode) : '',
      },
      ...(!preview
        ? CN_REQUIREMENTS.map((k) => {
            const row = o.fulfillment?.[k];
            return {
              label: t('cnFulfillment.' + k),
              field: 'cn-cap-' + k,
              value:
                typeof row?.available === 'boolean'
                  ? [
                      t(row.available ? 'cnFulfillment.yes' : 'cnFulfillment.no'),
                      row.details,
                      row.reason,
                      row.alternative,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : '',
            };
          })
        : []),
      { label: t('cnSourcing.warrantyTermsLabel'), field: 'warrantyTerms', value: o.warrantyTerms },
      ...rows.map((row, i) => {
        const zh = i18n.language.startsWith('zh');
        return {
          label: [(zh && row.labelZh) || row.labelVi, (zh && row.valueZh) || row.valueVi, row.unit]
            .filter(Boolean)
            .join(' · '),
          field: 'actual-' + i,
          value: o.product?.values[i],
          different: states[i] === 'different',
        };
      }),
      ...(!rows.length
        ? [{ label: t('cnProduct.drawing'), field: 'product-details', value: o.product?.details }]
        : []),
      {
        label: t('cnProduct.reason'),
        field: states.includes('different')
          ? 'product-reason'
          : rows.length
            ? 'actual-0'
            : 'product-details',
        value: o.specDiffNotes,
      },
      {
        label: t('cnProduct.alternative'),
        field: states.includes('different')
          ? 'product-alternative'
          : rows.length
            ? 'actual-0'
            : 'product-details',
        value: o.product?.alternative,
      },
      ...CN_REVIEW_NOTES.map((k) => ({
        label: t('cnReview.' + k),
        field: 'review-' + k,
        value: o.manualReview?.[k],
      })),
    ];
    return { o, index, details, progress, pricing };
  });
  const display = (cell: Cell) => (
    <>
      {cell.different && (
        <strong className="block text-amber-800">{t('cnComparison.different')}</strong>
      )}
      {cell.value?.trim() || '—'}
    </>
  );
  const back = (
    <Button type="button" variant="secondary" onClick={close}>
      {t('cnComparison.back')}
    </Button>
  );
  if (!preview)
    return (
      <div className="space-y-3">
        <p className="font-semibold text-teal">{t('cnComparison.internal')}</p>
        <label className="flex flex-wrap items-center gap-2">
          {t('cnComparison.baseline')}
          <select
            className="max-w-full rounded border border-line p-2"
            value={base.opt.uid}
            onChange={(e) => setReference(e.target.value)}
          >
            {entries.map(({ opt, name }, i) => (
              <option key={opt.uid} value={opt.uid}>
                {heading(i)} · {name || '—'}
              </option>
            ))}
          </select>
        </label>
        <p>
          {t('cnComparison.hint')} {t('cnComparison.edit')}
        </p>
        <div className="max-h-[55vh] overflow-auto rounded-lg border border-line">
          <table className="w-full border-separate border-spacing-0 text-left text-xs [overflow-wrap:anywhere]">
            <thead>
              <tr>
                <th className="sticky left-0 top-0 z-20 w-28 min-w-24 bg-surface-alt p-2">
                  {request}
                </th>
                {columns.map(({ o, index, progress }) => (
                  <th
                    key={o.uid}
                    scope="col"
                    className="sticky top-0 z-10 min-w-36 bg-surface-alt p-2"
                  >
                    {heading(index)} · {progress.percent}%
                    <span className="block text-teal">{entries[index].name}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {columns[0].details.map(({ label }, i) => (
                <tr key={i}>
                  <th
                    scope="row"
                    className="sticky left-0 w-28 min-w-24 border-t border-line bg-surface-alt p-2"
                  >
                    {label}
                  </th>
                  {columns.map(({ o, details }) => {
                    const cell = details[i];
                    return (
                      <td key={o.uid} className="max-w-72 border-t border-line align-top">
                        <button
                          type="button"
                          className="block min-h-10 w-full whitespace-pre-wrap p-2 text-left hover:bg-teal/10 focus-visible:ring-2"
                          onClick={() => edit(o.uid, cell.field)}
                        >
                          {display(cell)}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {back}
      </div>
    );
  return (
    <>
      <div className="cn-handoff-paper space-y-4 whitespace-pre-wrap [overflow-wrap:anywhere]">
        <h3 className="font-bold">
          {t('cnComparison.internal')} · {request}
        </h3>
        <p>
          <strong>{t('cnComparison.channels')}</strong> ·{' '}
          {channels.map((ch) => t('cnSourcing.channel' + ch)).join(' · ') || '—'}
        </p>
        <p>
          <strong>{t('cnSourcing.resultNotesLabel')}</strong> · {notes || '—'}
        </p>
        {columns.map(({ o, index, details, progress, pricing }) => {
          const terms = evaluateTerms(o);
          const files = [
            ...o.companyFiles.map((f) => t('cnCompany.' + f.group) + ' · ' + f.name),
            ...(o.product?.files ?? []).map((f) => t('cnProduct.' + f.group) + ' · ' + f.name),
            ...o.quoteFileNames.map((name) => t('cnComparison.original') + ' · ' + name),
          ];
          return (
            <article key={o.uid} className="space-y-2 rounded-lg border border-line p-3">
              <h3 className="font-bold text-teal">
                {heading(index)} · {progress.percent}% · {t('cnComparison.internal')}
              </h3>
              <p>
                {[o.legalNameEn, o.unifiedSocialCreditCode, o.province, o.city, o.companyAddress]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <p>
                {[
                  o.sourceChannel && t('cnSourcing.channel' + o.sourceChannel),
                  o.sourceChannel && o.sourceNotes[o.sourceChannel],
                  o.contactName,
                  o.contactPhone,
                  o.contactWechat,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <dl>
                {details.map((cell, i) => (
                  <div className="grid grid-cols-[38%_1fr] gap-2 border-t border-line py-1" key={i}>
                    <dt className="text-muted">{cell.label}</dt>
                    <dd>{display(cell)}</dd>
                  </div>
                ))}
              </dl>
              {pricing.input.tieredPrices.map((tier, i) => (
                <p key={i}>
                  {t('cnSourcing.tieredPricesTitle')} · {tier.minQty}–{tier.maxQty ?? '∞'} ·{' '}
                  {isCnQuotePrice(tier.unitPriceCny) ? money(tier.unitPriceCny) : '—'}
                </p>
              ))}
              {terms && <CnTermsSummary quote={terms} />}
              <CnFulfillmentSummary value={normalizeFulfillment(o.fulfillment)} />
              <p>
                {t('cnReview.title')} · {o.manualReview?.checked.length ?? 0}/6
              </p>
              <strong>
                {t('cnComparison.files')} · {files.length}
              </strong>
              <ul>
                {files.map((file, i) => (
                  <li key={i}>{file}</li>
                ))}
              </ul>
              <CnProgressLinks
                progress={progress}
                rows={rows}
                blocked={blocked}
                jump={(field) => edit(o.uid, field)}
              />
              <Button
                type="button"
                variant="secondary"
                onClick={() => edit(o.uid, Object.values(progress.missing).flat()[0])}
              >
                {t('cnComparison.back')} · {heading(index)}
              </Button>
            </article>
          );
        })}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {back}
        <Button type="button" onClick={() => window.print()}>
          {t('cnComparison.print')}
        </Button>
      </div>
    </>
  );
}
