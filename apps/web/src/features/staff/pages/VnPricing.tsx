import {
  isCnQuotePrice,
  quoteTotal,
  SOURCING_INCOTERMS,
  validVnRate,
  vnUnitPrice,
} from '@cvc/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { forwardRef, type ReactNode, useImperativeHandle } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';

import { formatMoney } from '@/lib/format';

import { CnTermsSummary } from './CnTerms';
import type { Candidate } from './PublishOptionsForm';

const decimal = (s: string) => s.trim().replace(',', '.');
const reviewSchema = (quantity: number | null) =>
  z
    .object({
      priceCny: z.string().refine((v) => isCnQuotePrice(decimal(v)), 'priceError'),
      exchangeRate: z.string().refine((v) => validVnRate(decimal(v)), 'rateError'),
      moq: z
        .string()
        .regex(/^[1-9]\d{0,8}$/, 'moqError')
        .refine((v) => Number(v) <= 100000000, 'moqError')
        .refine((v) => quantity === null || Number(v) <= quantity, 'demandError'),
      leadTimeDays: z
        .string()
        .regex(/^[1-9]\d{0,2}$/, 'daysError')
        .refine((v) => Number(v) <= 365, 'daysError'),
      incoterms: z.enum(SOURCING_INCOTERMS),
      deliveryConditions: z.string().trim().min(1, 'required').max(500, 'long'),
      paymentTerms: z.string().trim().min(1, 'required').max(500, 'long'),
      warrantyTerms: z.string().trim().min(1, 'required').max(300, 'long'),
      notes: z.string().trim().max(2000, 'long'),
      confirmed: z.boolean().refine(Boolean, 'confirmError'),
    })
    .superRefine((v, ctx) => {
      const price = decimal(v.priceCny),
        rate = decimal(v.exchangeRate);
      if (isCnQuotePrice(price) && validVnRate(rate) && !vnUnitPrice(price, rate))
        ctx.addIssue({ code: 'custom', path: ['priceCny'], message: 'rangeError' });
    });
type Values = z.infer<ReturnType<typeof reviewSchema>>;
function pack({ priceCny, exchangeRate, notes, moq, leadTimeDays, ...terms }: Values) {
  return {
    priceCny: decimal(priceCny),
    exchangeRate: decimal(exchangeRate),
    notes,
    terms: {
      ...terms,
      moq: Number(moq),
      leadTimeDays: Number(leadTimeDays),
      confirmed: true as const,
    },
  };
}
export type Pricing = ReturnType<typeof pack>;
export interface PricingEditor {
  rejectPrivate: (field: string) => void;
  validate: () => Promise<Pricing | undefined>;
}
export const VnPricing = forwardRef<
  PricingEditor,
  {
    quote: Candidate;
    quantity: number | null;
    selected: boolean;
    active: boolean;
    readOnly: boolean;
    onEdit?: () => void;
    differences?: ReactNode;
  }
