import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AsyncStateView, Badge, Button, Card, Input } from '@/components/ui';
import { useAuth } from '@/features/auth/AuthContext';
import { formatDate, formatDateTime, formatMoney, formatNumber } from '@/lib/format';

import { type BuyerDemand, type SourcingBuyer, staffApi } from '../api';

function Pager({
  page,
  total,
  limit,
  change,
}: {
  page: number;
  total: number;
  limit: number;
  change: (page: number) => void;
}) {
  const { t } = useTranslation();
  const totalPages = Math.ceil(total / limit);
  if (totalPages <= 1 && page === 1) return null;
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 text-xs">
      <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => change(page - 1)}>
        {t('common.previousPage')}
      </Button>
      {t('common.pageOf', { page, totalPages })}
      <Button
        variant="secondary"
        size="sm"
        disabled={page >= totalPages}
        onClick={() => change(page + 1)}
      >
        {t('common.nextPage')}
      </Button>
    </div>
  );
}

function Demand({ item: r }: { item: BuyerDemand }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  return (
    <Card className="min-w-0 space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span>
          {r.requestNo} · {formatDate(r.updatedAt, lang)}
        </span>
        <Badge tone="gray">{t('staff.crm.states.' + r.status)}</Badge>
      </div>
      <h3 className="font-bold text-ink">{r.product}</h3>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs text-muted">{t('staff.crm.industry')}</dt>
          <dd>{r.category || '—'}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">{t('staff.crm.market')}</dt>
          <dd>{r.market || '—'}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">{t('staff.crm.quantity')}</dt>
          <dd>
            {r.quantity === null
              ? t('staff.crm.unknown')
              : [formatNumber(r.quantity, lang), r.unit].join(' ')}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">
            {t(r.target?.unitPrice ? 'staff.crm.unitTarget' : 'staff.crm.target')}
          </dt>
          <dd>{r.target ? formatMoney(r.target.amount, r.target.currency, lang) : '—'}</dd>
        </div>
      </dl>
      <h4 className="border-t border-line pt-3 text-sm font-bold">
        {t('staff.crm.offers')} ({r.offers.length})
      </h4>
      {r.offers.map((o, i) => (
        <div key={i} className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>
            {o.label || t('staff.crm.direct', { number: i + 1 })} · {formatDate(o.sentAt, lang)}
          </span>
          <strong>{formatMoney(o.amount, o.currency, lang, 4)}</strong>
          <Badge tone={o.selected ? 'teal' : 'gray'}>
            {t('staff.crm.states.' + (o.selected ? 'SELECTED' : o.status))}
          </Badge>
        </div>
      ))}
      <div className="border-t border-line pt-3 text-sm">
        <h4 className="mb-1 font-bold">{t('staff.crm.outcome')}</h4>
        {r.orders.length === 0 ? (
          <p className="text-muted">{t('staff.crm.noOrder')}</p>
        ) : (
          r.orders.map((o) => (
            <p key={o.orderNo}>
              {o.orderNo} · {t('supplierDirectory.' + o.status)}
            </p>
          ))
        )}
      </div>
      {r.support.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer font-bold">
            {t('staff.crm.support')} ({r.support.length})
          </summary>
          {r.support.map((call, i) => (
            <div key={i} className="border-t border-line py-2 text-xs">
              <p>
                {t('staff.crm.requested')} · {formatDateTime(call.createdAt, lang)}
              </p>
              {call.joinedAt && (
                <p>
                  {t('staff.crm.joined')} · {formatDateTime(call.joinedAt, lang)}
                </p>
              )}
              {call.endedAt && (
                <p>
                  {t('staff.crm.ended')} · {formatDateTime(call.endedAt, lang)}
                </p>
              )}
            </div>
          ))}
        </details>
      )}
    </Card>
  );
}

