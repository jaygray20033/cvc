import {
  COMPANY_PROFILE_LIMITS,
  type CompanyProfileGroup,
  normalizeCompanyCapabilities,
  normalizeCompanyProfileGroups,
} from '@cvc/shared';
import { useTranslation } from 'react-i18next';

import { capabilityLabel, fieldLabel, sectionTitle } from '@/features/public/company-profile-ui';
import { cn } from '@/lib/cn';

type DiffEntry = { field: string; liveValue: unknown; draftValue: unknown };

const groupId = (group: CompanyProfileGroup) => group.key ?? `custom:${group.title.trim()}`;
const fieldId = (field: { key?: string; label: string }) =>
  field.key ?? `custom:${field.label.trim()}`;

/**
 * H2 / G11 — Readable Live ↔ Draft comparison for store moderation. Scalar
 * fields show both values; the dynamic profile is compared per section and per
 * field so reviewers immediately see added / changed / removed information.
 */
export function StoreProfileDiff({ diff }: { diff: DiffEntry[] }) {
  const { t } = useTranslation();

  const label = (field: string) => {
    switch (field) {
      case 'profileGroups':
        return t('companyProfile.editor.diffProfileGroups');
      case 'capabilities':
        return t('companyProfile.editor.diffCapabilities');
      case 'videoUrl':
        return t('companyProfile.editor.diffVideoUrl');
      case 'tour360Url':
        return t('companyProfile.editor.diffTour360Url');
      default:
        return field;
    }
  };

  return (
    <ul className="space-y-1.5 text-[11px]" data-testid="store-profile-diff">
      {diff.map((entry) => (
        <li key={entry.field} className="rounded border border-line bg-surface p-2">
          <div className="font-mono font-bold text-teal">{label(entry.field)}</div>
          {entry.field === 'profileGroups' ? (
            <ProfileGroupsDiff live={entry.liveValue} draft={entry.draftValue} />
          ) : entry.field === 'capabilities' ? (
            <>
              <div className="text-muted">
                Live:{' '}
                {normalizeCompanyCapabilities(entry.liveValue)
                  .map((c) => capabilityLabel(t, c))
                  .join(', ') || '—'}
              </div>
              <div className="font-semibold text-ink">
                Draft:{' '}
                {normalizeCompanyCapabilities(entry.draftValue)
                  .map((c) => capabilityLabel(t, c))
                  .join(', ') || '—'}
              </div>
            </>
          ) : (
            <>
              <div className="text-muted">Live: {String(entry.liveValue ?? '—')}</div>
              <div className="font-semibold text-ink">Draft: {String(entry.draftValue ?? '—')}</div>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

function ProfileGroupsDiff({ live, draft }: { live: unknown; draft: unknown }) {
  const { t } = useTranslation();
  const liveGroups = normalizeCompanyProfileGroups(live);
  const draftGroups = normalizeCompanyProfileGroups(draft);
  const liveMap = new Map(liveGroups.map((g) => [groupId(g), g]));
  const draftIds = new Set(draftGroups.map(groupId));

  const rows: Array<{
    title: string;
    status: 'added' | 'changed' | 'removed';
    fields: Array<{ label: string; before?: string; after?: string }>;
    attachmentsChanged: boolean;
    attachmentCount: number;
  }> = [];

  for (const group of draftGroups) {
    const before = liveMap.get(groupId(group));
    const beforeFields = new Map((before?.fields ?? []).map((f) => [fieldId(f), f.value]));
    const fieldChanges: Array<{ label: string; before?: string; after?: string }> = [];
    for (const field of group.fields) {
      const prev = beforeFields.get(fieldId(field)) ?? '';
      if (prev !== field.value) {
        fieldChanges.push({
          label: fieldLabel(t, field),
          before: prev || undefined,
          after: field.value || undefined,
        });
      }
      beforeFields.delete(fieldId(field));
    }
    for (const [id, value] of beforeFields) {
      if (value) {
        const original = before?.fields.find((f) => fieldId(f) === id);
        fieldChanges.push({ label: original ? fieldLabel(t, original) : id, before: value });
      }
    }
    const attachmentsChanged =
      JSON.stringify(before?.attachmentFileIds ?? []) !== JSON.stringify(group.attachmentFileIds);
    if (!before && (group.fields.some((f) => f.value) || group.attachmentFileIds.length)) {
      rows.push({
        title: sectionTitle(t, group),
        status: 'added',
        fields: fieldChanges,
        attachmentsChanged,
        attachmentCount: group.attachmentFileIds.length,
      });
    } else if (before && (fieldChanges.length || attachmentsChanged)) {
      rows.push({
        title: sectionTitle(t, group),
        status: 'changed',
        fields: fieldChanges,
        attachmentsChanged,
        attachmentCount: group.attachmentFileIds.length,
      });
    }
  }
  for (const group of liveGroups) {
    if (!draftIds.has(groupId(group))) {
      rows.push({
        title: sectionTitle(t, group),
        status: 'removed',
        fields: [],
        attachmentsChanged: false,
        attachmentCount: 0,
      });
    }
  }

  if (!rows.length) return <div className="text-muted">—</div>;

  return (
    <div className="mt-1 space-y-2">
      <div className="text-muted">
        {t('companyProfile.editor.sectionsChanged', { count: rows.length })}
      </div>
      {rows.map((row, i) => (
        <div key={`${row.title}-${i}`} className="rounded border border-line/70 p-2">
          <div
            className={cn(
              'font-bold',
              row.status === 'added' && 'text-teal',
              row.status === 'removed' && 'text-danger line-through',
              row.status === 'changed' && 'text-ink',
            )}
          >
            {row.status === 'added' ? '+ ' : row.status === 'removed' ? '− ' : '~ '}
            {row.title}
          </div>
          {row.fields.map((field, fi) => (
            <div key={fi} className="mt-1 grid grid-cols-[110px_minmax(0,1fr)] gap-2">
              <span className="text-muted">{field.label}</span>
              <span>
                {field.before ? (
                  <span className="text-danger line-through">{field.before}</span>
                ) : null}
                {field.before && field.after ? ' → ' : null}
                {field.after ? <span className="font-semibold text-ink">{field.after}</span> : null}
              </span>
            </div>
          ))}
          {row.attachmentsChanged ? (
            <div className="mt-1 text-muted">
              {t('companyProfile.editor.attachments', {
                count: row.attachmentCount,
                max: COMPANY_PROFILE_LIMITS.maxAttachmentsPerGroup,
              })}
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}
