import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { PublicTranslation } from './api';

type Source = {
  translation?: PublicTranslation;
  previewProducts?: Array<{ translation?: PublicTranslation }>;
};

// Map server paths onto existing public values only. Never mutate the query cache.
function localized<T extends Source>(source: T): T {
  const vi = source.translation?.vi;
  function visit(value: unknown, path: string): unknown {
    if (typeof value === 'string') return vi?.[path] ?? value;
    if (Array.isArray(value))
      return value.map((entry, i) => visit(entry, path + '.' + (path === 'media' ? entry.id : i)));
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [
        key,
        key === 'translation' ? child : visit(child, path ? path + '.' + key : key),
      ]),
    );
  }
  const item = vi ? (visit(source, '') as T) : { ...source };
  if (source.previewProducts) item.previewProducts = source.previewProducts.map(localized);
  return item;
}

export function useCatalogLanguage<T extends Source | undefined>(source: T) {
  const { t, i18n } = useTranslation();
  const vi = i18n.language.startsWith('vi');
  const [original, setOriginal] = useState(false);
  useEffect(() => setOriginal(false), [vi, source]);
  const variants = [
    source?.translation,
    ...(source?.previewProducts ?? []).map((item) => item.translation),
  ];
  const translated = variants.filter((v) => v && Object.keys(v.vi).length);
  const machine = translated.some((v) => v?.machine);
  const failed = variants.some((v) => v?.failed);
  const pending = variants.some((v) => v?.pending);
  const available = vi && translated.length > 0;
  const value = useMemo(
    () => (available && !original && source ? (localized(source) as T) : source),
    [available, original, source],
  );
  const notice =
    vi && (available || pending || failed) ? (
      <div className="my-1 flex flex-wrap items-center gap-x-2 text-xs leading-5 text-muted">
        {available && (
          <>
            <span>
              {machine ? t('admin.catalog.machineLabel') : t('admin.catalog.approvedLabel')}
            </span>
            <button
              type="button"
              className="min-h-8 font-semibold text-teal underline underline-offset-2"
              aria-pressed={original}
              onClick={() => setOriginal((v) => !v)}
            >
              {original ? t('admin.catalog.showTranslation') : t('admin.catalog.showOriginal')}
            </button>
          </>
        )}
        {failed ? t('admin.catalog.failedLabel') : pending ? t('admin.catalog.waitingLabel') : null}
      </div>
    ) : null;
  return { value, notice };
}
