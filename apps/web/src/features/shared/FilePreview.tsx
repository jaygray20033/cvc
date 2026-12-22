import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { apiRequest } from '@/lib/api-client';

type Download = { url: string; mime: string; expiresIn: number };

export function FilePreview({
  label,
  endpoint,
  review,
}: {
  label: string;
  endpoint: string;
  review?: { fileId: string; approved?: boolean };
}) {
  const qc = useQueryClient();
  const [viewed, setViewed] = useState(false);
  const approval = useMutation({
    mutationFn: () =>
      apiRequest(endpoint.replace(/\/download$/, '/approve-cn'), {
        method: 'POST',
        body: { fileObjectId: review?.fileId, confirmed: true },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['staff', 'vn-intake'] });
    },
  });
  const { t } = useTranslation();
  const [broken, setBroken] = useState(false);
  const file = useQuery({
    queryKey: ['private-preview', endpoint],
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
  const media = file.data;
  return (
    <figure className="min-w-0 space-y-2 rounded-md border border-line bg-surface p-2 text-xs">
      <figcaption className="break-words font-semibold text-ink">{label}</figcaption>
      {file.isFetching ? (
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
            <a href={media.url} target="_blank" rel="noopener noreferrer">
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
            href={media.url}
            onClick={(event) => {
              if (Date.now() - file.dataUpdatedAt >= (media.expiresIn - 10) * 1000) {
                event.preventDefault();
                retry();
              }
            }}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t('reviewFiles.open')}
          </a>
          {review &&
            (review.approved || approval.isSuccess ? (
              <p className="text-teal">{t('reviewFiles.allowed')}</p>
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
                  onClick={() => approval.mutate()}
                >
                  {t('reviewFiles.allow')}
                </button>
                {approval.isError && <p role="alert">{t('reviewFiles.unavailable')}</p>}
              </div>
            ))}
        </>
      )}
    </figure>
  );
}
