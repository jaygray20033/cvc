import { hasSupplementDetail, SUPPLEMENT_GROUPS, type SupplementGroup } from '@cvc/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';

import { FilePreview } from '@/features/shared/FilePreview';
import { ApiClientError, apiRequest } from '@/lib/api-client';

type Issue = { code: string; group: SupplementGroup; replied: boolean; corrected: boolean };
type EditRequest = { onEdit?: (issue: Issue, body: string) => void; editBlocked?: boolean };
type Message = {
  issue?: Issue | null;
  id: string;
  speaker: string;
  threadName: string;
  threadTeam: string;
  body: string;
  occurredAt: string;
  seenAt: string | null;
  attachments: (string | null)[];
};
type Thread = {
  canRequest?: boolean;
  side: string;
  canSend: boolean;
  messages: Message[];
  files: { id: string; kind: string }[];
};
const root = (task: string) => '/api/v1/staff/sourcing-thread/' + encodeURIComponent(task);
export function useThread(task: string | undefined) {
  return useQuery({
    queryKey: ['staff-thread', task],
    queryFn: ({ signal }) => apiRequest<Thread>(root(task!), { signal }),
    enabled: !!task,
    retry: false,
    refetchInterval: (query) =>
      query.state.error instanceof ApiClientError && query.state.error.status === 403
        ? false
        : 10000,
  });
}
const unread = (data: Thread) => data.messages.filter((m) => !m.seenAt && m.speaker !== data.side);
export const openIssues = (data?: Thread) =>
  data?.messages.filter((m) => m.issue && (!m.issue.corrected || !m.issue.replied)) ?? [];
export function ThreadCount({ task }: { task: string }) {
  const { data, error } = useThread(task);
  const { t } = useTranslation();
  const count = error ? 0 : openIssues(data).length;
  return (
    <>
      {data && !error ? unread(data).length : 0}
      {count > 0 && <span className="ml-2 text-warning">{t('thread.open', { count })}</span>}
    </>
  );
}
function Line({
  m,
  url,
  own,
  download,
  files,
  refresh,
  onEdit,
  editBlocked,
}: EditRequest & {
  m: Message;
  url: string;
  own: boolean;
  download: string;
  files: Thread['files'];
  refresh: () => void;
}) {
  const { t, i18n } = useTranslation();
  const ref = useRef<HTMLLIElement>(null);
  const path = url + '/' + m.id;
  const translate = useMutation({
    mutationFn: () =>
      apiRequest<{ translation: string }>(path + '/translate', { method: 'POST', body: {} }),
  });
  useEffect(() => {
    if (own || m.seenAt || !ref.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting) && document.visibilityState === 'visible') {
        observer.disconnect();
        void apiRequest(path + '/seen', { method: 'POST', body: {} })
          .then(refresh)
          .catch(() => undefined);
      }
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [path, own, m.seenAt, refresh]);
  return (
    <li
      id={'msg-' + m.id}
      ref={ref}
      tabIndex={-1}
      className={
        'scroll-mt-32 max-w-[94%] rounded-xl p-3 text-sm [overflow-wrap:anywhere] focus:ring-2 focus:ring-teal ' +
        (own ? 'ml-auto bg-teal/10' : 'bg-surface-alt')
      }
    >
      <div className="flex flex-wrap justify-between gap-2 text-xs text-muted">
        <strong>
          {m.speaker} · {m.threadName} {m.threadTeam !== m.speaker && ' · ' + m.threadTeam}
        </strong>
        <time>{new Date(m.occurredAt).toLocaleString(i18n.language)}</time>
      </div>
      {m.issue && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-line bg-surface p-2">
          <strong className="text-teal">
            {m.issue.code} · {t('thread.' + m.issue.group)}
          </strong>
          <span>{t(m.issue.corrected && m.issue.replied ? 'thread.done' : 'thread.pending')}</span>
          {onEdit && (!m.issue.corrected || !m.issue.replied) && (
            <button
              type="button"
              className="rounded-md border border-teal px-3 py-2 text-teal disabled:opacity-60"
              disabled={editBlocked}
              onClick={() => m.issue && onEdit(m.issue, m.body)}
            >
              {t(editBlocked ? 'thread.busy' : 'thread.edit')}
            </button>
          )}
        </div>
      )}
      <p className="my-2 whitespace-pre-wrap">{m.body}</p>
      {m.attachments.map((id, i) =>
        id ? (
          <FilePreview
            key={id}
            label={t('thread.file') + ' ' + (files.findIndex((f) => f.id === id) + 1)}
            endpoint={download + encodeURIComponent(id) + '/download'}
          />
        ) : (
          <span key={i}>{t('thread.revoked')}</span>
        ),
      )}
      {translate.data ? (
        <p className="border-t border-line pt-2 whitespace-pre-wrap text-teal">
          {translate.data.translation}
        </p>
      ) : (
        <button
          type="button"
          className="py-2 font-semibold text-teal"
          disabled={translate.isPending}
          onClick={() => translate.mutate()}
        >
          {t(translate.isError ? 'thread.translateError' : 'thread.translate')}
        </button>
      )}
    </li>
  );
}

