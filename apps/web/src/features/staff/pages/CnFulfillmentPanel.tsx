import {
  CN_REQUIREMENTS,
  type CnFulfillment,
  type CnFulfillmentDraft,
  type CnResponse,
  completeResponse,
  validSampleFee,
} from '@cvc/shared';
import { useTranslation } from 'react-i18next';

import { FormField, Input, Select } from '@/components/ui';
import { formatMoney } from '@/lib/format';

function parse(value: string) {
  return value === '' ? undefined : value === 'yes';
}
function selection(value?: boolean) {
  return value === undefined ? '' : value ? 'yes' : 'no';
}

export function CnFulfillmentPanel({
  value = {},
  disabled,
  change,
}: {
  value?: CnFulfillmentDraft;
  disabled: boolean;
  change: (next: CnFulfillmentDraft) => void;
}) {
  const { t } = useTranslation();
  const choices = [
    { value: '', label: '—' },
    { value: 'yes', label: t('cnFulfillment.yes') },
    { value: 'no', label: t('cnFulfillment.no') },
  ];
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-3">
      <legend className="text-sm font-semibold">{t('cnFulfillment.title')}</legend>
      {CN_REQUIREMENTS.map((key) => {
        const row = value[key] ?? {};
        const update = (patch: Partial<CnResponse>) =>
          change({ ...value, [key]: { ...row, ...patch } });
        return (
          <div
            key={key}
            className="grid min-w-0 gap-3 rounded-lg border border-line p-3 sm:grid-cols-2"
          >
            <FormField label={t(`cnFulfillment.${key}`)} required>
              {(props) => (
                <Select
                  {...props}
                  data-testid={'cn-cap-' + key}
                  options={choices}
                  value={selection(row.available)}
                  onChange={(e) =>
                    change({
                      ...value,
                      [key]: { details: row.details, available: parse(e.target.value) },
                      ...(key === 'sample' ? { sampleFeeCny: undefined } : {}),
                    })
                  }
                />
              )}
            </FormField>
            <FormField label={t(`cnFulfillment.${key}Details`)}>
              {(props) => (
                <Input
                  {...props}
                  maxLength={1000}
                  value={row.details ?? ''}
                  onChange={(e) => update({ details: e.target.value })}
                />
              )}
            </FormField>
            {row.available === false && (
              <>
                {(['reason', 'alternative'] as const).map((field) => (
                  <FormField key={field} label={t(`cnFulfillment.${field}`)} required>
                    {(props) => (
                      <Input
                        {...props}
                        data-testid={'cn-' + key + '-' + field}
                        maxLength={1000}
                        value={row[field] ?? ''}
                        onChange={(e) => update({ [field]: e.target.value })}
                      />
                    )}
                  </FormField>
                ))}
                {!completeResponse(row) && (
                  <p className="text-sm text-red-700 sm:col-span-2">
                    {t('cnFulfillment.exception')}
                  </p>
                )}
              </>
            )}
            {key === 'sample' && row.available === true && (
              <div>
                <FormField label={t('cnFulfillment.fee')}>
                  {(props) => (
                    <Input
                      {...props}
                      inputMode="decimal"
                      maxLength={40}
                      data-entry="fee"
                      value={value.sampleFeeCny ?? ''}
                      onChange={(e) => change({ ...value, sampleFeeCny: e.target.value })}
                    />
                  )}
                </FormField>
                {value.sampleFeeCny?.trim() &&
                  !validSampleFee(value.sampleFeeCny.trim().replace(',', '.')) && (
                    <p className="text-sm text-red-700">{t('cnFulfillment.invalidFee')}</p>
                  )}
              </div>
            )}
          </div>
        );
      })}
      <div className="grid gap-3 sm:grid-cols-2">
        {(['logo', 'oem'] as const).map((key) => (
          <FormField key={key} label={t(`cnFulfillment.${key}`)}>
            {(props) => (
              <Select
                {...props}
                options={choices}
                value={selection(value[key])}
                onChange={(e) => change({ ...value, [key]: parse(e.target.value) })}
              />
            )}
          </FormField>
        ))}
      </div>
    </fieldset>
  );
}

export function CnFulfillmentSummary({ value }: { value?: CnFulfillment | null }) {
  const { t, i18n } = useTranslation();
  if (!value) return null;
  const label = (answer: boolean) => t(answer ? 'cnFulfillment.yes' : 'cnFulfillment.no');
  return (
    <div className="space-y-1 text-sm [overflow-wrap:anywhere]">
      {CN_REQUIREMENTS.map((key) => {
        const row = value[key];
        return (
          <p key={key}>
            {[
              t(`cnFulfillment.${key}`),
              label(row.available),
              row.details,
              !row.available && row.reason,
              !row.available && row.alternative,
              key === 'sample' &&
                value.sampleFeeCny &&
                formatMoney(value.sampleFeeCny, 'CNY', i18n.language, 4),
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        );
      })}
      {(['logo', 'oem'] as const).map(
        (key) =>
          value[key] !== undefined && (
            <p key={key}>
              {t(`cnFulfillment.${key}`)} · {label(value[key])}
            </p>
          ),
      )}
    </div>
  );
}
