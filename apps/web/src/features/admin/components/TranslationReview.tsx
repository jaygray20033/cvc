import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';

import { useToast } from '@/components/ui';
import { ApiClientError, apiRequest } from '@/lib/api-client';

const statuses = ['PENDING', 'MACHINE', 'MANUAL', 'APPROVED', 'FAILED'] as const;
type Row = {
  id: string;
  path: string;
  version: number;
  original: string;
  translated: string | null;
  status: (typeof statuses)[number];
  updatedAt: string;
  product: { sku: string } | null;
  store: { slug: string } | null;
};
const endpoint = '/api/v1/admin/catalog-translations';
const field = 'w-full rounded-lg border border-line bg-surface p-2 text-ink';
const button = 'rounded-lg border border-line px-3 py-2 text-sm font-semibold disabled:opacity-50';
const schema = z.object({ text: z.string().trim().min(1).max(100000) });

function ReviewRow({ row, enabled }: { row: Row; enabled: boolean }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { pushToast } = useToast();
  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { text: row.translated ?? '' },
  });
  const save = useMutation({
    mutationFn: (
      action:
        | { kind: 'manual'; text: string }
        | { kind: 'approve'; expectedText: string }
        | { kind: 'retry' },
    ) =>
      apiRequest(endpoint + '/' + row.id + '/review', {
        method: 'POST',
        body: { ...action, updatedAt: row.updatedAt },
      }),
    onSuccess: async () => {
      pushToast(t('admin.catalog.doneText'));
      await client.invalidateQueries({ queryKey: ['admin', 'translations'] });
    },
  });
  const dirty = form.formState.isDirty;
  return (
    <article className="rounded-xl border border-line bg-surface p-4">
      <header className="mb-3 flex flex-wrap gap-2 break-all text-sm">
        <strong>{row.product?.sku ?? row.store?.slug}</strong>
        <span>
          {row.path} · v{row.version}
        </span>
        <span className="rounded-full bg-slate-100 px-2 text-slate-800">
          {t(`admin.catalog.${row.status}`)}
        </span>
      </header>
      <form onSubmit={form.handleSubmit(({ text }) => save.mutate({ kind: 'manual', text }))}>
        <div className="grid gap-3 md:grid-cols-2">
          <div>
            {t('admin.catalog.originalZh')}
            <p
              lang="zh"
              className="mt-1 whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-3 text-slate-900"
            >
              {row.original}
            </p>
          </div>
          <label>
            {t('admin.catalog.targetVi')}
            <textarea
              lang="vi"
              className={field}
              rows={4}
              disabled={save.isPending}
              {...form.register('text')}
            />
          </label>
        </div>
        <p className="my-2 text-sm">{t('admin.catalog.keepTerms')}</p>
        <div className="flex flex-wrap gap-2">
          <button className={button} disabled={!dirty || save.isPending}>
            {t('admin.catalog.saveText')}
          </button>
          {row.translated && ['MACHINE', 'MANUAL'].includes(row.status) && (
            <button
              type="button"
              className={button + ' bg-emerald-700 text-white'}
              disabled={dirty || save.isPending}
              onClick={() => save.mutate({ kind: 'approve', expectedText: row.translated! })}
            >
              {t('admin.catalog.approveText')}
            </button>
          )}
          {['PENDING', 'FAILED', 'MACHINE'].includes(row.status) && (
            <button
              type="button"
              className={button}
              disabled={!enabled || dirty || save.isPending}
              onClick={() => save.mutate({ kind: 'retry' })}
            >
              {t('admin.catalog.translateAgain')}
            </button>
          )}
        </div>
        {(save.isError || form.formState.errors.text) && (
          <p role="alert">{t('admin.catalog.textError')}</p>
        )}
      </form>
    </article>
  );
}

export function TranslationReview() {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const query = useQuery({
    queryKey: ['admin', 'translations', page, status, q],
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) =>
      apiRequest<{ items: Row[]; total: number; enabled: boolean }>(
        endpoint +
          '?' +
          new URLSearchParams({ page: String(page), q, ...(status ? { status } : {}) }),
        { signal },
      ),
  });
  if (query.error instanceof ApiClientError && query.error.status === 403)
    return <p role="alert">{t('admin.catalog.noAccessText')}</p>;
  return (
    <section className="space-y-4">
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setQ(String(new FormData(e.currentTarget).get('q')).trim());
        }}
      >
        <input
          name="q"
          maxLength={120}
          className={field + ' sm:max-w-sm'}
          aria-label={t('admin.catalog.filter')}
          placeholder={t('admin.catalog.filter')}
        />
        <select
          aria-label={t('admin.catalog.allStatuses')}
          className={field + ' sm:max-w-xs'}
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        >
          <option value="">{t('admin.catalog.allStatuses')}</option>
          {statuses.map((s) => (
            <option key={s} value={s}>
              {t(`admin.catalog.${s}`)}
            </option>
          ))}
        </select>
        <button className={button}>{t('admin.catalog.searchText')}</button>
        <button type="button" className={button} onClick={() => void query.refetch()}>
          {t('admin.catalog.refreshText')}
        </button>
      </form>
      {query.isPending ? (
        <p className="animate-pulse">{t('admin.catalog.loadText')}</p>
      ) : query.isError ? (
        <p role="alert">{t('admin.catalog.textError')}</p>
      ) : (
        <>
          {!query.data.enabled && <p>{t('admin.catalog.translationOff')}</p>}
          {!query.data.items.length && <p>{t('admin.catalog.noText')}</p>}
          {query.data.items.map((row) => (
            <ReviewRow key={row.id + row.updatedAt} row={row} enabled={query.data.enabled} />
          ))}
          <footer className="flex flex-wrap items-center gap-2">
            <button className={button} disabled={page === 1} onClick={() => setPage(page - 1)}>
              {t('admin.catalog.prevText')}
            </button>
            {page} / {Math.max(1, Math.ceil(query.data.total / 20))}
            <button
              className={button}
              disabled={page * 20 >= query.data.total}
              onClick={() => setPage(page + 1)}
            >
              {t('admin.catalog.nextText')}
            </button>
          </footer>
        </>
      )}
    </section>
  );
}
