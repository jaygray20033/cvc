import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AsyncStateView, Button } from '@/components/ui';
import { apiRequest } from '@/lib/api-client';
import { formatDateTime, formatMoney } from '@/lib/format';

interface Difference {
  before: string | null;
  after: string | null;
}
interface History {
  boards: { version: number; by: string; at: string; members: { id: string; code: string }[] }[];
  versions: {
    id: string;
    version: number;
    reason: string | null;
    values: Record<string, string>;
    labels: Record<string, string>;
    files: string[];
    changes: (Difference & { key: string })[];
    fileChanges: Difference[];
  }[];
}
const titles: Record<string, string> = {
  price: 'buyer.rfq.buyerPrice',
  rate: 'salesPreview.rate',
  unitPrice: 'buyer.rfq.estimatedVnd',
  total: 'buyer.rfq.goodsTotal',
  moq: 'buyer.rfq.colMoq',
  leadTimeDays: 'cnSourcing.leadTimeDaysLabel',
  deliveryConditions: 'vnPrice.deliveryConditions',
  paymentTerms: 'vnPrice.paymentTerms',
  warrantyTerms: 'buyer.rfq.warranty',
  notes: 'buyer.rfq.advice',
};

export function PublicationHistory({ base, userId }: { base: string; userId: string }) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const [selected, select] = useState<number>();
  const query = useQuery({
    queryKey: ['staff', 'sent-options', base, userId, 'history'],
    queryFn: ({ signal }) => apiRequest<History>(base + '/proposal-history', { signal }),
    enabled: open,
    retry: false,
    gcTime: 0,
  });
  const boards = query.data?.boards ?? [];
  const board = boards.find((b) => b.version === selected) ?? boards[0];
  const previous = boards[boards.indexOf(board) + 1];
  const versions = new Map(query.data?.versions.map((v) => [v.id, v]));
  function display(key: string, value: string | null) {
    if (!value) return '—';
    if (key === 'price') return formatMoney(value, 'CNY', i18n.language, 4);
    if (key === 'unitPrice' || key === 'total')
      return formatMoney(value, 'VND', i18n.language, 2, 2);
    if (key === 'specMatchStatus')
      return t('cnSourcing.specMatch' + value, { defaultValue: value });
    if (key === 'legalVerified' || key === 'taxIncluded') return t('publicationHistory.' + value);
    return value;
  }
  return (
    <div className="min-w-0 space-y-3 [overflow-wrap:anywhere]">
      <Button type="button" variant="secondary" aria-expanded={open} onClick={() => setOpen(!open)}>
        {t('publicationHistory.title')}
      </Button>
      {open && (
        <AsyncStateView
          isLoading={query.isFetching}
          error={query.error}
          onRetry={() => void query.refetch()}
          isEmpty={!board}
          emptyTitle={t('publicationHistory.empty')}
        >
          {board && (
            <section key={board.version} className="space-y-3 text-sm">
              <label className="block">
                {t('publicationHistory.board')}
                <select
                  className="block w-full rounded border p-2"
                  value={board.version}
                  onChange={(e) => select(Number(e.target.value))}
                >
                  {boards.map((b) => (
                    <option key={b.version} value={b.version}>
                      #{b.version} · {formatDateTime(b.at, i18n.language)} · {b.by}
                    </option>
                  ))}
                </select>
              </label>
              <p>
                {formatDateTime(board.at, i18n.language)} · {board.by}
              </p>
              <div className="grid gap-3 lg:grid-cols-2">
                {board.members.map((m) => {
                  const v = versions.get(m.id);
                  if (!v) return null;
                  const prior = previous?.members.find((p) => p.code === m.code);
                  const old = prior && versions.get(prior.id);
                  const label = (key: string) =>
                    v.labels[key] ??
                    old?.labels[key] ??
                    (key === 'incoterms'
                      ? 'Incoterms'
                      : t(titles[key] ?? 'publicationHistory.' + key));
                  return (
                    <article key={m.id} className="min-w-0 space-y-2 rounded-lg border p-3">
                      <h4 className="font-semibold">
                        {t('publicationHistory.version', { code: m.code, version: v.version })}
                      </h4>
                      <p>
                        {display('unitPrice', v.values.unitPrice)} · {label('moq')} {v.values.moq}
                      </p>
                      {prior?.id === m.id ? (
                        <p>{t('publicationHistory.unchanged')}</p>
                      ) : (
                        <>
                          <p>
                            {v.reason
                              ? t('publicationHistory.reason') + ' · ' + v.reason
                              : t('publicationHistory.first')}
                          </p>
                          {prior &&
                            v.changes.map((c) => (
                              <p key={c.key}>
                                <strong>{label(c.key)}</strong> · {display(c.key, c.before)} →{' '}
                                {display(c.key, c.after)}
                              </p>
                            ))}
                          {v.fileChanges.map((f, i) => (
                            <p key={i}>
                              {t(
                                'publicationHistory.' +
                                  (!f.before ? 'added' : !f.after ? 'removed' : 'replaced'),
                              )}{' '}
                              · {[f.before, f.after].filter(Boolean).join(' → ')}
                            </p>
                          ))}
                        </>
                      )}
                      <details>
                        <summary className="cursor-pointer font-medium">
                          {t('publicationHistory.details')}
                        </summary>
                        <dl>
                          {Object.entries(v.values).map(([k, value]) => (
                            <div className="grid grid-cols-2 gap-2 border-b py-1" key={k}>
                              <dt>{label(k)}</dt>
                              <dd>{display(k, value)}</dd>
                            </div>
                          ))}
                        </dl>
                        <p>
                          {t('publicationHistory.files')} · {v.files.join(', ') || '—'}
                        </p>
                      </details>
                    </article>
                  );
                })}
              </div>
            </section>
          )}
        </AsyncStateView>
      )}
    </div>
  );
}
