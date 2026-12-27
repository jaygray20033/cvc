import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AsyncStateView, Button } from '@/components/ui';
import type { PublishedSourcingOption } from '@/features/buyer/api';
import { OptionsComparison } from '@/features/buyer/components/PublishedOptionsTable';
import { apiRequest } from '@/lib/api-client';

import type { Candidate } from './PublishOptionsForm';

type Props = {
  options: PublishedSourcingOption[];
  quantity: number | null;
  quotes: Candidate[];
  sent?: boolean;
};
export function SalesPreview({ options, quantity, quotes, sent = false }: Props) {
  const { t } = useTranslation();
  return (
    <div className="min-w-0 space-y-4">
      <aside className="rounded-lg border border-line bg-surface-alt p-3 text-sm print:hidden">
        <h3 className="font-semibold">
          {t('salesPreview.tracking')} · {options.length}/{quotes.length}
        </h3>
        <ol className="mt-2 grid gap-2 sm:grid-cols-2">
          {quotes.map((q, i) => {
            const code = String((q.position ?? i) + 1).padStart(2, '0');
            const match = options.find((o) => o.optionCode === code);
            const included = !!match;
            const published = sent || match?.status === 'PUBLISHED' || match?.status === 'SELECTED';
            const issue = q.handoffRevision?.pending;
            const blocked = q.approval?.blocked;
            const reason = issue
              ? t('cnRevision.' + issue.field) + ' — ' + issue.reason
              : blocked
                ? t('approval.' + blocked)
                : q.approval?.approved
                  ? t('salesPreview.excluded')
                  : t('vnCompare.checking');
            return (
              <li key={q.id} className="min-w-0 rounded-md bg-surface p-2 [overflow-wrap:anywhere]">
                <strong>
                  {t('cnSourcing.optionCardHeading', { index: code })} {q.model}
                </strong>
                <p className={included ? 'font-medium text-teal' : 'text-amber-800'}>
                  {included ? t(published ? 'vnCompare.sent' : 'salesPreview.ready') : reason}
                </p>
                {included && issue && <p>{reason}</p>}
                {!published &&
                  q.reviewFiles?.map((f, index) => {
                    const customerIndex = match?.mediaFileIds?.indexOf(f.id) ?? -1;
                    return (
                      <span key={f.id} className="mr-3 inline-block text-xs">
                        {t('material.file', { index: index + 1 })} ·{' '}
                        {t(
                          f.decision === 'SHARED'
                            ? 'material.allowed'
                            : f.decision === 'PENDING'
                              ? 'reviewFiles.pending'
                              : 'reviewFiles.internal',
                        )}
                        {customerIndex >= 0 &&
                          ' → ' + t('buyer.rfq.proposalMedia') + ' ' + (customerIndex + 1)}
                      </span>
                    );
                  })}
              </li>
            );
          })}
        </ol>
      </aside>
      <section className="min-w-0 space-y-2" data-testid="customer-copy">
        <h3 className="font-semibold">{t(sent ? 'salesPreview.sent' : 'salesPreview.customer')}</h3>
        {options.length ? (
          <OptionsComparison
            options={options}
            quantity={quantity}
            fileNames={Object.fromEntries(
              options.map((o) => [
                o.id,
                o.mediaFileIds?.map(
                  (_, i) => o.optionLabel + ' · ' + t('buyer.rfq.proposalMedia') + ' ' + (i + 1),
                ) ?? [],
              ]),
            )}
          />
        ) : (
          <p>{t('buyer.rfq.compareEmpty')}</p>
        )}
      </section>
    </div>
  );
}
export function SentOptions({
  base,
  userId,
  quotes,
  quantity,
}: {
  base: string;
  userId: string;
  quotes: Candidate[];
  quantity: number | null;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [single, setSingle] = useState<string>();
  const query = useQuery({
    queryKey: ['staff', 'sent-options', base, userId],
    queryFn: ({ signal }) => apiRequest<PublishedSourcingOption[]>(base + '/proposals', { signal }),
    enabled: open,
    gcTime: 0,
    retry: false,
  });
  return (
    <div className="min-w-0 space-y-3">
      <Button
        type="button"
        variant="secondary"
        onClick={() => {
          setSingle(undefined);
          setOpen(!open);
        }}
        aria-expanded={open}
      >
        {t(open ? 'salesPreview.close' : 'salesPreview.reopen')}
      </Button>
      {open && (
        <AsyncStateView
          isLoading={query.isFetching}
          error={query.error}
          onRetry={() => void query.refetch()}
        >
          {query.data && !query.isFetching && !query.error && (
            <>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  aria-pressed={!single}
                  onClick={() => setSingle(undefined)}
                >
                  {t('salesPreview.all')}
                </Button>
                {query.data.map((o) => (
                  <Button
                    type="button"
                    key={o.id}
                    variant="secondary"
                    aria-pressed={single === o.id}
                    onClick={() => setSingle(o.id)}
                  >
                    {o.optionLabel}
                  </Button>
                ))}
              </div>
              <SalesPreview
                sent
                options={single ? query.data.filter((o) => o.id === single) : query.data}
                quotes={
                  single
                    ? quotes.filter(
                        (q, i) =>
                          (q.position ?? i) + 1 ===
                          Number(query.data?.find((o) => o.id === single)?.optionCode),
                      )
                    : quotes
                }
                quantity={quantity}
              />
            </>
          )}
        </AsyncStateView>
      )}
    </div>
  );
}
