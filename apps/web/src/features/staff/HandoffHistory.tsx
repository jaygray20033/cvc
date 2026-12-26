import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { FilePreview } from '@/features/shared/FilePreview';
import { ApiClientError, apiRequest } from '@/lib/api-client';

type Spec = {
  key: string;
  labelVi: string;
  labelZh?: string;
  valueVi: string;
  valueZh?: string;
  unit?: string;
};
type Revision = {
  id: string;
  version: number;
  approvedAt: string;
  code: string | null;
  product: string[];
  category: string[];
  quantity: (number | string)[];
  notes: string | null;
  specifications: Spec[];
  attachments: (string | null)[];
};

function lines(r: Revision) {
  const specKeys = new Map<string, number>();
  const rows = new Map<string, string>([
    ['product', r.product.filter(Boolean).join(' · ')],
    ['category', r.category.filter(Boolean).join(' · ')],
    ['quantity', r.quantity.filter((v) => v != null).join(' ')],
    ['notes', r.notes ?? ''],
  ]);
  for (const s of r.specifications) {
    const n = specKeys.get(s.key) ?? 0;
    specKeys.set(s.key, n + 1);
    const label = [s.labelVi, s.labelZh].filter(Boolean).join(' · ');
    const value = [s.valueVi, s.valueZh !== s.valueVi ? s.valueZh : null]
      .filter(Boolean)
      .join(' · ');
    rows.set('spec-' + s.key + '-' + n, label + ' · ' + [value, s.unit].filter(Boolean).join(' '));
  }
  return rows;
}

function Compare({
  revision,
  previous,
  download,
}: {
  revision: Revision;
  previous?: Revision;
  download: string;
}) {
  const { t } = useTranslation();
  const next = lines(revision),
    old = previous ? lines(previous) : new Map<string, string>();
  return (
    <div className="mt-2 space-y-2 text-sm [overflow-wrap:anywhere]">
      {previous && (
        <p className="font-semibold text-teal">
          {t('thread.delta')} · v{previous.version} → v{revision.version}
        </p>
      )}
      <dl className="divide-y divide-line">
        {[...new Set([...next.keys(), ...old.keys()])].map((key) => {
          const before = old.get(key),
            after = next.get(key);
          const changed = !!previous && before !== after;
          return (
            <div key={key} className={changed ? 'rounded bg-teal/10 p-2' : 'p-2'}>
              <dt className="text-xs text-muted">
                {t('thread.' + (key.startsWith('spec-') ? 'specs' : key))}
              </dt>
              <dd className="whitespace-pre-wrap">
                {changed ? (
                  <>
                    <del>{before || '—'}</del> → <strong>{after || '—'}</strong>
                  </>
                ) : (
                  after || '—'
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      <h5 className="font-medium">
        {t('thread.files')} · {revision.attachments.length}
      </h5>
      {previous && previous.attachments.some((id) => !id || !revision.attachments.includes(id)) && (
        <p>{t('thread.removed')}</p>
      )}
      {revision.attachments.map((id, i) =>
        id ? (
          <div key={id}>
            {previous && !previous.attachments.includes(id) && (
              <strong className="text-teal">{t('thread.newAttachment')}</strong>
            )}
            <FilePreview
              label={t('thread.file') + ' ' + (i + 1)}
              endpoint={download + encodeURIComponent(id) + '/download'}
            />
          </div>
        ) : (
          <p key={i}>{t('thread.revoked')}</p>
        ),
      )}
    </div>
  );
}

export function HandoffHistory({
  url,
  download,
  revision,
  files,
}: {
  url: string;
  download: string;
  revision: string;
  files: string[];
}) {
  const { t, i18n } = useTranslation();
  const [open, toggle] = useState(false);
  const query = useQuery({
    queryKey: ['handoff-history', url, revision, files],
    enabled: open,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    queryFn: ({ signal }) => apiRequest<{ revisions: Revision[] }>(url + '/history', { signal }),
  });
  return (
    <section
      className="min-w-0 rounded-lg border border-line bg-surface p-3"
      data-testid="handoff-history"
    >
      <button
        type="button"
        className="font-semibold text-teal"
        aria-expanded={open}
        onClick={() => toggle(!open)}
      >
        {t('thread.history')} {open ? '−' : '+'}
      </button>
      {open &&
        (query.error ? (
          query.error instanceof ApiClientError && query.error.status === 403 ? (
            <p>{t('thread.denied')}</p>
          ) : (
            <button type="button" onClick={() => void query.refetch()}>
              {t('thread.retry')}
            </button>
          )
        ) : query.isFetching ? (
          <div aria-busy="true" className="h-12 animate-pulse bg-surface-alt" />
        ) : !query.data?.revisions.length ? (
          <p>{t('thread.noVersions')}</p>
        ) : (
          query.data.revisions.map((r, i, all) => (
            <details className="mt-2 rounded-md border border-line p-2" key={r.id} open={i === 0}>
              <summary className="cursor-pointer font-medium">
                {i === 0 ? t('thread.current') : t('thread.previous')} · v{r.version} {r.code} ·{' '}
                {new Date(r.approvedAt).toLocaleString(i18n.language)}
              </summary>
              <Compare revision={r} previous={all[i + 1]} download={download} />
            </details>
          ))
        ))}
    </section>
  );
}
