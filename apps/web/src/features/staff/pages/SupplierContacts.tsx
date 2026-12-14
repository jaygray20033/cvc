import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';

import { AsyncStateView, Button, Select, Textarea } from '@/components/ui';
import { apiRequest } from '@/lib/api-client';

const channels = ['WECHAT', 'PHONE', 'EMAIL', 'VISIT', 'OTHER'] as const;
const schema = z.object({ channel: z.enum(channels), summary: z.string().trim().min(1).max(1000) });
type Note = z.infer<typeof schema>;
type Entry = Note & { id: string; createdAt: string; staff: string };

export function SupplierContacts({ id }: { id: string }) {
  const { t, i18n } = useTranslation();
  const cache = useQueryClient();
  const [page, setPage] = useState(1);
  const url = '/api/v1/staff/sourcing-warehouse/suppliers/' + encodeURIComponent(id) + '/contacts';
  const {
    register,
    handleSubmit,
    resetField,
    formState: { errors },
  } = useForm<Note>({
    resolver: zodResolver(schema),
    defaultValues: { channel: 'WECHAT', summary: '' },
  });
  const query = useQuery({
    queryKey: [url, page],
    gcTime: 0,
    queryFn: ({ signal }) =>
      apiRequest<{ items: Entry[]; hasNext: boolean }>(url + '?limit=5&page=' + page, { signal }),
  });
  const save = useMutation({
    mutationFn: (body: Note) => apiRequest(url, { method: 'POST', body }),
    onSuccess: async () => {
      resetField('summary');
      setPage(1);
      await cache.invalidateQueries({ queryKey: [url] });
    },
  });
  return (
    <section className="space-y-3 border-t border-line pt-3">
      <h3 className="font-semibold">{t('supplierDirectory.contacts')}</h3>
      <form
        className="space-y-2"
        onSubmit={handleSubmit((note) => {
          if (!save.isPending) save.mutate(note);
        })}
      >
        <label className="block">
          {t('supplierDirectory.channel')}
          <Select
            {...register('channel')}
            disabled={save.isPending}
            options={channels.map((value) => ({ value, label: t(`supplierDirectory.${value}`) }))}
          />
        </label>
        <label className="block">
          {t('supplierDirectory.summary')}
          <Textarea {...register('summary')} maxLength={1000} rows={2} disabled={save.isPending} />
        </label>
        {errors.summary && <p role="alert">{t('supplierDirectory.invalidContact')}</p>}
        {save.isError && <p role="alert">{t('supplierDirectory.saveFailed')}</p>}
        <Button type="submit" loading={save.isPending}>
          {t('supplierDirectory.saveContact')}
        </Button>
      </form>
      <AsyncStateView
        isLoading={query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
        isEmpty={query.data?.items.length === 0}
        emptyTitle={t('supplierDirectory.noContacts')}
      >
        <ol className="space-y-2">
          {query.data?.items.map((entry) => (
            <li key={entry.id}>
              <div className="text-xs text-muted">
                {new Date(entry.createdAt).toLocaleString(i18n.language)} · {entry.staff} ·{' '}
                {t(`supplierDirectory.${entry.channel}`)}
              </div>
              <p className="whitespace-pre-wrap">{entry.summary}</p>
            </li>
          ))}
        </ol>
        {(page > 1 || query.data?.hasNext) && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={page === 1} onClick={() => setPage(page - 1)}>
              {t('common.previousPage')}
            </Button>
            <Button size="sm" disabled={!query.data?.hasNext} onClick={() => setPage(page + 1)}>
              {t('common.nextPage')}
            </Button>
          </div>
        )}
      </AsyncStateView>
    </section>
  );
}
