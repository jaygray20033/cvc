import { zodResolver } from '@hookform/resolvers/zod';
import { useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';

import { apiRequest } from '@/lib/api-client';
import { formatMoney } from '@/lib/format';

import { BuyerMaterials } from './BuyerMaterials';
import type { Candidate, Draft } from './PublishOptionsForm';
import { type PricingEditor, VnPricing } from './VnPricing';

type Option = Omit<Draft, 'mediaFileIds'>;
export type UpdateReview = {
  sourceVersion: number;
  ready?: boolean;
  sentExtras?: { name: string; value: string }[];
  draftVersion?: number;
  sent: Draft;
  removed: string[];
  draft?: { option: Option; extraSpecs: { name: string; value: string }[] };
};
const schema = z.object({
  specs: z.array(z.object({ key: z.string(), offered: z.string().trim().min(1).max(1000) })),
  extraSpecs: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(120),
        value: z.string().trim().min(1).max(1000),
      }),
    )
    .max(50),
});
const input = 'block w-full rounded-md border border-line bg-surface p-2';
export function RevisionReview({
  q,
  base,
  quantity,
  review,
  active,
  labels,
}: {
  q: Candidate;
  base: string;
  quantity: number | null;
  review: UpdateReview;
  active: boolean;
  labels: string[];
}) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const initialVersion = useRef(review.draftVersion);
  const fields = ['company', 'product', 'pricing', 'security'] as const;
  const [reviewed, setReviewed] = useState<{ token?: string; checks: string[] }>({ checks: [] });
  const checks = reviewed.token === q.approval?.token ? reviewed.checks : [];
  const editor = useRef<PricingEditor>(null);
  const busy = useIsMutating({ mutationKey: ['buyer-material'] }) > 0;
  const { sent, draft } = review;
  const changes = q.handoffRevision?.history.filter((h) => h.version > review.sourceVersion) ?? [];
  const extraSpecs = draft?.extraSpecs ?? q.handoffRevision?.extraSpecs ?? [];
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { specs: (draft?.option ?? sent).specs, extraSpecs },
  });
  const save = useMutation({
    mutationFn: ({
      approve,
      ...option
    }: Option & { extraSpecs: typeof extraSpecs; approve: boolean }) => {
      const { extraSpecs, ...rest } = option;
      if (initialVersion.current !== review.draftVersion) throw new Error(t('cnRevision.failed'));
      return apiRequest<{ version: number }>(
        base + (approve ? '/proposal-update-approvals' : '/proposal-update-drafts'),
        {
          method: 'POST',
          body: {
            token: q.approval?.token,
            option: rest,
            extraSpecs,
            ...(approve ? { checks: Object.fromEntries(checks.map((k) => [k, true])) } : {}),
          },
        },
      );
    },
    onSuccess: (result) => {
      initialVersion.current = result.version;
    },
    onSettled: () => client.invalidateQueries({ queryKey: ['staff', 'proposal-candidates'] }),
  });
  const reset = () => {
    save.reset();
    setReviewed({ checks: [] });
  };
  const submit = (approve: boolean) =>
    handleSubmit(async (values) => {
      const pricing = await editor.current?.validate();
      if (pricing) save.mutate({ ...pricing, quoteId: q.id, ...values, approve });
    })();
  const display = (key: string, v: string) =>
    key === 'unitPriceCny' && v ? formatMoney(v, 'CNY', i18n.language, 4) : v || '—';
  return (
    <fieldset
      hidden={!active}
      className="min-w-0 space-y-3 rounded-lg border border-amber-400 p-3 text-sm"
      disabled={save.isPending || isSubmitting}
    >
      <legend className="font-semibold">{t('updateReview.title')}</legend>
      <VnPricing
        ref={editor}
        quote={q}
        quantity={quantity}
        selected={active}
        active={active}
        readOnly={false}
        onEdit={reset}
        differences={
          <div className="space-y-2">
            {changes.map((h) => (
              <div
                key={h.version}
                className="space-y-1 rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-950"
              >
                <strong>
                  {t('cnRevision.version', { version: h.version - 1 })} → {h.version} · {h.reason}
                </strong>
                {(h.changes ?? [h]).map((c, i) => (
                  <div key={i}>
                    <p>
                      {t('cnRevision.' + c.field)} {'label' in c ? c.label : ''}
                    </p>
                    <del>{display(c.field, c.before)}</del> →{' '}
                    <strong>{display(c.field, c.after)}</strong>
                  </div>
                ))}
              </div>
            ))}
          </div>
        }
      />
      {sent.specs.map((s, i) => (
        <div key={s.key} className="grid gap-2 sm:grid-cols-2">
          <p>
            {labels[i] ?? s.key} · {q.comparison?.specs[i]?.offered ?? '—'}
          </p>
          <label>
            {t('updateReview.received')} · {s.offered}
            <input className={input} {...register(`specs.${i}.offered`, { onChange: reset })} />
          </label>
        </div>
      ))}
      {extraSpecs.map((s, i) => (
        <div key={i} className="grid gap-2 sm:grid-cols-2">
          <p className="bg-amber-50 p-2">
            {s.name} · {q.handoffRevision?.extraSpecs?.[i]?.value}
          </p>
          <label>
            {s.name} · {t('updateReview.newSpec')}
            <input className={input} {...register(`extraSpecs.${i}.value`, { onChange: reset })} />
          </label>
        </div>
      ))}
      {!!Object.keys(errors).length && <p role="alert">{t('approval.specs')}</p>}
      {!!review.removed.length && (
        <p className="rounded bg-amber-50 p-2">
          {t('updateReview.removed', { count: review.removed.length })}
        </p>
      )}
      {active && (
        <BuyerMaterials
          path={base + '/quotes/' + encodeURIComponent(q.id) + '/materials/'}
          files={q.reviewFiles ?? []}
          changedIds={changes.flatMap((h) =>
            (h.changes ?? [h]).flatMap((c) => (c.fileId && c.after ? [c.fileId] : [])),
          )}
        />
      )}
      {q.approval?.blocked && (
        <p className="text-amber-900">{t('approval.' + q.approval.blocked)}</p>
      )}
      <div className="space-y-1">
        {fields.map((k) => (
          <label key={k} className="block">
            <input
              type="checkbox"
              checked={checks.includes(k)}
              disabled={busy || !!q.approval?.blocked}
              onChange={(e) =>
                setReviewed({
                  token: q.approval?.token,
                  checks: e.target.checked ? [...checks, k] : checks.filter((x) => x !== k),
                })
              }
            />{' '}
            {t('approval.' + k)}
          </label>
        ))}
      </div>
      <button
        type="button"
        className="mr-2 rounded-md border border-teal px-3 py-2 disabled:opacity-50"
        disabled={
          busy ||
          !q.approval ||
          !!q.approval.blocked ||
          checks.length !== fields.length ||
          save.isPending ||
          isSubmitting
        }
        onClick={() => void submit(true)}
      >
        {t('updateReview.approve')}
      </button>
      <button
        type="button"
        disabled={busy || !q.approval || save.isPending || isSubmitting}
        className="rounded-md bg-teal px-4 py-2 text-white disabled:opacity-50"
        onClick={() => void submit(false)}
      >
        {t('updateReview.save')}
      </button>
      {save.isError && <p role="alert">{t('cnRevision.failed')}</p>}
      {save.isSuccess && !save.variables.approve && <p role="status">{t('updateReview.saved')}</p>}
    </fieldset>
  );
}
