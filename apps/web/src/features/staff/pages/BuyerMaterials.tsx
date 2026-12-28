import { cnProductLimit } from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { FilePreview } from '@/features/shared/FilePreview';
import { apiRequest } from '@/lib/api-client';
import { uploadPlatformFile } from '@/lib/files-upload';

export type Material = {
  id: string;
  group: string;
  decision: 'SHARED' | 'INTERNAL' | 'REVOKED' | 'PENDING';
  sequence: number;
};
const fields = ['contact', 'cost', 'source', 'identity', 'internal'] as const;
const button = 'rounded-md border border-line p-2 disabled:opacity-50';
export function BuyerMaterials({
  files,
  path,
  changedId,
  changedIds,
}: {
  files: Material[];
  path: string;
  changedId?: string;
  changedIds?: string[];
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [uploads] = useState(() => new WeakMap<File, string>());
  async function upload(file: File) {
    const id = uploads.get(file) ?? (await uploadPlatformFile(file, 'general')).fileId;
    uploads.set(file, id);
    for (let n = 0; n < 20; n++) {
      const result = await apiRequest<{ scanStatus: string }>(
        '/api/v1/files/' + encodeURIComponent(id),
      );
      if (result.scanStatus === 'CLEAN') return id;
      if (!['NOT_SCANNED', 'PENDING'].includes(result.scanStatus)) break;
      await new Promise((resolve) => setTimeout(resolve, 750));
    }
    throw new Error(t('buyer.rfq.checkUpload'));
  }

  const save = useMutation({
    mutationKey: ['buyer-material'],
    mutationFn: async (input: File | { id: string; body: object }) => {
      if (input instanceof File && input.size > cnProductLimit(input.type))
        throw new Error(t('material.limits'));
      const { id, body } =
        input instanceof File
          ? { id: await upload(input), body: { sequence: 0, decision: 'PENDING' } }
          : input;
      await apiRequest(path + encodeURIComponent(id) + '/review', { method: 'POST', body });
    },
    onSettled: () => client.invalidateQueries({ queryKey: ['staff', 'proposal-candidates'] }),
  });
  const count = files.filter((f) => f.decision === 'SHARED').length;
  return (
    <fieldset className="space-y-2 text-sm" disabled={save.isPending}>
      <legend className="font-semibold">{t('material.title', { count })}</legend>
      <label>
        {t('material.limits')}
        <input
          className="block max-w-full"
          type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf,video/mp4,video/webm"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) save.mutate(file);
          }}
        />
      </label>
      {files.map((file, index) => (
        <Review
          key={file.id + file.sequence + file.decision}
          changed={changedId === file.id || !!changedIds?.includes(file.id)}
          label={t('material.file', { index: index + 1 })}
          endpoint={path + encodeURIComponent(file.id) + '/download'}
          file={file}
          full={count >= 12}
          decide={(body) =>
            save.mutate({ id: file.id, body: { sequence: file.sequence, ...body } })
          }
        />
      ))}
      {save.isError && (
        <p role="alert">
          {t('reviewFiles.decisionFailed')}{' '}
          <button type="button" onClick={() => save.mutate(save.variables)}>
            {t('reviewFiles.retry')}
          </button>
        </p>
      )}
    </fieldset>
  );
}
function Review({
  changed,
  file,
  label,
  endpoint,
  full,
  decide,
}: {
  changed: boolean;
  file: Material;
  label: string;
  endpoint: string;
  full: boolean;
  decide: (body: object) => void;
}) {
  const { t } = useTranslation();
  const [proof, setProof] = useState<string>();
  const [checks, setChecks] = useState<Record<string, boolean>>({});
  return (
    <div id={'review-material-' + file.id} className="space-y-2 rounded-md border border-line p-3">
      {changed && (
        <strong className="text-teal">
          {t('cnRevision.changedFile')} · {label}
        </strong>
      )}
      <FilePreview label={label} endpoint={endpoint} onInspection={setProof} />
      {file.decision === 'PENDING' ? (
        <>
          <p>{t('material.inspect')}</p>
          {fields.map((field) => (
            <label className="block" key={field}>
              <input
                type="checkbox"
                disabled={!proof}
                checked={!!checks[field]}
                onChange={(e) => setChecks({ ...checks, [field]: e.target.checked })}
              />{' '}
              {t('material.' + field)}
            </label>
          ))}
          <button
            className={button}
            type="button"
            disabled={full || !proof || !fields.every((f) => checks[f])}
            onClick={() => decide({ decision: 'SHARED', checks, proof })}
          >
            {t('material.share')}
          </button>
          <button className={button} type="button" onClick={() => decide({ decision: 'INTERNAL' })}>
            {t('reviewFiles.keep')}
          </button>
        </>
      ) : (
        <p>
          {t(file.decision === 'SHARED' ? 'material.allowed' : 'reviewFiles.internal')}{' '}
          <button type="button" className={button} onClick={() => decide({ decision: 'PENDING' })}>
            {t('reviewFiles.again')}
          </button>
        </p>
      )}
    </div>
  );
}

