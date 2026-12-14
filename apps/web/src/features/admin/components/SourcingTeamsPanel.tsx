import { isCnTeamCode } from '@cvc/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';

import { Button, Card, CardHeader, Checkbox, useToast } from '@/components/ui';
import { ApiClientError, apiRequest } from '@/lib/api-client';

const base = '/api/v1/admin/sourcing-teams';
const queryKey = ['admin', 'sourcing-teams'];
const label = z.string().trim().min(1).max(191);
const schema = z.object({
  code: z.string().trim().refine(isCnTeamCode),
  nameVi: label,
  nameZh: label,
  nameEn: label,
  isActive: z.boolean(),
});
type Team = z.input<typeof schema>;
type Staff = { id: string; name: string; codes: string[]; updatedAt: string };
const blank = { code: '', nameVi: '', nameZh: '', nameEn: '', isActive: true };
const inputStyle = 'mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-ink';

export function SourcingTeamsPanel() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const client = useQueryClient();
  const registry = useQuery({
    queryKey,
    queryFn: ({ signal }) => apiRequest<{ teams: Team[]; staff: Staff[] }>(base, { signal }),
    retry: false,
  });
  const [editing, setEditing] = useState(false);
  const [member, setMember] = useState<Staff | null>(null);
  const form = useForm<Team>({ resolver: zodResolver(schema), defaultValues: blank });
  const save = useMutation({
    mutationFn: (action: { method: 'POST' | 'PATCH' | 'PUT'; path: string; body: unknown }) =>
      apiRequest(base + action.path, { method: action.method, body: action.body }),
    onSuccess: async (_, action) => {
      if (action.method === 'PUT') setMember(null);
      else {
        form.reset(blank);
        setEditing(false);
      }
      pushToast(t('admin.teams.saved'));
      await Promise.all([
        client.invalidateQueries({ queryKey }),
        client.invalidateQueries({ queryKey: ['admin', 'manage-categories'] }),
        client.invalidateQueries({ queryKey: ['staff'] }),
      ]);
    },
  });
  if (registry.error instanceof ApiClientError && registry.error.status === 403) return null;
  if (registry.isError)
    return <Button onClick={() => void registry.refetch()}>{t('common.retry')}</Button>;
  if (!registry.data) return <p>{t('common.loading')}</p>;
  const { teams, staff } = registry.data;
  const name = (team: Team) =>
    i18n.language === 'zh' ? team.nameZh : i18n.language === 'en' ? team.nameEn : team.nameVi;
  return (
    <Card className="space-y-4">
      <CardHeader title={t('admin.teams.title')} />
      <fieldset className="min-w-0 space-y-4" disabled={save.isPending}>
        <div className="max-h-64 divide-y overflow-auto">
          {teams.map((team) => (
            <div key={team.code} className="flex items-center justify-between gap-2 py-2">
              <span className="min-w-0 break-words">
                <strong>{team.code}</strong> · {name(team)}{' '}
                {!team.isActive && <b>{t('admin.teams.paused')}</b>}
              </span>
              <Button
                onClick={() => {
                  setEditing(true);
                  form.reset(team);
                  save.reset();
                }}
              >
                {t('common.edit')}
              </Button>
            </div>
          ))}
        </div>
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={form.handleSubmit(({ code, ...fields }) =>
            save.mutate(
              editing
                ? { method: 'PATCH', path: '/' + code, body: fields }
                : { method: 'POST', path: '', body: { code, ...fields } },
            ),
          )}
        >
          {(['code', 'nameVi', 'nameZh', 'nameEn'] as const).map((key) => (
            <label key={key}>
              {t(`admin.teams.${key}`)}
              <input
                className={inputStyle}
                required
                readOnly={key === 'code' && editing}
                maxLength={key === 'code' ? 8 : 191}
                {...form.register(key)}
              />
              {form.formState.errors[key] && (
                <span role="alert">
                  {t(key === 'code' ? 'admin.teams.format' : 'common.required')}
                </span>
              )}
            </label>
          ))}
          <label>
            <input type="checkbox" {...form.register('isActive')} /> {t('admin.teams.isActive')}
          </label>
          <div className="flex gap-2">
            <Button type="submit">{t(editing ? 'common.save' : 'common.add')}</Button>
            {editing && (
              <Button
                type="button"
                onClick={() => {
                  setEditing(false);
                  form.reset(blank);
                  save.reset();
                }}
              >
                {t('common.cancel')}
              </Button>
            )}
          </div>
        </form>
        <label className="block">
          {t('admin.teams.staff')}
          <select
            className={inputStyle}
            value={member?.id ?? ''}
            onChange={(e) => {
              setMember(staff.find((row) => row.id === e.target.value) ?? null);
              save.reset();
            }}
          >
            <option value="">{t(staff.length ? 'admin.teams.select' : 'common.noResults')}</option>
            {staff.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </select>
        </label>
        {member && (
          <div className="grid gap-3 sm:grid-cols-2">
            {teams
              .filter(
                (team) =>
                  team.isActive ||
                  staff.find((row) => row.id === member.id)?.codes.includes(team.code),
              )
              .map((team) => (
                <Checkbox
                  key={team.code}
                  checked={member.codes.includes(team.code)}
                  label={team.code + ' · ' + name(team)}
                  onChange={(checked) =>
                    setMember({
                      ...member,
                      codes: checked
                        ? [...member.codes, team.code]
                        : member.codes.filter((code) => code !== team.code),
                    })
                  }
                />
              ))}
            <Button
              onClick={() =>
                save.mutate({
                  method: 'PUT',
                  path: '/members/' + encodeURIComponent(member.id),
                  body: { codes: member.codes, updatedAt: member.updatedAt },
                })
              }
            >
              {t('common.save')}
            </Button>
          </div>
        )}
        {save.isError && (
          <div role="alert">
            {t('admin.teams.error')}{' '}
            <Button
              onClick={() => {
                setMember(null);
                save.reset();
                void registry.refetch();
              }}
            >
              {t('common.retry')}
            </Button>
          </div>
        )}
      </fieldset>
    </Card>
  );
}
