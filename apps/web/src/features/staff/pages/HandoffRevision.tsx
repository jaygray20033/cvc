import {
  CN_PRODUCT_GROUPS,
  CN_RECHECK,
  CN_REVISION_FIELDS,
  CN_VERIFICATIONS,
  type CnProduct,
  type CnProductGroup,
  cnProductLimit,
  cnProductMime,
  type CnRevisionField,
  type CnRevisionInfo,
  isCnQuotePrice,
} from '@cvc/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { z } from 'zod';

import { apiRequest } from '@/lib/api-client';
import { uploadPlatformFile } from '@/lib/files-upload';
import { formatMoney } from '@/lib/format';

const schema = z.object({
  field: z.enum(CN_REVISION_FIELDS),
  reason: z.string().trim().min(2).max(1000),
  value: z.string().trim().max(2000),
  checked: z.array(z.enum(CN_VERIFICATIONS)),
});
type Edit = z.infer<typeof schema>;
type Quote = { offeredProduct?: CnProduct | null } & Partial<
  Record<CnRevisionField, string | number | null>
>;
export function HandoffRevision({
  info,
  quote,
  vn = false,
  onDone,
}: {
  info: CnRevisionInfo;
  quote: Quote;
  vn?: boolean;
  onDone?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const { pending } = info;
  const { search, key: locationKey } = useLocation();
  const targeted = new URLSearchParams(search).get('handoff') === info.optionId;
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (targeted) {
      const frame = requestAnimationFrame(() => {
        const el = panel.current;
        el?.scrollIntoView?.({ block: 'center' });
        (el?.querySelector('input') ?? el)?.focus({ preventScroll: true });
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [targeted, locationKey]);
  const current = (field: CnRevisionField) => {
    const s = String(quote[field] ?? '');
    return field === 'validUntil' ? s.slice(0, 10) : s;
  };
  const [group, setGroup] = useState<CnProductGroup>('photo');
  const [replaceId, setReplaceId] = useState('');
  const files = quote.offeredProduct?.files ?? [];
  const replacement = files.find((f) => f.id === replaceId);
  const upload = useMutation({
    mutationFn: async (file: File) => {
      if (
        !file.size ||
        file.size > cnProductLimit(file.type) ||
        !cnProductMime(group).includes(file.type)
      )
        throw new Error();
      const result = await uploadPlatformFile(file, 'general');
      for (let i = 0; i < 20; i++) {
        const status = await apiRequest<{ scanStatus: string }>(
          '/api/v1/files/' + encodeURIComponent(result.fileId),
        );
        if (status.scanStatus === 'CLEAN') return { id: result.fileId, name: result.name };
        if (!['NOT_SCANNED', 'PENDING'].includes(status.scanStatus)) break;
        await new Promise((resolve) => setTimeout(resolve, 750));
      }
      throw new Error();
    },
    onSuccess: (file) => setValue('value', file.id),
  });
  const first = pending?.field ?? 'warrantyTerms';
  const [editing, setEditing] = useState(!!pending && !vn);
  const [preview, setPreview] = useState<Edit>();
  const {
    watch,
    register,
    setValue,
    handleSubmit,
    formState: { errors },
  } = useForm<Edit>({
    resolver: zodResolver(schema),
    defaultValues: { field: first, reason: '', value: vn ? '' : current(first), checked: [] },
  });
  const field = watch('field');
  const value = watch('value').trim();
  const required = CN_RECHECK[field];
  const fileEdit = field === 'productFiles';
  const resetFile = () => {
    upload.reset();
    setValue('value', '');
    setValue('checked', []);
  };
  const price = (s: string) => formatMoney(s, 'CNY', i18n.language, 4);
  const display = (k: CnRevisionField, s: string) =>
    k === 'unitPriceCny' && s ? price(s) : s || '—';
  const save = useMutation({
    mutationFn: (data: Edit) =>
      apiRequest('/api/v1/staff/sourcing-thread/' + encodeURIComponent(info.taskId) + '/handoff', {
        method: 'POST',
        body: vn
          ? { action: 'request', revisionId: info.id, reason: data.reason, field: data.field }
          : {
              action: 'confirm',
              confirmed: true,
              issueId: pending?.id,
              revisionId: info.id,
              ...data,
              ...(data.field === 'productFiles'
                ? { file: { ...upload.data, group, replaceId: replaceId || undefined } }
                : {}),
            },
      }),
    onSuccess: async () => {
      onDone?.();
      setEditing(false);
      setPreview(undefined);
      await Promise.all(
        [
          ['staff', 'cn-sourcing'],
          ['staff', 'proposal-candidates'],
          ['staff-thread', info.taskId],
        ].map((queryKey) => client.invalidateQueries({ queryKey })),
      );
    },
  });
  const invalid =
    (fileEdit && (!upload.data || upload.data.id !== value)) ||
    !value ||
    value === current(field) ||
    (field === 'unitPriceCny' && !isCnQuotePrice(value)) ||
    (['quantity', 'moq', 'leadTimeDays'].includes(field) && !/^\d*[1-9]\d*$/.test(value));
  const checks = watch('checked');
  const action =
    'rounded-md border border-teal px-3 py-2 font-medium text-teal disabled:opacity-50';
  const input = 'block w-full rounded-md border border-line bg-surface p-2';
  return (
    <div
      ref={panel}
      tabIndex={-1}
      data-targeted={targeted}
      className="data-[targeted=true]:ring-2 data-[targeted=true]:ring-teal my-3 space-y-2 rounded-lg border border-line bg-surface p-3 text-sm [overflow-wrap:anywhere]"
    >
      <strong>{t('cnRevision.version', { version: info.version })}</strong>
      {pending && (
        <p className="text-warning">
          {t('cnRevision.pending')} · {t('cnRevision.' + pending.field)} — {pending.reason}
        </p>
      )}
      {info.history.map((h) => (
        <details key={h.version} open={vn && info.version === h.version}>
          <summary className="cursor-pointer text-teal">
            {t('cnRevision.version', { version: h.version - 1 })} → {h.version} ·{' '}
            {t('cnRevision.' + h.field)}
          </summary>
          <p>
            {display(h.field, h.before)} → {display(h.field, h.after)}
          </p>
          <p>
            {t('cnRevision.unitPriceCny')} · {price(h.unitPriceCny)}
          </p>
          {h.question && <p>{h.question}</p>}
          <p>{h.reason}</p>
        </details>
      ))}
      {!editing && !(vn && pending) && (
        <button
          type="button"
          className={action}
          disabled={save.isPending}
          onClick={() => setEditing(true)}
        >
          {t(vn ? 'cnRevision.ask' : pending ? 'cnRevision.reply' : 'cnRevision.edit')}
        </button>
      )}
      {editing && (
        <fieldset className="min-w-0 space-y-2" disabled={save.isPending || upload.isPending}>
          {preview ? (
            <>
              <p className="font-semibold">{t('cnRevision.' + field)}</p>
              <p className="rounded bg-surface-alt p-2">
                {fileEdit ? (replacement?.name ?? '—') : display(field, current(field))} →{' '}
                {fileEdit ? upload.data?.name : display(field, preview.value)}
              </p>
              <p>{preview.reason}</p>
              <button type="button" className={action} onClick={() => save.mutate(preview)}>
                {t('cnRevision.confirm')}
              </button>
              <button type="button" className="p-2" onClick={() => setPreview(undefined)}>
                {t('cnRevision.back')}
              </button>
            </>
          ) : (
            <>
              {!pending && (
                <label>
                  {t('cnRevision.field')}
                  <select
                    className={input}
                    value={field}
                    onChange={(e) => {
                      const k = e.target.value as CnRevisionField;
                      upload.reset();
                      setReplaceId('');
                      setValue('field', k);
                      setValue('value', vn ? '' : current(k));
                      setValue('checked', []);
                    }}
                  >
                    {CN_REVISION_FIELDS.map((k) => (
                      <option key={k} value={k}>
                        {t('cnRevision.' + k)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {!vn && fileEdit && (
                <>
                  <label>
                    {t('cnRevision.replace')}
                    <select
                      className={input}
                      value={replaceId}
                      onChange={(e) => {
                        resetFile();
                        setReplaceId(e.target.value);
                        setGroup(files.find((f) => f.id === e.target.value)?.group ?? 'photo');
                      }}
                    >
                      <option value="">{t('cnRevision.add')}</option>
                      {files.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    {t('cnRevision.group')}
                    <select
                      className={input}
                      value={group}
                      onChange={(e) => {
                        resetFile();
                        setGroup(e.target.value as CnProductGroup);
                      }}
                    >
                      {CN_PRODUCT_GROUPS.map((g) => (
                        <option key={g} value={g}>
                          {t('cnProduct.' + g)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    {t('cnRevision.productFiles')}
                    <input
                      className={input}
                      type="file"
                      accept={cnProductMime(group).join(',')}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (file) {
                          resetFile();
                          upload.mutate(file);
                        }
                      }}
                    />
                  </label>
                  {upload.isPending && <p role="status">{t('reviewFiles.loading')}</p>}
                  {upload.data && <p>{upload.data.name}</p>}
                  {upload.isError && <p role="alert">{t('cnFulfillment.invalidFile')}</p>}
                </>
              )}
              {!vn && !fileEdit && (
                <label>
                  {t('cnRevision.' + field)}
                  <input
                    type={field === 'validUntil' ? 'date' : 'text'}
                    className={input}
                    {...register('value', { onChange: () => setValue('checked', []) })}
                  />
                </label>
              )}
              <label>
                {t(!vn && pending ? 'cnRevision.reply' : 'cnRevision.reason')}
                <textarea className={input} {...register('reason')} />
              </label>
              {!vn &&
                required.map((key) => (
                  <label key={key} className="block">
                    <input
                      type="checkbox"
                      checked={checks.includes(key)}
                      disabled={invalid}
                      onChange={(e) =>
                        setValue(
                          'checked',
                          e.target.checked ? [...checks, key] : checks.filter((c) => c !== key),
                        )
                      }
                    />{' '}
                    D · {t('cnReview.' + key)}
                  </label>
                ))}
              {Object.keys(errors).length > 0 && <p role="alert">{t('cnRevision.invalid')}</p>}
              <button
                type="button"
                className={action}
                disabled={!vn && (invalid || !required.every((k) => checks.includes(k)))}
                onClick={handleSubmit((data) => (vn ? save.mutate(data) : setPreview(data)))}
              >
                {t(vn ? 'cnRevision.ask' : 'cnRevision.compare')}
              </button>
              <button type="button" className="p-2" onClick={() => setEditing(false)}>
                {t('cnRevision.cancel')}
              </button>
            </>
          )}
          {save.isError && <p role="alert">{t('cnRevision.failed')}</p>}
        </fieldset>
      )}
    </div>
  );
}