export function StaffThread({
  task,
  request,
  active = true,
  onEdit,
  editBlocked,
}: EditRequest & {
  task: string;
  request?: string;
  active?: boolean;
}) {
  const { t } = useTranslation();
  const location = useLocation();
  const { data, error, refetch } = useThread(task);
  const [showFiles, setShowFiles] = useState(false);
  const [group, changeGroup] = useState<SupplementGroup | ''>('');
  const [body, setBody] = useState('');
  const [attachments, select] = useState<string[]>([]);
  const key = useRef('');
  const url = root(task);
  const send = useMutation({
    mutationFn: () => {
      key.current ||= crypto.randomUUID();
      return apiRequest<{ id: string }>(url, {
        method: 'POST',
        body: {
          body: body.trim(),
          attachments,
          clientKey: key.current,
          ...(group ? { group } : {}),
        },
      });
    },
    onSuccess: async (result) => {
      changeGroup('');
      setBody('');
      select([]);
      key.current = '';
      await refetch();
      requestAnimationFrame(() => document.getElementById('msg-' + result.id)?.focus());
    },
  });
  const query = new URLSearchParams(location.search);
  const target = query.get('thread') === task ? query.get('messageId') : null;
  const pending = data ? unread(data) : [];
  const moved = useRef('');
  useEffect(() => {
    if (!active || !data || moved.current === location.key) return;
    const id = target || unread(data)[0]?.id;
    if (!id) return;
    const el = document.getElementById('msg-' + id);
    if (el) {
      el.focus();
      el.scrollIntoView?.({ block: 'center' });
      moved.current = location.key;
    }
  }, [active, data, target, location.key]);
  if (!active) return null;
  if (error)
    return (
      <div role="alert">
        {error instanceof ApiClientError && error.status === 403 ? (
          t('thread.denied')
        ) : (
          <button type="button" onClick={() => void refetch()}>
            {t('thread.retry')}
          </button>
        )}
      </div>
    );
  if (!data) return <div className="h-16 animate-pulse bg-surface-alt" aria-busy="true" />;
  const download =
    '/api/v1/staff/' +
    (request
      ? 'vn-intake/' + encodeURIComponent(request)
      : 'cn-sourcing/' + encodeURIComponent(task)) +
    '/attachments/';
  return (
    <div className="space-y-3 text-sm" data-testid="staff-thread">
      <button
        type="button"
        disabled={!pending.length}
        className="font-bold text-teal"
        onClick={() => document.getElementById('msg-' + pending[0]?.id)?.focus()}
      >
        {t('thread.title')} ({pending.length})
      </button>
      {openIssues(data).length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line p-2">
          <strong>{t('thread.open', { count: openIssues(data).length })}</strong>
          {openIssues(data).map((m) => (
            <button
              type="button"
              key={m.id}
              className="rounded-md bg-teal/10 px-2 py-1.5 font-semibold text-teal"
              onClick={() => document.getElementById('msg-' + m.id)?.focus()}
            >
              {m.issue?.code}
            </button>
          ))}
        </div>
      )}
      {data.messages.length ? (
        <ol className="max-h-96 space-y-3 overflow-y-auto p-1">
          {data.messages.map((m) => (
            <Line
              key={m.id}
              m={m}
              own={m.speaker === data.side}
              files={data.files}
              url={url}
              download={download}
              refresh={refetch}
              onEdit={onEdit}
              editBlocked={editBlocked}
            />
          ))}
        </ol>
      ) : (
        <p>{t('vnIntake.noMessages')}</p>
      )}
      {data.canSend ? (
        <fieldset disabled={send.isPending} className="min-w-0 space-y-2">
          {data.canRequest && (
            <label className="block font-semibold">
              {t('thread.kind')}
              <select
                className="mt-1 w-full rounded-lg border border-line bg-surface p-2 font-normal"
                value={group}
                onChange={(e) => {
                  key.current = '';
                  changeGroup(SUPPLEMENT_GROUPS.find((g) => g === e.target.value) ?? '');
                }}
              >
                <option value="">{t('thread.normal')}</option>
                {SUPPLEMENT_GROUPS.map((g) => (
                  <option key={g} value={g}>
                    {t('thread.request')} · {t('thread.' + g)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {group && <p className="text-xs text-muted">{t('thread.detail')}</p>}
          <textarea
            aria-label={t('thread.title')}
            maxLength={2000}
            value={body}
            onChange={(e) => {
              setBody(e.target.value);
              key.current = '';
            }}
            placeholder={t('thread.hint')}
            className="w-full rounded-lg border border-line bg-surface p-3"
          />
          {data.files.length > 0 && (
            <details onToggle={(e) => setShowFiles(e.currentTarget.open)}>
              <summary className="cursor-pointer text-teal">
                {t('thread.attach')} ({attachments.length}/10)
              </summary>
              {showFiles &&
                data.files.map((f, i) => (
                  <div key={f.id} className="flex flex-wrap items-center gap-2 py-1">
                    <input
                      type="checkbox"
                      aria-label={t('thread.file') + ' ' + (i + 1)}
                      checked={attachments.includes(f.id)}
                      disabled={!attachments.includes(f.id) && attachments.length >= 10}
                      onChange={(e) => {
                        key.current = '';
                        select(
                          e.target.checked
                            ? [...attachments, f.id]
                            : attachments.filter((a) => a !== f.id),
                        );
                      }}
                    />
                    <FilePreview
                      label={f.kind + ' ' + (i + 1)}
                      endpoint={download + encodeURIComponent(f.id) + '/download'}
                    />
                  </div>
                ))}
            </details>
          )}
          {attachments.some((id) => !data.files.some((f) => f.id === id)) && (
            <button
              type="button"
              onClick={() => {
                key.current = '';
                select([]);
              }}
            >
              {t('thread.clear')}
            </button>
          )}
          {send.error && <p role="alert">{t('thread.failed')}</p>}
          <button
            type="button"
            className="rounded-lg bg-teal px-4 py-2 text-white disabled:opacity-50"
            disabled={
              !body.trim() ||
              send.isPending ||
              (!!group && (!data.canRequest || !hasSupplementDetail(body)))
            }
            onClick={() => send.mutate()}
          >
            {t(send.error ? 'thread.retry' : group ? 'thread.request' : 'thread.send')}
          </button>
        </fieldset>
      ) : (
        <p>{t('thread.wait')}</p>
      )}
    </div>
  );
}
