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
type Candidate = { id: string; email: string; name: string; needsSales: boolean };
const lookupSchema = z.object({ email: z.string().trim().email().max(191) });
const staffSchema = z.object({
  codes: z.array(z.string().refine(isCnTeamCode)).min(1),
  grantSales: z.boolean(),
});
const blank = { code: '', nameVi: '', nameZh: '', nameEn: '', isActive: true };
const inputStyle = 'mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-ink';

function CreateCnStaff({
  teams,
  onCreated,
}: {
  teams: { code: string; label: string }[];
  onCreated: (staff: Staff) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const search = useForm<z.input<typeof lookupSchema>>({
    resolver: zodResolver(lookupSchema),
    defaultValues: { email: '' },
  });
  const form = useForm<z.input<typeof staffSchema>>({
    resolver: zodResolver(staffSchema),
    defaultValues: { codes: [], grantSales: false },
  });
  const lookup = useMutation({
    mutationFn: (body: z.output<typeof lookupSchema>) =>
      apiRequest<Candidate>(base + '/candidates', { method: 'POST', body }),
  });
  const candidate = lookup.data;
  const create = useMutation({
    mutationFn: (body: z.input<typeof staffSchema> & { userId: string; email: string }) =>
      apiRequest<Staff>(base + '/members', { method: 'POST', body }),
    onSuccess: async (member) => {
      await onCreated(member);
      close();
    },
  });
  function close() {
    setOpen(false);
    search.reset();
    form.reset();
    lookup.reset();
    create.reset();
  }
  if (!open)
    return (
      <Button type="button" onClick={() => setOpen(true)}>
        {t('admin.teams.createStaff')}
      </Button>
    );
  const error = lookup.error ?? create.error;
  const status = error instanceof ApiClientError ? error.status : 0;
  const codes = form.watch('codes');
  const busy = lookup.isPending || create.isPending;
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-3 rounded-xl border border-line p-4">
      <legend className="px-2 font-semibold">{t('admin.teams.createStaff')}</legend>
      {!candidate ? (
        <form
          className="space-y-3"
          onSubmit={search.handleSubmit((values) => lookup.mutate(values))}
        >
          <label className="block">
            {t('admin.teams.accountEmail')}
            <input
              type="email"
              className={inputStyle}
              maxLength={191}
              autoComplete="off"
              required
              {...search.register('email')}
            />
          </label>
          {search.formState.errors.email && (
            <span role="alert">{t('admin.teams.invalidEmail')}</span>
          )}
          <Button type="submit">
            {t(lookup.isPending ? 'common.loading' : 'admin.teams.findAccount')}
          </Button>
        </form>
      ) : (
        <form
          className="space-y-3"
          onSubmit={form.handleSubmit((values) => {
            if (!create.isPending && (!candidate.needsSales || values.grantSales))
              create.mutate({ ...values, userId: candidate.id, email: candidate.email });
          })}
        >
          <div className="break-all">
            <strong>{candidate.name}</strong>
            {candidate.name !== candidate.email && <p>{candidate.email}</p>}
          </div>
          <p className="text-sm">{t('admin.teams.scopeHint')}</p>
          {candidate.needsSales && (
            <Checkbox
              required
              label={t('admin.teams.grantSales')}
              {...form.register('grantSales')}
            />
          )}
          <fieldset className="min-w-0 space-y-3">
            <legend className="text-sm font-semibold">
              {t('admin.teams.selectTeams', { count: codes.length })}
            </legend>
            {teams.length ? (
              <>
                <Checkbox
                  label={t('admin.teams.allActive')}
                  checked={teams.every((team) => codes.includes(team.code))}
                  onChange={(e) =>
                    form.setValue('codes', e.target.checked ? teams.map((team) => team.code) : [], {
                      shouldValidate: true,
                    })
                  }
                />
                <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                  {teams.map((team) => (
                    <Checkbox
                      key={team.code}
                      label={team.label}
                      checked={codes.includes(team.code)}
                      onChange={(e) =>
                        form.setValue(
                          'codes',
                          e.target.checked
                            ? [...codes, team.code]
                            : codes.filter((c) => c !== team.code),
                          { shouldValidate: true },
                        )
                      }
                    />
                  ))}
                </div>
              </>
            ) : (
              <p>{t('admin.teams.noActive')}</p>
            )}
          </fieldset>
          {form.formState.errors.codes && <p role="alert">{t('admin.teams.needTeam')}</p>}
          <Button
            type="submit"
            disabled={busy || !codes.length || (candidate.needsSales && !form.watch('grantSales'))}
          >
            {t(create.isPending ? 'common.loading' : 'admin.teams.confirmStaff')}
          </Button>
        </form>
      )}
      {error && (
        <p role="alert">
          {t(
            status === 404
              ? 'admin.teams.notFound'
              : status === 409
                ? 'admin.teams.conflict'
                : status === 422
                  ? candidate
                    ? 'admin.teams.inactive'
                    : 'admin.teams.ineligible'
                  : status === 403
                    ? 'admin.teams.forbidden'
                    : 'admin.teams.error',
          )}
        </p>
      )}
      <Button type="button" onClick={close}>
        {t('common.cancel')}
      </Button>
    </fieldset>
  );
}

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
        <CreateCnStaff
          teams={teams
            .filter((team) => team.isActive)
            .map((team) => ({ code: team.code, label: team.code + ' · ' + name(team) }))}
          onCreated={async (created) => {
            setMember(created);
            save.reset();
            pushToast(t('admin.teams.staffSaved'));
            await Promise.all([
              client.invalidateQueries({ queryKey }),
              client.invalidateQueries({ queryKey: [base + '/warehouse-access'] }),
              client.invalidateQueries({ queryKey: ['admin', 'users'] }),
              client.invalidateQueries({ queryKey: ['staff'] }),
            ]);
          }}
        />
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
                  onChange={(event) =>
                    setMember({
                      ...member,
                      codes: event.target.checked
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