function History({ id }: { id: string }) {
  const { me, activeRole } = useAuth();
  const { t, i18n } = useTranslation();
  const [page, setPage] = useState(1);
  const [activityPage, setActivityPage] = useState(1);
  const query = useQuery({
    queryKey: ['staff', 'sourcing-history', me?.id, activeRole, id, page, activityPage],
    queryFn: ({ signal }) => staffApi.sourcingHistory(id, page, activityPage, signal),
    gcTime: 0,
    retry: false,
  });
  const data = query.data;
  return (
    <AsyncStateView
      isLoading={query.isLoading}
      error={query.error}
      onRetry={() => void query.refetch()}
    >
      {data && (
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <section className="min-w-0 space-y-3">
            <h2 className="font-bold">
              {t('staff.crm.demands')} ({data.total})
            </h2>
            {data.items.map((r) => (
              <Demand key={r.requestNo} item={r} />
            ))}
            <Pager page={page} change={setPage} total={data.total} limit={data.limit} />
          </section>
          <section className="min-w-0 space-y-3">
            <h2 className="font-bold">
              {t('staff.crm.care')} ({data.activityTotal})
            </h2>
            <Card className="divide-y divide-line px-4 text-sm">
              {data.activities.length === 0 ? (
                <p className="py-4 text-muted">{t('staff.crm.noCare')}</p>
              ) : (
                data.activities.map((a, i) => (
                  <div key={i} className="space-y-1 py-4">
                    <p className="text-xs text-muted">
                      {t('staff.crm.states.' + a.type)} ·{' '}
                      {formatDateTime(a.occurredAt, i18n.language)}
                    </p>
                    {a.requestNo && <p className="text-xs text-teal">{a.requestNo}</p>}
                    <h3 className="font-bold">{a.subject}</h3>
                    {a.content && <p className="whitespace-pre-wrap">{a.content}</p>}
                  </div>
                ))
              )}
            </Card>
            <Pager
              page={activityPage}
              change={setActivityPage}
              total={data.activityTotal}
              limit={data.limit}
            />
          </section>
        </div>
      )}
    </AsyncStateView>
  );
}

export function SourcingBuyerDirectory() {
  const { me, activeRole } = useAuth();
  const { t, i18n } = useTranslation();
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [buyer, setBuyer] = useState<SourcingBuyer | null>(null);
  const query = useQuery({
    queryKey: ['staff', 'sourcing-buyers', me?.id, activeRole, q, page],
    queryFn: ({ signal }) => staffApi.sourcingBuyers(q, page, signal),
    gcTime: 0,
    retry: false,
    enabled: !buyer,
  });
  const data = query.data;
  return (
    <div className="min-w-0 space-y-4 [overflow-wrap:anywhere]">
      <div>
        <h1 className="text-xl font-bold text-ink">{t('staff.crm.buyers')}</h1>
        <p className="mt-1 text-sm text-muted">{t('staff.crm.policy')}</p>
      </div>
      {buyer ? (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" size="sm" onClick={() => setBuyer(null)}>
              {t('common.back')}
            </Button>
            <strong>{buyer.name}</strong>
          </div>
          <History id={buyer.buyerId} />
        </>
      ) : (
        <>
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              setQ(search.trim());
              setPage(1);
            }}
          >
            <Input
              type="search"
              className="min-w-0 flex-1"
              maxLength={100}
              placeholder={t('staff.crm.lookup')}
              aria-label={t('staff.crm.lookup')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Button type="submit" disabled={query.isFetching}>
              {t('staff.crm.find')}
            </Button>
          </form>
          <AsyncStateView
            isLoading={query.isLoading}
            error={query.error}
            isEmpty={data?.total === 0}
            emptyTitle={t('common.noResults')}
            onRetry={() => void query.refetch()}
          >
            {data && (
              <>
                <Card className="divide-y divide-line px-4">
                  {data.items.map((row) => (
                    <button
                      key={row.buyerId}
                      type="button"
                      onClick={() => setBuyer(row)}
                      className="grid w-full min-w-0 gap-2 py-4 text-left text-sm hover:bg-surface-alt md:grid-cols-[1fr_2fr_auto] md:items-center"
                    >
                      <span className="font-bold text-ink">{row.name}</span>
                      <span>
                        {row.latestProduct}
                        <span className="block text-xs text-muted">
                          {row.latestRequestNo} · {formatDate(row.updatedAt, i18n.language)}
                        </span>
                      </span>
                      <span className="font-bold text-teal">
                        {t('staff.crm.view', { count: row.requestCount })} →
                      </span>
                    </button>
                  ))}
                </Card>
                <Pager page={page} change={setPage} total={data.total} limit={data.limit} />
              </>
            )}
          </AsyncStateView>
        </>
      )}
    </div>
  );
}
