import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button, Card } from '@/components/ui';

const fields = [
  'productName',
  'specification',
  'unit',
  'packaging',
  'sampleSchedule',
  'productionSchedule',
  'deliveryTerms',
  'depositPercent',
  'qc',
  'specialConditions',
  'claims',
] as const;

type TermValue = string | number | boolean | null | { name: string; value: string }[];
export type EditableTerms = Record<string, TermValue>;
export function ThreePartyDealRoomView({
  terms,
  locale,
  readonly,
  pending,
  onSave,
}: {
  terms: EditableTerms;
  locale: string;
  readonly: boolean;
  pending: boolean;
  onSave: (terms: EditableTerms) => void;
}) {
  const { t } = useTranslation(undefined, { lng: locale });
  const [draft, setDraft] = useState(terms);
  const specs = Array.isArray(draft.customSpecs) ? draft.customSpecs : [];
  function submit(event: FormEvent) {
    event.preventDefault();
    onSave(draft);
  }
  return (
    <Card>
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        {fields.map((key) => (
          <label className="grid gap-1" key={key}>
            {t('dealRoom.' + key)}
            <input
              className="rounded border p-2"
              readOnly={readonly}
              type={key === 'depositPercent' ? 'number' : 'text'}
              min={0}
              max={100}
              step="0.01"
              maxLength={2000}
              value={String(draft[key] ?? '')}
              onChange={(event) =>
                setDraft((current) => {
                  const next = { ...current };
                  if (event.target.value) next[key] = event.target.value;
                  else delete next[key];
                  return next;
                })
              }
            />
          </label>
        ))}
        <fieldset className="grid gap-2 sm:col-span-2">
          <legend>{t('dealRoom.specification')}</legend>
          {specs.map((spec, index) => (
            <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]" key={index}>
              {(['name', 'value'] as const).map((field) => (
                <input
                  key={field}
                  aria-label={
                    t(field === 'name' ? 'dealRoom.specName' : 'dealRoom.specValue') +
                    ' ' +
                    (index + 1)
                  }
                  className="min-w-0 rounded border p-2"
                  required
                  readOnly={readonly}
                  maxLength={field === 'name' ? 100 : 500}
                  value={spec[field]}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      customSpecs: specs.map((row, i) =>
                        i === index ? { ...row, [field]: event.target.value } : row,
                      ),
                    })
                  }
                />
              ))}
              {!readonly && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      customSpecs: specs.filter((_, i) => i !== index),
                    })
                  }
                >
                  {t('dealRoom.removeSpec')}
                </Button>
              )}
            </div>
          ))}
          {!readonly && specs.length < 50 && (
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                setDraft({
                  ...draft,
                  customSpecs: [...specs, { name: '', value: '' }],
                })
              }
            >
              {t('dealRoom.addSpec')}
            </Button>
          )}
        </fieldset>
        {Object.entries(draft)
          .filter(([key]) => !fields.some((field) => field === key) && key !== 'customSpecs')
          .map(([key, value]) => (
            <div key={key} className="sm:col-span-2">
              <strong>{key}</strong>
              <p>{typeof value === 'object' ? JSON.stringify(value) : String(value)}</p>
            </div>
          ))}
        {!readonly && (
          <Button type="submit" disabled={pending}>
            {t('dealRoom.saveTerms')}
          </Button>
        )}
      </form>
    </Card>
  );
}
