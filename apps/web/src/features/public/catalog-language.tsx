import { CN_PROVINCES } from '@cvc/shared';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { PublicTranslation } from './api';

type Source = {
  id?: string;
  slug?: string;
  translation?: PublicTranslation;
  previewProducts?: Array<{ translation?: PublicTranslation }>;
};

// Localize labels only. Identity values (brand, legal name, model) stay verbatim.
const labels = new Map([
  ['型号', 'Mã mẫu'],
  ['品牌', 'Thương hiệu'],
  ['商标', 'Nhãn hiệu'],
  ['公司名称', 'Tên công ty'],
  ['企业名称', 'Tên doanh nghiệp'],
  ['货号', 'Mã hàng'],
  ['产品编号', 'Mã sản phẩm'],
  ['证书编号', 'Mã chứng nhận'],
  ['证书号', 'Mã chứng nhận'],
]);
const units = new Map([
  ['件', 'sản phẩm'],
  ['套', 'bộ'],
  ['毫米', 'mm'],
  ['厘米', 'cm'],
  ['公斤', 'kg'],
  ['千克', 'kg'],
  ['克', 'g'],
  ['毫升', 'ml'],
  ['升', 'lít'],
  ['米', 'm'],
  ['千瓦', 'kW'],
]);
function displayText(path: string, original: string, translated?: string) {
  if (path === 'province')
    return CN_PROVINCES.find((p) => p.nameZh === original.trim())?.nameVi ?? original;
  if (/^(?:specs\.\d+\.key|options\.\d+\.label|profileGroups\.\d+\.fields\.\d+\.label)$/.test(path))
    return translated ?? labels.get(original.trim()) ?? original;
  // Protected quantities are restored by the translator, including the Chinese unit.
  if (translated || path === 'moqSummary' || /^specs\.\d+\.value$/.test(path))
    return (translated ?? original).replace(
      /(\d)[ \t]*(毫米|厘米|公斤|千克|千瓦|毫升|升|克|米|件|套)(?!\p{Script=Han})/gu,
      (_, digit: string, unit: string) => digit + ' ' + units.get(unit),
    );
  return original;
}

// Map server paths onto existing public values only. Never mutate the query cache.
function localized<T extends Source>(source: T): T {
  const vi = source.translation?.vi;
  function visit(value: unknown, path: string): unknown {
    if (typeof value === 'string') return displayText(path, value, vi?.[path]);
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
  const item = visit(source, '') as T;
  if (source.previewProducts) item.previewProducts = source.previewProducts.map(localized);
  return item;
}

export function useCatalogLanguage<T extends Source | undefined>(source: T) {
  const { t, i18n } = useTranslation();
  const vi = i18n.language.startsWith('vi');
  const [original, setOriginal] = useState(false);
  useEffect(() => setOriginal(false), [vi, source?.id, source?.slug]);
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
    () => (vi && !original && source ? (localized(source) as T) : source),
    [vi, original, source],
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
