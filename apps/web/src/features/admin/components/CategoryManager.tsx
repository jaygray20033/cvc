import { slugifySegment } from '@cvc/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';

import { Button, Card, CardHeader, useToast } from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';

import { adminApi, type CategoryFields, type ManagedCategory } from '../api';

const defaults = { name: '', nameZh: '', slug: '', parentId: '', cnTeamCode: '' };
const schema = z
  .object({
    name: z.string().trim().min(1).max(100),
    nameZh: z.string().trim().max(100),
    slug: z.string().trim(),
    parentId: z.string(),
    cnTeamCode: z.string(),
  })
  .refine(
    (data) => {
      const slug = data.slug || slugifySegment(data.name);
      return slug.length <= 120 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug);
    },
    { path: ['slug'] },
  );
const style = 'mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-ink';
const key = ['admin', 'manage-categories'];
type Action = { kind: 'save'; fields: CategoryFields } | { kind: 'toggle'; row: ManagedCategory };

export function CategoryManager() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => adminApi.manageCategories(signal),
    retry: false,
  });
  const [editing, setEditing] = useState<ManagedCategory | null>(null);
  const [search, setSearch] = useState('');
  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: defaults,
  });
  const reset = () => {
    setEditing(null);
    form.reset(defaults);
  };
  const save = useMutation({
    mutationFn: (action: Action) => {
      if (action.kind === 'toggle')
        return adminApi.updateCategory(action.row.id, {
          hidden: !action.row.hidden,
          updatedAt: action.row.updatedAt,
        });
      if (editing)
        return adminApi.updateCategory(editing.id, {
          ...action.fields,
          updatedAt: editing.updatedAt,
        });
      return adminApi.createCategory(action.fields);
    },
    onSuccess: async (_, action) => {
      if (action.kind === 'save') {
        reset();
        setSearch('');
      }
      pushToast(t('admin.catalog.categorySavedToast'));
      await Promise.all(
        [
          key,
          ['admin', 'catalog-categories'],
          ['admin', 'catalog-products'],
          ['public'],
          ['staff', 'vn-intake'],
        ].map((queryKey) => client.invalidateQueries({ queryKey })),
      );
    },
  });
  if (query.error instanceof ApiClientError && query.error.status === 403)
    return <p>{t('admin.categoryManager.denied')}</p>;
  if (query.isError)
    return <Button onClick={() => void query.refetch()}>{t('common.retry')}</Button>;
  if (!query.data) return <p>{t('common.loading')}</p>;
  const { items, teams } = query.data;
  const rows = new Map(items.map((row) => [row.id, row]));
  const path = (row: ManagedCategory) => {
    const names = [row.name],
      ids = new Set([row.id]);
    let next = row.parentId;
    while (next && !ids.has(next)) {
      const parent = rows.get(next);
      if (!parent) break;
      names.unshift(parent.name);
      ids.add(parent.id);
      next = parent.parentId;
    }
    return { label: names.join(' › '), ids };
  };
  const sorted = items
    .map((row) => ({ row, ...path(row) }))
    .sort((a, b) => a.label.localeCompare(b.label, 'vi'));
  const visible = sorted.filter(({ row, label }) =>
    [label, row.slug, row.nameZh, row.cnTeamCode]
      .join(' ')
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const activeParents = new Set(items.filter((row) => !row.hidden).map((row) => row.parentId));
  const teamCode = form.watch('cnTeamCode');
  const paused = !!teamCode && !teams.some((team) => team.code === teamCode && team.isActive);
  const failed = save.error instanceof ApiClientError ? save.error : null;
  return (
    <Card className="space-y-4">
      <CardHeader title={t('admin.categoryManager.title')} />
      <fieldset disabled={save.isPending} className="min-w-0 space-y-4">
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={form.handleSubmit((values) =>
            save.mutate({
              kind: 'save',
              fields: {
                ...values,
                nameZh: values.nameZh || null,
                slug: values.slug || slugifySegment(values.name),
                parentId: values.parentId || null,
                cnTeamCode: values.cnTeamCode || null,
              },
            }),
          )}
        >
          <label>
            {t('admin.teams.nameVi')}
            <input required className={style} maxLength={100} {...form.register('name')} />
            {form.formState.errors.name && <span role="alert">{t('common.required')}</span>}
          </label>
          <label>
            {t('admin.teams.nameZh')}
            <input className={style} maxLength={100} {...form.register('nameZh')} />
          </label>
          <label>
            {t('admin.categoryManager.slug')}
            <input
              className={style}
              maxLength={120}
              placeholder={slugifySegment(form.watch('name'))}
              {...form.register('slug')}
            />
            {form.formState.errors.slug && (
              <span role="alert">{t('admin.categoryManager.invalid')}</span>
            )}
          </label>
          <label>
            {t('admin.categoryManager.parent')}
            <select className={style} {...form.register('parentId')}>
              <option value="">{t('admin.categoryManager.root')}</option>
              {editing?.parentId && rows.get(editing.parentId)?.hidden && (
                <option value={editing.parentId} disabled>
                  {rows.get(editing.parentId)?.name} · {t('admin.categoryManager.hidden')}
                </option>
              )}
              {sorted
                .filter(({ row, ids }) => !row.hidden && (!editing || !ids.has(editing.id)))
                .map(({ row, label }) => (
                  <option key={row.id} value={row.id}>
                    {label}
                  </option>
                ))}
            </select>
          </label>
          <label>
            {t('admin.categoryManager.team')}
            <select className={style} {...form.register('cnTeamCode')}>
              <option value="">{t('admin.categoryManager.none')}</option>
              {paused && (
                <option disabled value={teamCode}>
                  {teamCode}
                </option>
              )}
              {teams
                .filter((team) => team.isActive)
                .map((team) => (
                  <option key={team.code} value={team.code}>
                    {team.code} ·{' '}
                    {i18n.language === 'zh'
                      ? team.nameZh
                      : i18n.language === 'en'
                        ? team.nameEn
                        : team.nameVi}
                  </option>
                ))}
            </select>
          </label>
          <div className="flex items-end gap-2">
            <Button type="submit" disabled={paused}>
              {t(editing ? 'common.save' : 'admin.catalog.createCategoryAction')}
            </Button>
            {editing && (
              <Button
                type="button"
                onClick={() => {
                  reset();
                  save.reset();
                }}
              >
                {t('common.cancel')}
              </Button>
            )}
          </div>
          {(!teamCode || paused) && (
            <p role="status" className="text-sm text-amber-800 sm:col-span-2">
              {t(paused ? 'admin.categoryManager.paused' : 'admin.categoryManager.warning')}
            </p>
          )}
        </form>
        {save.isError && (
          <div role="alert">
            {failed?.status === 409
              ? t('admin.categoryManager.conflict')
              : failed?.message || t('errors.unexpectedError')}{' '}
            <Button
              onClick={() => {
                reset();
                save.reset();
                void query.refetch();
              }}
            >
              {t('common.retry')}
            </Button>
          </div>
        )}
        <input
          type="search"
          aria-label={t('common.search')}
          placeholder={t('common.search')}
          className={style}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {!visible.length && <p>{t('common.noResults')}</p>}
        <ul className="max-h-[32rem] divide-y overflow-y-auto">
          {visible.map(({ row, label }) => {
            const hasChildren = activeParents.has(row.id);
            const blockedByParent = !!row.parentId && rows.get(row.parentId)?.hidden;
            const blockedByTeam =
              row.cnTeamCode &&
              !teams.some((team) => team.isActive && team.code === row.cnTeamCode);
            const blocked = row.hidden ? !!(blockedByParent || blockedByTeam) : hasChildren;
            return (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0 break-words">
                  <strong>{label}</strong> {row.nameZh}
                  <p className="text-sm">
                    {row.cnTeamCode || t('admin.categoryManager.none')} ·{' '}
                    {t(
                      row.hidden ? 'admin.categoryManager.hidden' : 'admin.categoryManager.visible',
                    )}{' '}
                    · {t('admin.categoryManager.products')} {row.productCount}
                  </p>
                  {blocked && (
                    <p className="text-xs">
                      {!row.hidden
                        ? t('admin.categoryManager.children')
                        : blockedByParent
                          ? t('admin.categoryManager.parent') +
                            ' · ' +
                            t('admin.categoryManager.hidden')
                          : t('admin.categoryManager.paused')}
                    </p>
                  )}
                </div>
                <div className="flex gap-2">
                  <Button
                    disabled={!!editing}
                    onClick={() => {
                      save.reset();
                      setEditing(row);
                      form.reset({
                        name: row.name,
                        nameZh: row.nameZh ?? '',
                        slug: row.slug,
                        parentId: row.parentId ?? '',
                        cnTeamCode: row.cnTeamCode ?? '',
                      });
                      form.setFocus('name');
                    }}
                  >
                    {t('common.edit')}
                  </Button>
                  <Button
                    disabled={blocked || !!editing}
                    onClick={() => save.mutate({ kind: 'toggle', row })}
                  >
                    {t(row.hidden ? 'admin.categoryManager.restore' : 'admin.categoryManager.hide')}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      </fieldset>
    </Card>
  );
}
