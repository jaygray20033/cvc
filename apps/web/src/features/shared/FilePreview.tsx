import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type MouseEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { apiDownloadBlob, apiRequest } from '@/lib/api-client';

type Download = { url: string; mime: string; expiresIn: number };

export function FilePreview({
  label,
  endpoint,
  review,
}: {
  label: string;
  endpoint: string;
  review?: { fileId: string; approved?: boolean; taskId?: string | null };
}) {
  const qc = useQueryClient();
  const [viewed, setViewed] = useState(false);
  const approval = useMutation({
    mutationFn: (decision: 'SHARED' | 'REVOKED') =>
      apiRequest(endpoint.replace(/\/download$/, '/approve-cn'), {
        method: 'POST',
        body: { fileObjectId: review?.fileId, taskId: review?.taskId, confirmed: true, decision },
      }),
    onSuccess: () => {
      setViewed(false);
      void qc.invalidateQueries({ queryKey: ['staff', 'vn-intake'] });
    },
  });
  const { t } = useTranslation();
  const [broken, setBroken] = useState(false);
  const file = useQuery({
    queryKey: ['private-preview', endpoint, review?.fileId, review?.taskId],
    queryFn: ({ signal }) => apiRequest<Download>(endpoint, { signal }),
    staleTime: 240000,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const retry = () => {
    setBroken(false);
    void file.refetch();
  };
  const ticket = file.data?.url?.startsWith('/api/v1/staff/rfq-content/')
    ? file.data.url
    : undefined;
  const [preview, setPreview] = useState<{ ticket: string; url: string }>();
  const [opening, setOpening] = useState(false);
  const visual = /^(image|video)\//.test(file.data?.mime ?? '');
  useEffect(() => {
    if (!ticket || !visual) return;
    const abort = new AbortController();
    let url: string | undefined;
    void apiDownloadBlob(ticket, abort.signal)
      .then(({ blob }) => {
        if (abort.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setPreview({ ticket, url });
      })
      .catch(() => {
        if (!abort.signal.aborted) setBroken(true);
      });
    return () => {
      abort.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [ticket, visual]);
  const media = ticket
    ? { ...file.data!, url: preview?.ticket === ticket ? preview.url : '#' }
    : file.data;
  const open = async (event: MouseEvent<HTMLAnchorElement>) => {
    if (!ticket) {
      if (file.data && Date.now() - file.dataUpdatedAt >= (file.data.expiresIn - 10) * 1000) {
        event.preventDefault();
        retry();
      }
      return;
    }
    event.preventDefault();
    if (opening) return;
    setOpening(true);
    try {
      const current = await apiRequest<Download>(endpoint);
      if (!current.url.startsWith('/api/v1/staff/rfq-content/')) throw new Error();
      const { blob } = await apiDownloadBlob(current.url);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.rel = 'noopener noreferrer';
      link.target = '_blank';
      if (!/^(image\/|video\/|application\/pdf$)/.test(current.mime)) link.download = label;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      setBroken(true);
    } finally {
      setOpening(false);
    }
  };
  const allowed = approval.isSuccess ? approval.variables === 'SHARED' : review?.approved;
  return (
    <figure className="min-w-0 space-y-2 rounded-md border border-line bg-surface p-2 text-xs">
      <figcaption className="break-words font-semibold text-ink">{label}</figcaption>
      {file.isFetching || (ticket && visual && !broken && preview?.ticket !== ticket) ? (
        <div role="status" className="animate-pulse rounded bg-surface-alt p-3">
          {t('reviewFiles.loading')}
        </div>
      ) : broken || !media?.url || !media.mime || file.isError ? (
        <div role="alert">
          {t('reviewFiles.unavailable')}{' '}
          <button className="font-bold text-teal underline" type="button" onClick={retry}>
            {t('reviewFiles.retry')}
          </button>
        </div>
      ) : (
        <>
          {/^image\/(jpeg|png|webp|gif|avif)$/.test(media.mime) ? (
            <a
              onClick={open}
              href={ticket ? '#' : media.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              <img
                className="h-36 w-full rounded object-contain"
                alt={label}
                src={media.url}
                referrerPolicy="no-referrer"
                onError={() => setBroken(true)}
              />
            </a>
          ) : media.mime.startsWith('video/') ? (
            <video
              className="w-full max-h-64"
              controls
              preload="metadata"
              src={media.url}
              onError={() => setBroken(true)}
            />
          ) : null}
          <a
            className="inline-block font-semibold text-teal underline"
            href={ticket ? '#' : media.url}
            onClick={open}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t('reviewFiles.open')}
          </a>
          {review &&
            (allowed ? (
              <div>
                <p className="text-teal">{t('reviewFiles.allowed')}</p>
                <button
                  type="button"
                  disabled={approval.isPending}
                  className="font-semibold underline"
                  onClick={() => approval.mutate('REVOKED')}
                >
                  {t('reviewFiles.revoke')}
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    checked={viewed}
                    onChange={(e) => setViewed(e.target.checked)}
                  />
                  {t('reviewFiles.checked')}
                </label>
                <button
                  type="button"
                  className="rounded bg-teal p-2 font-semibold text-white disabled:opacity-50"
                  disabled={!viewed || approval.isPending}
                  onClick={() => approval.mutate('SHARED')}
                >
                  {t('reviewFiles.allow')}
                </button>
              </div>
            ))}
          {approval.isError && <p role="alert">{t('reviewFiles.unavailable')}</p>}
        </>
      )}
    </figure>
  );
}
