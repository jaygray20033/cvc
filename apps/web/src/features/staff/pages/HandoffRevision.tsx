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
function priceKey(amount: string) {
  const [whole, fraction = ''] = amount.split('.');
  return BigInt(whole + fraction.padEnd(4, '0'));
}
type Row = {
  field: CnRevisionField;
  value: string;
  file?: { id: string; name: string; group: CnProductGroup; replaceId?: string };
  removeId?: string;
  specIndex?: number;
  specName?: string;
};
type DraftRow = { data: Row; before: string; after: string; label?: string };
type Quote = { tieredPrices?: unknown[]; offeredProduct?: CnProduct | null } & Partial<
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
      for (let i = 0; i < 160; i++) {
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
  const [queued, setQueued] = useState<DraftRow[]>([]);
  const [specName, setSpecName] = useState('');
  const [specIndex, setSpecIndex] = useState('');
  const [remove, setRemove] = useState(false);
  const fileEdit = field === 'productFiles';
  const specEdit = field === 'productSpec';
  const extra = info.extraSpecs?.find(
    (s) => s.name.toLowerCase() === specName.trim().toLowerCase(),
  );
  const prior = specEdit
    ? specIndex !== ''
      ? (quote.offeredProduct?.values[Number(specIndex)] ?? '')
      : (extra?.value ?? '')
    : current(field);
  const resetFile = () => {
    upload.reset();
    setRemove(false);
    setValue('value', '');
    setValue('checked', []);
  };
  function choose(k: CnRevisionField) {
    resetFile();
    setReplaceId('');
    setSpecIndex('');
    setSpecName('');
    setValue('field', k);
    setValue('value', vn ? '' : current(k));
  }
  const row: DraftRow = {
    data: {
      field,
      value,
      ...(fileEdit
        ? remove
          ? { removeId: replaceId }
          : {
              file: upload.data
                ? { ...upload.data, group, replaceId: replaceId || undefined }
                : undefined,
            }
        : {}),
      ...(specEdit
        ? specIndex !== ''
          ? { specIndex: Number(specIndex) }
          : { specName: specName.trim() }
        : {}),
    },
    before: fileEdit ? (replacement?.name ?? '') : prior,
    after: fileEdit ? (remove ? '' : (upload.data?.name ?? '')) : value,
    label: specEdit
      ? specIndex !== ''
        ? '#' + (Number(specIndex) + 1)
        : specName.trim()
      : undefined,
  };
  const unchanged =
    field === 'unitPriceCny' && isCnQuotePrice(value) && isCnQuotePrice(prior)
      ? priceKey(value) === priceKey(prior)
      : value === prior;
  const duplicate = queued.some(
    ({ data }) =>
      data.field === field &&
      field !== 'productFiles' &&
      (field !== 'productSpec' ||
        (specIndex !== ''
          ? data.specIndex === Number(specIndex)
          : data.specName?.normalize('NFKC').toLowerCase() ===
            specName.trim().normalize('NFKC').toLowerCase())),
  );
  const changed = fileEdit ? !!value : !unchanged;
  const invalid =
    !value ||
    !changed ||
    duplicate ||
    (fileEdit && (remove ? !replacement : !upload.data || upload.data.id !== value)) ||
    (specEdit && ((!specName.trim() && specIndex === '') || value.length > 1000)) ||
    (field === 'unitPriceCny' && !isCnQuotePrice(value)) ||
    (['quantity', 'moq', 'leadTimeDays'].includes(field) && !/^[1-9]\d*$/.test(value));
  const rows = changed ? [...queued, row] : queued;
  const required = [
    ...new Set((rows.length ? rows : [row]).flatMap((r) => CN_RECHECK[r.data.field])),
  ];
  const blocked = !rows.length || (changed && invalid);
  const summary = (items: { field: CnRevisionField }[]) => {
    const files = items.filter((r) => r.field === 'productFiles').length;
    return t('cnRevision.counts', { fields: items.length - files, files });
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
              reason: data.reason,
              checked: data.checked,
              ...rows[0]!.data,
              additional: rows.slice(1).map((r) => r.data),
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
      {info.extraSpecs?.map((spec) => (
        <p key={spec.name}>
          {spec.name} · {spec.value}
        </p>
      ))}
      {info.history.map((h) => (
        <details key={h.version} open={vn && info.version === h.version}>
          <summary className="cursor-pointer text-teal">
            {t('cnRevision.version', { version: h.version - 1 })} → {h.version} ·{' '}
            {t('cnRevision.' + h.field)}
          </summary>
          {h.changes ? (
            <>
              <strong>{summary(h.changes)}</strong>
              {h.changes.map((c, i) => (
                <p key={i}>
                  {t('cnRevision.' + c.field)} {c.label} · {display(c.field, c.before)} →{' '}
                  {display(c.field, c.after)}
                </p>
              ))}
            </>
          ) : (
            <p>
              {display(h.field, h.before)} → {display(h.field, h.after)}
            </p>
          )}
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
              <strong>{summary(rows.map((r) => r.data))}</strong>
              {rows.map((r, i) => (
                <div key={i}>
                  <p className="font-semibold">
                    {t('cnRevision.' + r.data.field)} {r.label}
                  </p>
                  <p className="rounded bg-surface-alt p-2">
                    {display(r.data.field, r.before)} → {display(r.data.field, r.after)}
                  </p>
                </div>
              ))}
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
              {!vn && (
                <>
                  <p role="status" className={rows.length ? 'font-semibold' : 'text-amber-800'}>
                    {rows.length ? summary(rows.map((r) => r.data)) : t('cnRevision.unchanged')}
                  </p>
                  {duplicate && changed && <p role="alert">{t('cnRevision.duplicate')}</p>}
                  {queued.map((item, i) => (
                    <div key={i} className="rounded bg-surface-alt p-2">
                      {t('cnRevision.' + item.data.field)} {item.label} ·{' '}
                      {display(item.data.field, item.before)} →{' '}
                      {display(item.data.field, item.after)}
                      <button
                        type="button"
                        className={action}
                        disabled={!!pending && i === 0 && queued.length > 1}
                        onClick={() => {
                          setQueued(queued.filter((_, index) => index !== i));
                          choose(pending && i === 0 ? pending.field : field);
                        }}
                      >
                        {t('cnRevision.restore')}
                      </button>
                    </div>
                  ))}
                </>
              )}
              {(!pending || queued.length > 0) && (
                <label>
                  {t('cnRevision.field')}
                  <select
                    className={input}
                    value={field}
                    onChange={(e) => {
                      const k = e.target.value as CnRevisionField;
                      choose(k);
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
                      {files
                        .filter(
                          (f) =>
                            !queued.some(
                              (r) => (r.data.removeId ?? r.data.file?.replaceId) === f.id,
                            ),
                        )
                        .map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  {replacement && (
                    <button
                      type="button"
                      className={action}
                      onClick={() => {
                        resetFile();
                        if (!remove) {
                          setRemove(true);
                          setValue('value', replacement.id);
                        }
                      }}
                    >
                      {t(remove ? 'cnRevision.restore' : 'cnRevision.remove')}
                    </button>
                  )}
                  {!remove && (
                    <>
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
                    </>
                  )}
                  {upload.isPending && <p role="status">{t('reviewFiles.loading')}</p>}
                  {upload.data && (
                    <p>
                      {upload.data.name}{' '}
                      <button type="button" className={action} onClick={resetFile}>
                        {t('cnRevision.restore')}
                      </button>
                    </p>
                  )}
                  {upload.isError && <p role="alert">{t('cnFulfillment.invalidFile')}</p>}
                </>
              )}
              {!vn && specEdit && (
                <>
                  <label>
                    {t('cnRevision.specRow')}
                    <select
                      className={input}
                      value={specIndex}
                      onChange={(e) => {
                        const index = e.target.value;
                        setSpecIndex(index);
                        setSpecName('');
                        setValue('checked', []);
                        setValue(
                          'value',
                          index === '' ? '' : (quote.offeredProduct?.values[Number(index)] ?? ''),
                        );
                      }}
                    >
                      <option value="">{t('cnRevision.newSpec')}</option>
                      {quote.offeredProduct?.values.map((v, i) => (
                        <option key={i} value={i}>
                          #{i + 1} · {v}
                        </option>
                      ))}
                    </select>
                  </label>
                  {!specIndex && (
                    <label>
                      {t('cnRevision.specName')}
                      <input
                        className={input}
                        maxLength={120}
                        value={specName}
                        onChange={(e) => {
                          setSpecName(e.target.value);
                          setValue('checked', []);
                        }}
                      />
                    </label>
                  )}
                </>
              )}
              {!vn && field === 'unitPriceCny' && !!quote.tieredPrices?.length && (
                <p>{t('cnRevision.tier')}</p>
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
              {!vn && (
                <button
                  type="button"
                  className={action}
                  disabled={invalid || queued.length >= 89}
                  onClick={() => {
                    setQueued([...queued, row]);
                    choose('productFiles');
                  }}
                >
                  {t('cnRevision.queue')}
                </button>
              )}
              {!vn &&
                required.map((key) => (
                  <label key={key} className="block">
                    <input
                      type="checkbox"
                      checked={checks.includes(key)}
                      disabled={blocked}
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
                disabled={!vn && (blocked || !required.every((k) => checks.includes(k)))}
                onClick={handleSubmit((data) => (vn ? save.mutate(data) : setPreview(data)))}
              >
                {t(vn ? 'cnRevision.ask' : 'cnRevision.compare')}
              </button>
              <button
                type="button"
                className="p-2"
                onClick={() => {
                  setQueued([]);
                  choose(first);
                  setValue('reason', '');
                  setEditing(false);
                }}
              >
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
