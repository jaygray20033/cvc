import {
  CN_PRODUCT_GROUPS,
  type CnProduct,
  cnProductComparison,
  cnProductLimit,
  cnProductMime,
  emptyCnProduct,
  knownCnValue,
  type NormalizedBilingualSpec,
  validCnProductLink,
} from '@cvc/shared';
import { type ChangeEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button, Input, Textarea } from '@/components/ui';

import type { OptionDraftState as Card } from '../cn-sourcing-api';

type ProductCard = Pick<
  Card,
  'productName' | 'model' | 'specMatchStatus' | 'specDiffNotes' | 'product' | 'uid'
>;
export function evaluateProduct(card: ProductCard, rows: NormalizedBilingualSpec[]) {
  const product = card.product ?? emptyCnProduct();
  const result = cnProductComparison(rows, product.values);
  const ready =
    knownCnValue(card.productName) &&
    product.files.some((f) => f.group === 'photo') &&
    validCnProductLink(product.link) &&
    result.complete &&
    (!rows.length
      ? knownCnValue(product.details ?? '')
      : result.exact ||
        [card.specDiffNotes, product.alternative].every(
          (v) => knownCnValue(v) && v.trim().length >= 2,
        ));
  return { ...result, ready, product };
}
export function CnProductPanel({
  card,
  rows,
  disabled,
  change,
  upload,
}: {
  card: ProductCard;
  rows: NormalizedBilingualSpec[];
  disabled: boolean;
  change: (patch: Partial<Card>) => void;
  upload: (
    e: ChangeEvent<HTMLInputElement>,
    key: string,
    done: (id: string, name: string) => void,
  ) => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const [error, setError] = useState('');
  const [copy, setCopy] = useState(false);
  const { states, complete, exact, ready, product } = evaluateProduct(card, rows);
  const zh = i18n.language.startsWith('zh');
  function patch(fields: Partial<CnProduct>, extra: Partial<Card> = {}) {
    const next = { ...product, confirmed: false, ...fields };
    const comparison = cnProductComparison(rows, next.values);
    if (comparison.exact) next.alternative = '';
    if (rows.length) next.details = undefined;
    change({
      product: next,
      specMatchStatus: !rows.length
        ? 'NEEDS_REVIEW'
        : comparison.exact
          ? 'EXACT_MATCH'
          : card.specMatchStatus === 'ALTERNATIVE'
            ? 'ALTERNATIVE'
            : 'MINOR_DIFF',
      ...extra,
      ...(comparison.exact ? { specDiffNotes: '' } : {}),
    });
  }
  const requested = rows.map((r) => (zh && r.valueZh?.trim() ? r.valueZh : r.valueVi));
  return (
    <fieldset
      disabled={disabled}
      className="min-w-0 space-y-3 rounded-lg border border-line bg-surface p-3"
      data-testid="product-b"
    >
      <legend className="px-2 font-semibold">B · {t('cnProduct.title')}</legend>
      <div className="grid gap-3 sm:grid-cols-3">
        {(['productName', 'model', 'brand'] as const).map((k) => (
          <label key={k} className="min-w-0 text-sm">
            {k === 'brand' ? t('cnProduct.brand') : t('cnCards.' + k)}
            {k === 'productName' ? ' *' : ''}
            <Input
              data-entry={k === 'productName' ? 'match' : undefined}
              data-testid={'cn-' + k}
              maxLength={k === 'productName' ? 500 : 191}
              value={k === 'brand' ? product.brand : card[k]}
              onChange={(e) =>
                k === 'brand'
                  ? patch({ brand: e.target.value })
                  : patch({}, { [k]: e.target.value })
              }
            />
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>
          {t(
            !rows.length
              ? 'cnSourcing.specMatchNEEDS_REVIEW'
              : !complete
                ? 'cnProduct.missing'
                : exact
                  ? 'cnProduct.same'
                  : 'cnProduct.different',
          )}
        </strong>
        {!!rows.length && (
          <Button type="button" data-testid="product-copy" onClick={() => setCopy(true)}>
            {t('cnProduct.copy')}
          </Button>
        )}
      </div>
      {copy && (
        <div role="alert" className="space-y-2 rounded border border-amber-400 p-3">
          <p>{t('cnProduct.warning')}</p>
          <Button
            type="button"
            data-testid="product-overwrite"
            onClick={() => {
              patch({ values: requested, alternative: '' }, { specDiffNotes: '' });
              setCopy(false);
            }}
          >
            {t('cnProduct.overwrite')}
          </Button>
          <Button type="button" variant="secondary" onClick={() => setCopy(false)}>
            {t('cnProduct.cancel')}
          </Button>
        </div>
      )}
      {rows.length > 0 ? (
        <div className="divide-y divide-line text-sm">
          <div className="grid grid-cols-2 gap-2 pb-2 font-semibold">
            <span>{t('cnProduct.requested')}</span>
            <span>{t('cnProduct.actual')}</span>
          </div>
          {rows.map((r, i) => (
            <div key={i} className="grid grid-cols-2 items-center gap-2 py-2">
              <div className="min-w-0">
                <strong>{zh ? r.labelZh || r.labelVi : r.labelVi}</strong>
                <p>
                  {requested[i]} {r.unit}
                </p>
              </div>
              <label className="min-w-0">
                <Input
                  aria-label={zh ? r.labelZh || r.labelVi : r.labelVi}
                  data-testid={'actual-' + i}
                  maxLength={1000}
                  value={product.values[i] ?? ''}
                  onChange={(e) =>
                    patch({
                      values: rows.map((_, j) =>
                        j === i ? e.target.value : (product.values[j] ?? ''),
                      ),
                    })
                  }
                />
                <span className={states[i] === 'same' ? 'text-teal' : 'text-amber-700'}>
                  {r.unit} · {t('cnProduct.' + states[i])}
                </span>
              </label>
            </div>
          ))}
        </div>
      ) : (
        <label className="block">
          {t('cnProduct.empty')} *
          <Textarea
            data-testid="product-details"
            maxLength={2000}
            value={product.details ?? ''}
            onChange={(e) =>
              patch({ details: e.target.value, values: [], alternative: '' }, { specDiffNotes: '' })
            }
          />
        </label>
      )}
      {rows.length > 0 && !exact && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="min-w-0 sm:col-span-2">
            {t('cnSourcing.specMatchLabel')}{' '}
            <select
              className="block w-full min-w-0 rounded border border-line bg-surface p-2"
              value={card.specMatchStatus === 'ALTERNATIVE' ? 'ALTERNATIVE' : 'MINOR_DIFF'}
              onChange={(e) =>
                patch(
                  {},
                  {
                    specMatchStatus:
                      e.target.value === 'ALTERNATIVE' ? 'ALTERNATIVE' : 'MINOR_DIFF',
                  },
                )
              }
            >
              {(['MINOR_DIFF', 'ALTERNATIVE'] as const).map((k) => (
                <option key={k} value={k}>
                  {t('cnSourcing.specMatch' + k)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('cnProduct.reason')} *
            <Textarea
              data-testid="product-reason"
              maxLength={2000}
              value={card.specDiffNotes}
              onChange={(e) => patch({}, { specDiffNotes: e.target.value })}
            />
          </label>
          <label>
            {t('cnProduct.alternative')} *
            <Textarea
              data-testid="product-alternative"
              maxLength={2000}
              value={product.alternative}
              onChange={(e) => patch({ alternative: e.target.value })}
            />
          </label>
        </div>
      )}
      <div className="grid gap-3 lg:grid-cols-3">
        {CN_PRODUCT_GROUPS.map((group) => {
          const files = product.files.filter((f) => f.group === group);
          return (
            <div key={group} className="min-w-0 space-y-2 rounded bg-surface-alt p-2 text-sm">
              <label>
                {t('cnProduct.' + group)} ({files.length}/10)
                <input
                  type="file"
                  className="block w-full min-w-0 text-xs"
                  data-testid={'product-' + group}
                  disabled={files.length >= 10}
                  accept={cnProductMime(group).join(',')}
                  onChange={(e) => {
                    setError('');
                    const f = e.target.files?.[0];
                    if (!f) return;
                    if (
                      !cnProductMime(group).includes(f.type) ||
                      !f.size ||
                      f.size > cnProductLimit(f.type)
                    ) {
                      setError(t('cnProduct.fileError'));
                      e.target.value = '';
                      return;
                    }
                    void upload(e, card.uid + group, (id, name) =>
                      patch({ files: [...product.files, { id, name, group }] }),
                    );
                  }}
                />
              </label>
              {files.map((f) => (
                <div key={f.id}>
                  {f.name}{' '}
                  <button
                    type="button"
                    className="text-red-700"
                    onClick={() => patch({ files: product.files.filter((v) => v.id !== f.id) })}
                  >
                    {t('cnProduct.remove')}
                  </button>
                </div>
              ))}
            </div>
          );
        })}
      </div>
      {error && <p role="alert">{error}</p>}
      <label className="block text-sm">
        {t('cnProduct.link')}
        <Input
          placeholder="https://"
          maxLength={2048}
          data-entry="link"
          value={product.link}
          onChange={(e) => patch({ link: e.target.value })}
        />
      </label>
      {!validCnProductLink(product.link) && <p role="alert">{t('cnProduct.invalid')}</p>}
      <label className="flex items-center gap-2">
        <input
          data-testid="product-confirm"
          type="checkbox"
          checked={ready && product.confirmed}
          disabled={!ready}
          onChange={(e) => patch({ confirmed: e.target.checked })}
        />
        {t('cnProduct.confirm')}
      </label>
      {!ready && (
        <p className="text-xs text-muted">
          {t(rows.length ? 'cnProduct.required' : 'cnProduct.drawing')}
        </p>
      )}
    </fieldset>
  );
}