type HistoryRow = {
  fileId: string;
  revisionId: string;
  sequence: number;
  decision: string;
  target: string;
  attachment: {
    revision: {
      version: number;
      kind: string;
      proposal: { optionLabel: string; mediaFileIds: string[] | null } | null;
    };
  };
};
export function SharedMaterials({ base, userId }: { base: string; userId: string }) {
  const client = useQueryClient();
  const { t } = useTranslation();
  const history = useQuery({
    queryKey: ['publication-files', base, userId],
    queryFn: ({ signal }) => apiRequest<HistoryRow[]>(base + '/file-reviews', { signal }),
    gcTime: 0,
  });
  const revoke = useMutation({
    mutationFn: (row: HistoryRow) =>
      apiRequest(
        base +
          '/revisions/' +
          encodeURIComponent(row.revisionId) +
          '/files/' +
          encodeURIComponent(row.fileId) +
          '/revoke',
        { method: 'POST', body: { target: 'BUYER', confirmed: true } },
      ),
    onSuccess: async () => {
      await Promise.all([
        history.refetch(),
        client.invalidateQueries({ queryKey: ['staff', 'proposal-candidates'] }),
        client.invalidateQueries({ queryKey: ['staff', 'sent-options', base, userId] }),
      ]);
    },
  });
  if (history.isLoading) return <p>{t('reviewFiles.loading')}</p>;
  if (history.isError)
    return (
      <button type="button" onClick={() => void history.refetch()}>
        {t('reviewFiles.retry')}
      </button>
    );
  const latest = new Map<string, HistoryRow>();
  for (const row of history.data ?? []) {
    if (row.target !== 'BUYER' || row.attachment.revision.kind !== 'PUBLICATION') continue;
    const key = row.revisionId + ':' + row.fileId;
    if ((latest.get(key)?.sequence ?? 0) < row.sequence) latest.set(key, row);
  }
  return (
    <div className="space-y-2 text-sm">
      {Array.from(latest, ([key, row]) => {
        const { version, proposal } = row.attachment.revision;
        const index = proposal?.mediaFileIds?.indexOf(row.fileId) ?? -1;
        if (index < 0 || row.decision !== 'SHARED') return null;
        return (
          <div key={key} className="flex flex-wrap items-center gap-2">
            {proposal?.optionLabel} · v{version} · {t('material.file', { index: index + 1 })}
            <button
              type="button"
              className={button}
              disabled={revoke.isPending}
              onClick={() => {
                if (window.confirm(t('material.confirm'))) revoke.mutate(row);
              }}
            >
              {t('material.revoke')}
            </button>
          </div>
        );
      })}
      {revoke.isError && <p role="alert">{t('reviewFiles.decisionFailed')}</p>}
    </div>
  );
}
