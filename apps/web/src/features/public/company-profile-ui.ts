import {
  COMPANY_CAPABILITIES,
  COMPANY_PROFILE_SECTIONS,
  type CompanyProfileField,
  type CompanyProfileGroup,
} from '@cvc/shared';
import type { TFunction } from 'i18next';

/**
 * H2 — Shared labelling helpers for the dynamic company profile. Standard
 * sections/fields are stored by key and translated here; custom ones keep the
 * supplier's own text.
 */

const SECTION_KEYS = new Set<string>(COMPANY_PROFILE_SECTIONS.map((s) => s.key));
const FIELD_KEYS = new Set<string>(COMPANY_PROFILE_SECTIONS.flatMap((s) => [...s.fields]));

export function capabilityLabel(t: TFunction, code: string): string {
  return (COMPANY_CAPABILITIES as readonly string[]).includes(code)
    ? t(`companyProfile.capabilities.${code}`)
    : code;
}

export function sectionTitle(t: TFunction, group: { key?: string | null; title: string }): string {
  return group.key && SECTION_KEYS.has(group.key)
    ? t(`companyProfile.sections.${group.key}`)
    : group.title;
}

export function fieldLabel(t: TFunction, field: { key?: string | null; label: string }): string {
  return field.key && FIELD_KEYS.has(field.key)
    ? t(`companyProfile.fields.${field.key}`)
    : field.label;
}

/**
 * Editor model: the 7 standard sections always come first (with every standard
 * field present, even empty), followed by the supplier's custom fields and
 * custom sections exactly as saved.
 */
export function buildEditorGroups(
  saved: CompanyProfileGroup[],
  t: TFunction,
): CompanyProfileGroup[] {
  const standard = COMPANY_PROFILE_SECTIONS.map((section) => {
    const existing = saved.find((g) => g.key === section.key);
    const standardFields: CompanyProfileField[] = section.fields.map((key) => {
      const found = existing?.fields.find((f) => f.key === key);
      return { key, label: t(`companyProfile.fields.${key}`), value: found?.value ?? '' };
    });
    const customFields = (existing?.fields ?? []).filter((f) => !f.key);
    return {
      key: section.key,
      title: t(`companyProfile.sections.${section.key}`),
      fields: [...standardFields, ...customFields],
      attachmentFileIds: existing?.attachmentFileIds ?? [],
    } satisfies CompanyProfileGroup;
  });
  const custom = saved.filter((g) => !g.key);
  return [...standard, ...custom];
}