>(function VnPricing({ quote: q, quantity, selected, active, readOnly, onEdit, differences }, ref) {
  const { t, i18n } = useTranslation();
  const schema = reviewSchema(quantity);
  const received = q.updateReview?.sent;
  const saved = q.updateReview?.draft?.option ?? received ?? q.approval?.approved;
  const previous = (key: Exclude<keyof Values, 'confirmed'>) => {
    if (!received) return null;
    const value =
      key === 'priceCny'
        ? formatMoney(received.priceCny, 'CNY', i18n.language, 4)
        : key === 'exchangeRate' || key === 'notes'
          ? received[key]
          : received.terms[key];
    return (
      <small className="block text-muted">
        {t('updateReview.received')} · {value || '—'}
      </small>
    );
  };
  const {
    setError,
    register,
    watch,
    setValue,
    handleSubmit,
    formState: { errors },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    mode: 'onBlur',
    defaultValues: {
      priceCny: '',
      exchangeRate: q.exchangeRateVnd ?? '',
      moq: String(q.moq),
      leadTimeDays: String(q.leadTimeDays ?? ''),
      incoterms: SOURCING_INCOTERMS.find((v) => v === q.incoterms),
      deliveryConditions: '',
      paymentTerms: '',
      warrantyTerms: q.warrantyTerms ?? '',
      notes: '',
      confirmed: !!onEdit,
      ...(saved
        ? {
            ...saved.terms,
            priceCny: saved.priceCny,
            exchangeRate: saved.exchangeRate,
            notes: saved.notes,
            moq: String(saved.terms.moq),
            leadTimeDays: String(saved.terms.leadTimeDays),
          }
        : {}),
    },
  });
  useImperativeHandle(ref, () => ({
    rejectPrivate(field) {
      if (
        field === 'notes' ||
        field === 'warrantyTerms' ||
        field === 'deliveryConditions' ||
        field === 'paymentTerms'
      ) {
        if (onEdit) onEdit();
        else setValue('confirmed', false);
        setError(field, { type: 'server', message: 'privateError' });
      }
    },
    async validate() {
      let result: Pricing | undefined;
      await handleSubmit((data) => {
        result = pack(data);
      })();
      return result;
    },
  }));
  const reset = () => (onEdit ? onEdit() : setValue('confirmed', false));
  const price = decimal(watch('priceCny')),
    rate = decimal(watch('exchangeRate'));
  const unit = vnUnitPrice(price, rate);
  const cost = q.unitPriceCny;
  const error = (key: keyof Values) =>
    errors[key] && (
      <span className="block text-xs text-red-700" role="alert">
        {t('vnPrice.' + (errors[key]?.message || 'required'))}
      </span>
    );
  const input =
    'mt-1 w-full rounded-md border border-line bg-surface p-2 aria-[invalid=true]:border-red-600';
  function field(
    key: Exclude<keyof Values, 'confirmed' | 'incoterms' | 'notes'>,
    label: string,
    mode?: 'numeric' | 'decimal',
  ) {
    return (
      <label className="block min-w-0">
        {label}
        {previous(key)}
        <input
          className={input}
          inputMode={mode}
          aria-invalid={!!errors[key]}
          aria-required="true"
          {...register(key, { onChange: reset })}
          data-testid={q.id + '-' + key}
        />
        {error(key)}
      </label>
    );
  }
  const vnd = (amount: string) => formatMoney(amount, 'VND', i18n.language, 2, 2);
  return (
    <div hidden={!selected && !active}>
      <div className="grid min-w-0 grid-cols-1 rounded-lg border border-line text-sm sm:grid-cols-2">
        <section data-testid="cost-column" className="min-w-0 space-y-2 bg-surface-alt p-3">
          <h4 className="font-semibold">{t('vnCompare.original')}</h4>
          {differences}
          {cost && (
            <>
              <p>
                {t('buyer.rfq.internalCost')} · {formatMoney(cost, 'CNY', i18n.language, 4)}
              </p>
              {quantity != null && (
                <p>
                  {t('vnPrice.costTotal')} ·{' '}
                  {formatMoney(quoteTotal(cost, quantity, 4), 'CNY', i18n.language, 4)}
                </p>
              )}
            </>
          )}
          <p>
            MOQ · {q.moq} {q.unit} · {q.incoterms}
          </p>
          <CnTermsSummary quote={q} />
          <p>{q.warrantyTerms}</p>
        </section>
        {!readOnly && (
          <fieldset
            disabled={!selected}
            className="min-w-0 space-y-3 p-3"
            data-testid="sales-price"
          >
            <h4 className="font-semibold text-teal">{t('vnPrice.title')}</h4>
            {!selected && <p>{t('vnPrice.select')}</p>}
            {field('priceCny', t('buyer.rfq.buyerPrice') + ' (CNY)', 'decimal')}
            {field('exchangeRate', 'VND / CNY', 'decimal')}
            <div className="rounded bg-teal/5 p-2 font-semibold" aria-live="polite">
              <p>
                {t('buyer.rfq.estimatedVnd')} · {unit ? vnd(unit) : '—'}
              </p>
              {quantity != null && (
                <p>
                  {t('buyer.rfq.goodsTotal')} · {unit ? vnd(quoteTotal(unit, quantity, 2)!) : '—'}
                </p>
              )}
            </div>
            {field('moq', t('buyer.rfq.colMoq'), 'numeric')}
            {field('leadTimeDays', t('cnSourcing.leadTimeDaysLabel'), 'numeric')}
            <label className="block">
              Incoterms{previous('incoterms')}
              <select className={input} {...register('incoterms', { onChange: reset })}>
                {SOURCING_INCOTERMS.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            {field('deliveryConditions', t('vnPrice.deliveryConditions'))}
            {field('paymentTerms', t('vnPrice.paymentTerms'))}
            {field('warrantyTerms', t('buyer.rfq.warranty'))}
            <label className="block">
              {t('buyer.rfq.advice')}
              {previous('notes')}
              <textarea className={input} {...register('notes', { onChange: reset })} />
              {error('notes')}
            </label>
            {!onEdit && (
              <label className="block font-semibold">
                <input type="checkbox" {...register('confirmed')} /> {t('vnPrice.confirm')}
                {error('confirmed')}
              </label>
            )}
          </fieldset>
        )}
      </div>
    </div>
  );
});
