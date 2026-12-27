import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ApiClientError, apiRequest } from '@/lib/api-client';

import type { Candidate, Draft } from './PublishOptionsForm';
import type { PricingEditor } from './VnPricing';

const fields = ['company', 'product', 'pricing', 'security'] as const;
type Field = (typeof fields)[number];
type Checks = Partial<Record<Field, boolean>>;
export type Approval = {
  token: string;
  blocked: 'common' | 'issue' | 'files' | null;
  approved: Draft | null;
};
type Local = { token: string; checks: Checks };
export function useOfferApproval(
  base: string,
  quotes: Candidate[],
  refresh: () => Promise<unknown>,
) {
  const { t } = useTranslation();
  const [local, setLocal] = useState<Record<string, Local>>({});
  const [excluded, setExcluded] = useState<string[]>([]);
  const [error, setError] = useState('');
  const current = (q: Candidate) =>
    local[q.id]?.token === q.approval?.token ? local[q.id] : undefined;
  const approved = (q: Candidate) => !!q.approval?.approved && !q.approval.blocked && !current(q);
  const selected = quotes.filter((q) => approved(q) && !excluded.includes(q.id));
  function change(q: Candidate, key: Field, value = false) {
    if (!q.approval) return;
    const checks =
      current(q)?.checks ??
      (approved(q) ? { company: true, product: true, pricing: true, security: true } : {});
    setLocal((prev) => ({
      ...prev,
      [q.id]: { token: q.approval!.token, checks: { ...checks, [key]: value } },
    }));
    setError('');
  }
  function select(id: string, checked: boolean) {
    setExcluded((prev) => (checked ? prev.filter((v) => v !== id) : [...prev, id]));
  }
  const save = useMutation({
    mutationFn: async ({
      q,
      editor,
      form,
      count,
    }: {
      q: Candidate;
      editor: PricingEditor;
      form: FormData;
      count: number;
    }) => {
      const checks = current(q)?.checks;
      if (!q.approval || q.approval.blocked || !fields.every((key) => checks?.[key])) return;
      const pricing = await editor.validate();
      if (!pricing) return;

      const specs = Array.from({ length: count }, (_, i) => ({
        key: 'spec_' + (i + 1),
        offered: String(form.get(q.id + '-spec-' + i) ?? '').trim(),
      }));
      if (specs.some((s) => !s.offered)) throw new Error(t('approval.specs'));
      const option: Draft = {
        ...pricing,
        quoteId: q.id,
        specs,
        mediaFileIds: q.reviewFiles?.filter((f) => f.decision === 'SHARED').map((f) => f.id) ?? [],
      };
      await apiRequest(base + '/proposal-approvals', {
        method: 'POST',
        body: { option, token: q.approval.token, checks },
      });
      return q.id;
    },
    onMutate: () => setError(''),
    onSuccess: async (id) => {
      if (id) {
        select(id, true);
        await refresh();
      }
    },
    onError: async (e, { editor, q }) => {
      if (e instanceof ApiClientError && e.code === 'PROPOSAL_PRIVATE_DATA') {
        const details = e.details;
        if (
          details &&
          typeof details === 'object' &&
          'field' in details &&
          typeof details.field === 'string'
        ) {
          if (details.field === 'specs') change(q, 'product');
          else editor.rejectPrivate(details.field);
        }
      }
      setError(e.message);
      await refresh();
    },
  });
  return {
    selected,
    approved,
    select,
    change,
    busy: save.isPending,
    panel(q: Candidate, getEditor: () => PricingEditor | undefined, count: number) {
      const blocked = q.approval?.blocked;
      const done = approved(q);
      const checks = current(q)?.checks;
      return (
        <fieldset
          className="space-y-2 rounded-md border border-line p-3 text-sm"
          disabled={save.isPending || !q.approval || blocked === 'common' || blocked === 'issue'}
        >
          <legend className="font-semibold">{t('approval.title')}</legend>
          {fields.map((key) => (
            <label key={key} className="block">
              <input
                type="checkbox"
                disabled={key === 'security' && blocked === 'files'}
                checked={done || !!checks?.[key]}
                onChange={(e) => change(q, key, e.target.checked)}
              />{' '}
              {t('approval.' + key)}
            </label>
          ))}
          {blocked && (
            <p role="status" className="text-amber-800">
              {t('approval.' + blocked)}
            </p>
          )}
          {done ? (
            <p className="font-semibold text-teal">{t('approval.done')}</p>
          ) : (
            <button
              className="rounded-md bg-teal px-3 py-2 text-white disabled:opacity-50"
              type="button"
              disabled={!!blocked || !fields.every((k) => checks?.[k])}
              onClick={(e) => {
                const form = e.currentTarget.form,
                  editor = getEditor();
                if (form && editor) save.mutate({ form: new FormData(form), q, editor, count });
              }}
            >
              {t('approval.save')}
            </button>
          )}
          {error && save.variables?.q.id === q.id && <p role="alert">{error}</p>}
        </fieldset>
      );
    },
  };
}
