import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type MouseEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { apiDownloadBlob, apiRequest } from '@/lib/api-client';

type Download = { url: string; mime: string; expiresIn: number };

export function FilePreview({
  label,
  endpoint,
  review,
  onInspection,
  downloadable = false,
  expandMedia = false,
}: {
  label: string;
  endpoint: string;
  onInspection?: (value: string | undefined) => void;
  downloadable?: boolean;
  expandMedia?: boolean;
  review?: {
    onDecision?: (version: { previous: string; current: string }) => void;
    fileId: string;
    approved?: boolean;
    internalOnly?: boolean;
    taskId?: string | null;
  };
}) {
  const qc = useQueryClient();
  const [viewed, setViewed] = useState(false);
  const [proof, setProof] = useState<string>();
  useEffect(() => {
    onInspection?.(proof);
  }, [onInspection, proof]);
  const dialog = useRef<HTMLDialogElement>(null);
  const [large, setLarge] = useState<{ url: string; proof: string; video: boolean }>();
  const [zoom, setZoom] = useState(1);
  const clear = () => {
    setViewed(false);
    setProof(undefined);
  };
  const fail = () => {
    clear();
    setBroken(true);
  };
  useEffect(() => {
    if (!large) return;
    const node = dialog.current!;
    const y = window.scrollY;
    const trigger = document.activeElement;
    node.showModal();
    return () => {
      node.close();
      URL.revokeObjectURL(large.url);
      if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true });
      window.scrollTo(0, y);
    };
  }, [large]);
  const approval = useMutation({
    mutationFn: (decision: 'SHARED' | 'REVOKED' | 'INTERNAL') =>
      apiRequest<{ version?: { previous: string; current: string } }>(
        endpoint.replace(/\/download$/, '/approve-cn'),
        {
          method: 'POST',
          body: {
            fileObjectId: review?.fileId,
            taskId: review?.taskId,
            confirmed: true,
            decision,
            proof: decision === 'SHARED' ? proof : undefined,
          },
        },
      ),
    onError: clear,
    onSuccess: (res) => {
      if (res.version) review?.onDecision?.(res.version);
      clear();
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
    clear();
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
  const open = async (
    event:
      MouseEvent<HTMLAnchorElement | HTMLButtonElement> | React.SyntheticEvent<HTMLVideoElement>,
    download = false,
  ) => {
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
      clear();
      const current = await apiRequest<Download>(
        review || onInspection ? endpoint + '?inspect=' + (review?.taskId ?? 'original') : endpoint,
      );
      if (!current.url.startsWith('/api/v1/staff/rfq-content/')) throw new Error();
      const { blob } = await apiDownloadBlob(current.url);
      if (
        (review || onInspection || expandMedia) &&
        current.mime === 'application/pdf' &&
        !(await blob.slice(0, 1024).text()).includes('%PDF-')
      )
        throw new Error();
      const url = URL.createObjectURL(blob);
      const receipt = current.url.split('/').pop()!;
      if ((review || onInspection || expandMedia) && /^(image|video)\//.test(current.mime)) {
        setZoom(1);
        setLarge({ url, proof: receipt, video: current.mime.startsWith('video/') });
        return;
      }
      const link = document.createElement('a');
      link.href = url;
      link.rel = 'noopener noreferrer';
      link.target = '_blank';
      if (download)
        link.download = label.replace(/[^\p{L}\d -]/gu, '_') + '.' + current.mime.split('/')[1];
      else if (!/^(image\/|video\/|application\/pdf$)/.test(current.mime)) link.download = label;
      link.click();
      if (review || onInspection) setProof(receipt);
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      fail();
    } finally {
      setOpening(false);
    }
  };
  const internal = approval.isSuccess ? approval.variables === 'INTERNAL' : review?.internalOnly;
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
                onError={fail}
              />
            </a>
          ) : media.mime.startsWith('video/') ? (
            <video
              className="w-full max-h-64"
              controls
              onPlay={
                review || onInspection
                  ? (event) => {
                      event.currentTarget.pause();
                      void open(event);
                    }
                  : undefined
              }
              preload="metadata"
              src={media.url}
              onError={fail}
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
          {ticket && downloadable && (
            <button
              type="button"
              disabled={opening}
              className="ml-3 font-semibold text-teal underline disabled:opacity-50"
              onClick={(event) => void open(event, true)}
            >
              {t('common.download')}
            </button>
          )}
        </>
      )}
      {large && (
        <dialog
          ref={dialog}
          onKeyDown={(event) => {
            if (event.key === 'Escape') event.stopPropagation();
          }}
          aria-label={label}
          onClose={() => setLarge(undefined)}
          className="m-auto max-h-[95dvh] w-[95vw] max-w-5xl rounded-xl bg-surface p-3 text-ink backdrop:bg-black/70"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
            <strong>{label}</strong>
            {!large.video && (
              <div className="flex gap-2">
                <button
                  type="button"
                  aria-label={t('reviewFiles.zoomOut')}
                  className="size-10 rounded border"
                  disabled={zoom === 1}
                  onClick={() => setZoom(zoom - 1)}
                >
                  −
                </button>
                <button
                  type="button"
                  aria-label={t('reviewFiles.zoomIn')}
                  className="size-10 rounded border"
                  disabled={zoom === 4}
                  onClick={() => setZoom(zoom + 1)}
                >
                  +
                </button>
              </div>
            )}
            <button
              type="button"
              className="rounded bg-teal p-3 text-white"
              onClick={() => dialog.current?.close()}
            >
              {t('reviewFiles.closePreview')}
            </button>
          </div>
          <div className="max-h-[75dvh] overflow-auto">
            {large.video ? (
              <video
                controls
                className="max-h-[70dvh] w-full"
                src={large.url}
                onPlaying={() => setProof(large.proof)}
                onError={() => {
                  fail();
                  setLarge(undefined);
                }}
              />
            ) : (
              <img
                alt={label}
                src={large.url}
                style={{ width: zoom * 100 + '%', maxHeight: zoom === 1 ? '70dvh' : undefined }}
                className="max-w-none object-contain"
                onLoad={() => setProof(large.proof)}
                onError={() => {
                  fail();
                  setLarge(undefined);
                }}
              />
            )}
          </div>
        </dialog>
      )}
      {review && (broken || file.isError || (!media?.url && !file.isFetching)) && (
        <div>
          {t('reviewFiles.replaceHint')}{' '}
          <button
            type="button"
            className="font-semibold text-teal underline"
            disabled={approval.isPending}
            onClick={() => {
              const focus = () => document.getElementById('vn-replacement-upload')?.focus();
              if (internal) focus();
              else approval.mutate('INTERNAL', { onSuccess: focus });
            }}
          >
            {t('reviewFiles.replaceFile')}
          </button>
        </div>
      )}
      {review &&
        (allowed || internal ? (
          <div>
            <p className="text-teal">
              {t(internal ? 'reviewFiles.internal' : 'reviewFiles.allowed')}
            </p>
            <button
              type="button"
              disabled={approval.isPending}
              className="font-semibold underline"
              onClick={() => approval.mutate('REVOKED')}
            >
              {t('reviewFiles.again')}
              {allowed ? ' · ' + t('reviewFiles.revoke') : ''}
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            <p>{t('reviewFiles.inspect')}</p>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                disabled={!proof || broken || approval.isPending}
                checked={viewed}
                onChange={(e) => setViewed(e.target.checked)}
              />
              {t('reviewFiles.checked')}
            </label>
            <button
              type="button"
              className="rounded bg-teal p-2 font-semibold text-white disabled:opacity-50"
              disabled={!proof || broken || !viewed || approval.isPending}
              onClick={() => approval.mutate('SHARED')}
            >
              {t('reviewFiles.allow')}
            </button>
          </div>
        ))}
      {review && !internal && (
        <button
          type="button"
          className="rounded border border-line p-2 font-semibold"
          disabled={approval.isPending}
          onClick={() => approval.mutate('INTERNAL')}
        >
          {t('reviewFiles.keep')}
        </button>
      )}
      {approval.isError && <p role="alert">{t('reviewFiles.decisionFailed')}</p>}
    </figure>
  );
}
