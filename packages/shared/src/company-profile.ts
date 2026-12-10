/**
 * H2 — Dynamic supplier company profile ("Hồ sơ công ty").
 *
 * Seven standard sections mirror the client's 10/12/2026 design
 * (legacy/client-ui-2026-12-10/Ma-nguon/dist/company-profiles.js). Suppliers can
 * add their own fields inside any section ("+ Thêm thông tin") and add whole new
 * sections ("+ Thêm mục mới"). Empty fields / sections are never shown publicly.
 *
 * Standard sections and fields are identified by stable keys so the UI can
 * translate them (vi / en / zh); custom ones carry a free-text title/label.
 */

export const COMPANY_CAPABILITIES = [
  'SAMPLE_MAKING',
  'CUSTOM_DRAWING',
  'PRIVATE_LABEL',
  'OEM',
  'ODM',
  'RND',
] as const;
export type CompanyCapability = (typeof COMPANY_CAPABILITIES)[number];

export const COMPANY_PROFILE_SECTIONS = [
  { key: 'intro', fields: ['workingLanguages', 'mainMarkets'] },
  { key: 'factory', fields: ['factoryArea', 'productionLines', 'mainEquipment'] },
  { key: 'capacity', fields: ['monthlyOutput', 'productionTime'] },
  { key: 'quality', fields: ['inspectionProcess', 'materialTraceability'] },
  {
    key: 'certification',
    fields: ['certificateScope', 'certificateIssuer', 'certificateValidity'],
  },
  { key: 'export', fields: ['exportMarkets', 'exportYears'] },
  { key: 'customization', fields: ['sampling', 'byDrawing', 'privateLabel', 'research'] },
] as const;
export type CompanyProfileSectionKey = (typeof COMPANY_PROFILE_SECTIONS)[number]['key'];

export const COMPANY_PROFILE_LIMITS = {
  maxGroups: 20,
  maxFieldsPerGroup: 30,
  maxAttachmentsPerGroup: 5,
  titleMax: 100,
  labelMax: 100,
  valueMax: 1600,
} as const;

export interface CompanyProfileField {
  /** Standard field key (translated by the UI). Absent for custom fields. */
  key?: string;
  label: string;
  value: string;
}

export interface CompanyProfileGroup {
  /** Standard section key. Absent for supplier-defined sections. */
  key?: string;
  title: string;
  fields: CompanyProfileField[];
  attachmentFileIds: string[];
}

const STANDARD_SECTION_KEYS = new Set<string>(COMPANY_PROFILE_SECTIONS.map((s) => s.key));
const STANDARD_FIELD_KEYS = new Map<string, Set<string>>(
  COMPANY_PROFILE_SECTIONS.map((s) => [s.key, new Set<string>(s.fields)]),
);

export function isCompanyCapability(value: unknown): value is CompanyCapability {
  return typeof value === 'string' && (COMPANY_CAPABILITIES as readonly string[]).includes(value);
}

/** Keeps known capability codes only, de-duplicated, in canonical order. */
export function normalizeCompanyCapabilities(value: unknown): CompanyCapability[] {
  if (!Array.isArray(value)) return [];
  const set = new Set(value.filter(isCompanyCapability));
  return COMPANY_CAPABILITIES.filter((cap) => set.has(cap));
}

function str(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/**
 * Defensive reader for stored/submitted profile JSON. Drops malformed entries,
 * unknown standard keys, and enforces limits. Does NOT drop empty values (the
 * editor needs them); use {@link pruneCompanyProfileGroups} for public output.
 */
export function normalizeCompanyProfileGroups(value: unknown): CompanyProfileGroup[] {
  if (!Array.isArray(value)) return [];
  const groups: CompanyProfileGroup[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const g = raw as Record<string, unknown>;
    const key = typeof g.key === 'string' && STANDARD_SECTION_KEYS.has(g.key) ? g.key : undefined;
    const title = str(g.title, COMPANY_PROFILE_LIMITS.titleMax);
    if (!key && !title) continue;
    const allowedFieldKeys = key ? STANDARD_FIELD_KEYS.get(key) : undefined;
    const fields: CompanyProfileField[] = [];
    if (Array.isArray(g.fields)) {
      for (const rawField of g.fields) {
        if (!rawField || typeof rawField !== 'object') continue;
        const f = rawField as Record<string, unknown>;
        const fieldKey =
          typeof f.key === 'string' && allowedFieldKeys?.has(f.key) ? f.key : undefined;
        const label = str(f.label, COMPANY_PROFILE_LIMITS.labelMax);
        const fieldValue = str(f.value, COMPANY_PROFILE_LIMITS.valueMax);
        if (!fieldKey && !label && !fieldValue) continue;
        fields.push({ ...(fieldKey ? { key: fieldKey } : {}), label, value: fieldValue });
        if (fields.length >= COMPANY_PROFILE_LIMITS.maxFieldsPerGroup) break;
      }
    }
    const attachmentFileIds = Array.isArray(g.attachmentFileIds)
      ? [...new Set(g.attachmentFileIds.filter((id): id is string => typeof id === 'string'))]
          .map((id) => id.trim())
          .filter(Boolean)
          .slice(0, COMPANY_PROFILE_LIMITS.maxAttachmentsPerGroup)
      : [];
    groups.push({ ...(key ? { key } : {}), title, fields, attachmentFileIds });
    if (groups.length >= COMPANY_PROFILE_LIMITS.maxGroups) break;
  }
  return groups;
}

/** Public view: hides empty fields and sections with no fields and no attachments. */
export function pruneCompanyProfileGroups(groups: CompanyProfileGroup[]): CompanyProfileGroup[] {
  return groups
    .map((group) => ({
      ...group,
      fields: group.fields.filter((field) => field.value.trim().length > 0),
    }))
    .filter((group) => group.fields.length > 0 || group.attachmentFileIds.length > 0);
}

/**
 * Validation problems a supplier must fix before saving (mirrors the demo's
 * "Đặt tên cho thông tin đã nhập" / "Đặt tên cho mục hồ sơ mới" rules).
 */
export function findCompanyProfileProblems(groups: CompanyProfileGroup[]): Array<{
  groupIndex: number;
  fieldIndex?: number;
  code: 'FIELD_LABEL_REQUIRED' | 'GROUP_TITLE_REQUIRED';
}> {
  const problems: Array<{
    groupIndex: number;
    fieldIndex?: number;
    code: 'FIELD_LABEL_REQUIRED' | 'GROUP_TITLE_REQUIRED';
  }> = [];
  groups.forEach((group, groupIndex) => {
    const hasContent =
      group.fields.some((f) => f.value.trim()) || group.attachmentFileIds.length > 0;
    if (!group.key && !group.title.trim() && hasContent) {
      problems.push({ groupIndex, code: 'GROUP_TITLE_REQUIRED' });
    }
    group.fields.forEach((field, fieldIndex) => {
      if (!field.key && field.value.trim() && !field.label.trim()) {
        problems.push({ groupIndex, fieldIndex, code: 'FIELD_LABEL_REQUIRED' });
      }
    });
  });
  return problems;
}
