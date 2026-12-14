import { createHash } from 'node:crypto';

import { normalizeCompanyProfileGroups, pruneCompanyProfileGroups } from '@cvc/shared';

import { containsPurchasePrice, normalizeProductOptions } from './catalog-format';
import { detectStorefrontContactViolation } from './public-contact';

export const productTextKeys = [
  'name',
  'description',
  'spec',
  'packagingInfo',
  'deliveryInfo',
  'certificationInfo',
] as const;
export const storeTextKeys = [
  'tagline',
  'description',
  'industrySummary',
  'factoryScale',
  'moqSummary',
  'leadTimeSummary',
  'certificatesSummary',
] as const;
type Attributes = Array<{ key: string; value: string }>;
type ProductText = Partial<Record<(typeof productTextKeys)[number], string | null>> & {
  sku: string;
  specs: Attributes;
  options: unknown;
};
type StoreText = Partial<Record<(typeof storeTextKeys)[number], string | null>> & {
  name: string;
  profileGroups: unknown;
  media?: Array<{ id: string; caption: string | null }>;
};
const identity =
  /^(?:品牌|商标|公司名称|企业名称|型号|货号|产品编号|证书编号|证书号|brand|sku|model|thương hiệu|mã sản phẩm|mã chứng nhận|tên pháp nhân|tên công ty|certificate (?:code|number))$/iu;
const privateText =
  /(?:微信|电话|联系方式|手机号|邮箱|进货价|采购价|成本价|出厂价|底价|giá\s*(?:vốn|nhập)|cost\s*price|purchase\s*price)/iu;
const marker = /⟦|⟧/u;
export function isCatalogTextSafe(text: string) {
  return (
    !marker.test(text) &&
    !privateText.test(text) &&
    !detectStorefrontContactViolation(text) &&
    !text.split(/[\n•]/u).some((line) => containsPurchasePrice(line))
  );
}

export function safePublicText(value: string | null | undefined) {
  return value && isCatalogTextSafe(value) ? value : null;
}

// Context is part of the version: a value such as "白色" can move to another option.
export interface CatalogField {
  path: string;
  original: string;
  hash: string;
  protectedTerms: string[];
}
function collector(terms: string[]) {
  const fields: CatalogField[] = [];
  const known = [...new Set(terms.map((v) => v.trim()).filter(Boolean))].sort(
    (a, b) => b.length - a.length || a.localeCompare(b),
  );
  function add(path: string, value: string | null | undefined, context = '') {
    if (!value?.trim() || !isCatalogTextSafe(value) || !isCatalogTextSafe(context)) return;
    const protectedTerms = known.filter((v) => value.includes(v));
    const hash = createHash('sha256')
      .update(JSON.stringify([path, context, value, protectedTerms]))
      .digest('hex');
    const field = { path, original: value, protectedTerms, hash };
    if (/\p{Script=Han}/u.test(protectText(field).text)) fields.push(field);
  }
  return { fields, add };
}

export function productFields(p: ProductText, terms: string[] = []) {
  const options = normalizeProductOptions(p.options);
  const { fields, add } = collector([
    ...terms,
    p.sku,
    ...p.specs.filter((s) => identity.test(s.key.trim())).map((s) => s.value),
    ...options.filter((o) => identity.test(o.label.trim())).flatMap((o) => o.values),
  ]);
  for (const key of productTextKeys) add(key, p[key]);
  p.specs.forEach(({ key, value }, i) => {
    if (identity.test(key.trim()) || !isCatalogTextSafe(key + ':') || !isCatalogTextSafe(value))
      return;
    add('specs.' + i + '.key', key);
    add('specs.' + i + '.value', value, key);
  });
  options.forEach(({ label, values }, i) => {
    if (identity.test(label.trim()) || !isCatalogTextSafe(label + ':')) return;
    add('options.' + i + '.label', label);
    values.forEach((value, j) => add('options.' + i + '.values.' + j, value, label));
  });
  return fields;
}

export function storeFields(store: StoreText, terms: string[] = []) {
  const groups = pruneCompanyProfileGroups(normalizeCompanyProfileGroups(store.profileGroups));
  const { fields, add } = collector([
    ...terms,
    store.name,
    ...groups.flatMap((g) =>
      g.fields.filter((f) => identity.test(f.label.trim())).map((f) => f.value),
    ),
  ]);
  for (const key of storeTextKeys) add(key, store[key]);
  store.media?.forEach((m) => add('media.' + m.id + '.caption', m.caption));
  groups.forEach((group, i) => {
    const prefix = 'profileGroups.' + i;
    if (!group.key) add(prefix + '.title', group.title);
    group.fields.forEach((field, j) => {
      if (
        identity.test(field.label.trim()) ||
        field.key === 'certificateIssuer' ||
        !isCatalogTextSafe(field.label + ':')
      )
        return;
      const base = prefix + '.fields.' + j;
      const section = group.key ?? group.title;
      if (!field.key) add(base + '.label', field.label, section);
      add(base + '.value', field.value, section + '/' + (field.key ?? field.label));
    });
  });
  return fields;
}

const fixed =
  /(?:ISO|GB\/T|GB|IEC|EN|ASTM|DIN|RoHS|CE|UL|FCC|CCC)(?:[ -]?[A-Z]*\d+(?:[.:\-/]\d+)*)?|[A-Za-z][A-Za-z0-9]*(?:[-_./][A-Za-z0-9]+)*|[¥￥$€₫]|人民币|美元|越南盾|[+-]?\d+(?:[.,:/-]\d+)*(?:[ \t]?(?:[A-Za-z]+(?:[²³])?|°[CF]|℃|%|毫米|厘米|公斤|毫升|千克|千瓦|升|克|米|元|件|套))?/gu;
export function protectText(field: CatalogField) {
  const literals = field.protectedTerms.map((s) => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&'));
  const pattern = new RegExp([...literals, fixed.source].join('|'), 'gu');
  const tokens: string[] = [];
  const text = field.original.replace(pattern, (v) => '⟦' + (tokens.push(v) - 1) + '⟧');
  return { text, tokens };
}

// Provider output must return every marker exactly once. Never persist broken placeholders.
export function restoreText(field: CatalogField, translated: string) {
  const { tokens } = protectText(field);
  const seen = new Set<number>();
  const output = translated.replace(/⟦(0|[1-9]\d*)⟧/gu, (raw, index: string) => {
    const i = Number(index);
    if (seen.has(i) || tokens[i] === undefined) return raw;
    seen.add(i);
    return tokens[i];
  });
  if (
    !output.trim() ||
    seen.size !== tokens.length ||
    !isCatalogTextSafe(output) ||
    /\d/u.test(translated.replace(/⟦\d+⟧/gu, ''))
  )
    throw new Error('INVALID_CATALOG_TRANSLATION');
  return output;
}
