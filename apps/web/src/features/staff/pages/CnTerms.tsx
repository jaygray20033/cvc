import {
  balancePercent,
  CN_BALANCE_TIMINGS,
  CN_PAYMENT_MODES,
  type CnPaymentDraft,
  type CnPreliminaryPayment,
  normalizeCnPayment,
} from '@cvc/shared';
import { useTranslation } from 'react-i18next';

import { FormField, Input, Select } from '@/components/ui';

import type { OptionDraftState } from '../cn-sourcing-api';

type Draft = Pick<OptionDraftState, 'deliveryPlace' | 'leadTimeDaysRaw' | 'preliminaryPayment'>;
function validDelivery(opt: Draft) {
  const days = Number(opt.leadTimeDaysRaw);
  return (
    !!opt.deliveryPlace?.trim() &&
    opt.deliveryPlace.trim().length <= 300 &&
    /^\d+$/.test(opt.leadTimeDaysRaw) &&
    days >= 1 &&
    days <= 365
  );
}
export function evaluateTerms(opt: Draft) {
  const preliminaryPayment = normalizeCnPayment(opt.preliminaryPayment);
  const deliveryPlace = opt.deliveryPlace?.trim();
  const leadTimeDays = Number(opt.leadTimeDaysRaw);
  if (!deliveryPlace || !validDelivery(opt) || !preliminaryPayment) return null;
  return { deliveryPlace, leadTimeDays, preliminaryPayment };
}

export function CnTerms({
  opt,
  disabled,
  change,
}: {
  opt: Draft;
  disabled: boolean;
  change: (patch: Partial<Draft>) => void;
}) {
  const { t } = useTranslation();
  const payment = opt.preliminaryPayment ?? { mode: '' };
  const patch = (fields: Partial<CnPaymentDraft>) =>
    change({ preliminaryPayment: { ...payment, ...fields } });
  const rest = balancePercent(payment.depositPercent?.trim().replace(',', '.') ?? '');
  const empty = { value: '', label: '—' };
  return (
    <fieldset className="min-w-0 space-y-2" disabled={disabled}>
      <legend className="text-sm font-semibold">{t('cnTerms.title')}</legend>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <FormField label={t('cnTerms.place')} required>
          {(props) => (
            <Input
              {...props}
              maxLength={300}
              data-entry="deliveryPlace"
              value={opt.deliveryPlace ?? ''}
              onChange={(e) => change({ deliveryPlace: e.target.value })}
            />
          )}
        </FormField>
        <FormField label={t('cnTerms.mode')} required>
          {(props) => (
            <Select
              {...props}
              data-entry="mode"
              value={payment.mode}
              options={[
                empty,
                ...CN_PAYMENT_MODES.map((value) => ({ value, label: t(`cnTerms.${value}`) })),
              ]}
              onChange={(e) =>
                change({
                  preliminaryPayment: {
                    mode: e.target.value as CnPaymentDraft['mode'],
                    note: payment.note,
                  },
                })
              }
            />
          )}
        </FormField>
        {payment.mode === 'DEPOSIT' && (
          <>
            <div>
              <FormField label={t('cnTerms.deposit')} required>
                {(props) => (
                  <Input
                    {...props}
                    inputMode="decimal"
                    maxLength={40}
                    data-entry="depositPercent"
                    value={payment.depositPercent ?? ''}
                    onChange={(e) => patch({ depositPercent: e.target.value })}
                  />
                )}
              </FormField>
              <output className="text-sm font-semibold">
                {t('cnTerms.balance')} · {rest ? rest + '%' : '—'}
              </output>
            </div>
            <FormField label={t('cnTerms.timing')} required>
              {(props) => (
                <Select
                  {...props}
                  data-entry="balanceTiming"
                  value={payment.balanceTiming ?? ''}
                  options={[
                    empty,
                    ...CN_BALANCE_TIMINGS.map((value) => ({ value, label: t(`cnTerms.${value}`) })),
                  ]}
                  onChange={(e) =>
                    patch({
                      balanceTiming: (e.target.value ||
                        undefined) as CnPaymentDraft['balanceTiming'],
                    })
                  }
                />
              )}
            </FormField>
          </>
        )}
        {payment.mode === 'DEFERRED' && (
          <FormField label={t('cnTerms.credit')} required>
            {(props) => (
              <Input
                {...props}
                inputMode="numeric"
                maxLength={40}
                data-entry="creditDays"
                value={payment.creditDays ?? ''}
                onChange={(e) => patch({ creditDays: e.target.value })}
              />
            )}
          </FormField>
        )}
        {payment.mode === 'OTHER' && (
          <FormField label={t('cnTerms.description')} required>
            {(props) => (
              <Input
                {...props}
                maxLength={500}
                data-entry="description"
                value={payment.description ?? ''}
                onChange={(e) => patch({ description: e.target.value })}
              />
            )}
          </FormField>
        )}
        <FormField label={t('cnTerms.note')}>
          {(props) => (
            <Input
              {...props}
              maxLength={500}
              data-entry="note"
              value={payment.note ?? ''}
              onChange={(e) => patch({ note: e.target.value })}
            />
          )}
        </FormField>
      </div>
      {!disabled && !evaluateTerms(opt) && (
        <p className="text-sm text-red-700" aria-live="polite">
          {!validDelivery(opt)
            ? t('cnTerms.deliveryError')
            : payment.mode === 'DEPOSIT'
              ? t('cnTerms.depositError')
              : payment.mode === 'DEFERRED'
                ? t('cnTerms.creditError')
                : t('cnTerms.required')}
        </p>
      )}
    </fieldset>
  );
}

export function CnTermsSummary({
  quote,
}: {
  quote: {
    deliveryPlace?: string | null;
    leadTimeDays: number | null;
    preliminaryPayment?: CnPreliminaryPayment | null;
  };
}) {
  const { t } = useTranslation();
  const p = quote.preliminaryPayment;
  if (!p) return null;
  const detail =
    p.mode === 'DEPOSIT'
      ? p.depositPercent +
        '% · ' +
        t('cnTerms.balance') +
        ' ' +
        balancePercent(p.depositPercent) +
        '% · ' +
        t(`cnTerms.${p.balanceTiming}`)
      : p.mode === 'OTHER'
        ? p.description
        : p.mode === 'DEFERRED'
          ? t('cnTerms.days', { count: p.creditDays })
          : null;
  return (
    <p className="text-sm [overflow-wrap:anywhere]">
      {[
        quote.deliveryPlace,
        t('cnSourcing.leadTimeDaysLabel') + ' ' + quote.leadTimeDays,
        t(`cnTerms.${p.mode}`),
        detail,
        p.note,
      ]
        .filter(Boolean)
        .join(' · ')}
    </p>
  );
}
