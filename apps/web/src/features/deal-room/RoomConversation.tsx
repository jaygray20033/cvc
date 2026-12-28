import { uploadLimitBytes } from '@cvc/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';

import { Badge, Button, Card, Input, Notice } from '@/components/ui';
import { buyerApi, type DealRoomMessageItem } from '@/features/buyer/api';
import { useVisibleMessages } from '@/features/shared/use-visible-messages';
import { ApiClientError, apiRequest, uploadToPresignedUrl } from '@/lib/api-client';
import { normalizeUploadImage, uploadPlatformFile } from '@/lib/files-upload';
import { formatDateTime } from '@/lib/format';

import { downloadGuestFile } from './guest-download';

type Page = {
  viewerId: string;
  productName?: string;
  messages: DealRoomMessageItem[];
  nextCursor?: string | null;
  translationConfig?: { autoTranslateEnabled: boolean };
};
type ChatProps = {
  roomId: string;
  accountId?: string;
  connected: boolean;
  guestToken?: string;
  coordinator?: boolean;
  showSupportTemplate?: boolean;
  readonly?: boolean;
  active?: boolean;
};
const maxBodyLength = 2000;
const draftSchema = z.object({ body: z.string().max(maxBodyLength) });
type Draft = z.infer<typeof draftSchema>;
type Outgoing = { body: string; attachmentIds: string[]; clientMessageId: string };
type Attachment = { name: string; fileId: string };

// React renders text nodes. Undo only the single escaping pass made by the chat API.
function plain(text: string) {
  return text
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&');
}

export function RoomConversation({
  roomId,
  accountId,
  connected,
  guestToken,
  coordinator,
  showSupportTemplate = false,
  readonly = false,
  active = true,
}: ChatProps) {
  const { t, i18n } = useTranslation(undefined, guestToken ? { lng: 'zh' } : undefined);
  const locale = guestToken ? 'zh' : i18n.language;
  const instance = useId();
  const base =
    '/api/v1/' + (guestToken ? 'guest/deals/' : 'deal-rooms/') + encodeURIComponent(roomId);
  const options = guestToken
    ? { skipAuth: true, headers: { Authorization: 'Bearer ' + guestToken } }
    : {};
  const post = <T,>(path: string, body?: unknown) =>
    apiRequest<T>(base + path, { ...options, method: 'POST', body, retries: 0 });
  const history = useInfiniteQuery({
    queryKey: ['conversation', roomId, instance, accountId],
    initialPageParam: '',
    queryFn: ({ pageParam, signal }) =>
      apiRequest<Page>(
        base + '/messages?limit=50' + (pageParam ? '&cursor=' + encodeURIComponent(pageParam) : ''),
        { ...options, signal },
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    gcTime: 0,
    refetchInterval: connected ? 60000 : 8000,
    retry: false,
  });
  const current = history.data?.pages[0];
  const messages =
    history.data?.pages
      .slice()
      .reverse()
      .flatMap((page) => page.messages) ?? [];
  const latest = messages.at(-1);
  const log = useRef<HTMLDivElement>(null);
  const nearEnd = useRef(true);
  useEffect(() => {
    if (active && nearEnd.current && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [active, latest?.id]);
  const mark = useMutation({
    mutationFn: async (ids: string[]) => {
      if (guestToken) await post('/messages/' + ids[ids.length - 1] + '/read', {});
      else await buyerApi.markRoomRead(roomId, ids);
    },
    retry: 1,
    onSuccess: () => void history.refetch(),
  });
  useVisibleMessages(log, active && !readonly && history.data, mark.mutate);

  // Keep the unsent draft in this account's in-memory cache when switching order tabs.
  const client = useQueryClient();
  const draftKey = ['chat-draft', accountId, roomId];
  const form = useForm<Draft>({
    resolver: zodResolver(draftSchema),
    defaultValues: { body: accountId ? (client.getQueryData<string>(draftKey) ?? '') : '' },
  });
  const watch = form.watch;
  useEffect(() => {
    if (!accountId) return;
    const subscription = watch(({ body }) =>
      client.setQueryData(['chat-draft', accountId, roomId], body ?? ''),
    );
    return () => subscription.unsubscribe();
  }, [watch, accountId, roomId, client]);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [manual, setManual] = useState('');
  const [target, setTarget] = useState('vi');
  const [failedFile, setFailedFile] = useState<File | null>(null);
  const upload = useMutation({
    mutationFn: async (file: File) => {
      if (!file.size || file.size > uploadLimitBytes(file.type))
        throw new Error('Invalid file size');
      if (!guestToken) return uploadPlatformFile(file, 'general');
      file = await normalizeUploadImage(file);
      const slot = await post<{ fileId: string; uploadUrl: string }>('/files', {
        purpose: 'general',
        mime: file.type,
        sizeBytes: file.size,
      });
      await uploadToPresignedUrl(slot.uploadUrl, file, file.type);
      await post('/files/' + slot.fileId + '/confirm', {});
      return { name: file.name, fileId: slot.fileId };
    },
    onError: (_, file) => setFailedFile(file),
    onSuccess: (file) => {
      setAttachments((old) => [...old, file]);
      setFailedFile(null);
    },
  });
  const download = useMutation({
    mutationFn: async (id: string) => {
      if (guestToken) return downloadGuestFile(base + '/attachments/' + id, guestToken);
      const result = await buyerApi.getRoomAttachmentDownload(roomId, id);
      window.location.assign(result.url);
    },
  });
  const translate = useMutation({
    mutationFn: async ({ id, lang, text }: { id: string; lang: string; text?: string }) => {
      if (text) return buyerApi.saveManualTranslation(id, lang, text);
      if (guestToken) return post('/messages/' + id + '/translate?lang=' + lang);
      return buyerApi.autoTranslateMessage(id, lang);
    },
    onSuccess: () => {
      setEditing(null);
      setManual('');
      void history.refetch();
    },
  });
  const send = useMutation({
    mutationFn: (payload: Outgoing) => post('/messages', payload),
    retry: (attempt, error) =>
      attempt < 2 && error instanceof ApiClientError && (!error.status || error.status >= 500),
    onSuccess: () => {
      nearEnd.current = true;
      form.reset({ body: '' });
      setAttachments([]);
      void history.refetch();
    },
  });
  const draft = form.watch('body');
  const body = draft.trim();
  const submit = form.handleSubmit(({ body }) => {
    if (send.isPending || upload.isPending || failedFile || (!body.trim() && !attachments.length))
      return;
    const attachmentIds = attachments.map((file) => file.fileId);
    const text =
      body.trim() ||
      attachments
        .map((file) => file.name)
        .join(', ')
        .slice(0, 2000);
    const prior = send.variables;
    // Retain the same ID on explicit retry as well as automatic network retries.
    if (send.isError && prior?.body === text && prior.attachmentIds.join() === attachmentIds.join())
      send.mutate(prior);
    else send.mutate({ body: text, attachmentIds, clientMessageId: crypto.randomUUID() });
  });
  if (history.error instanceof ApiClientError && [403, 404].includes(history.error.status))
    return <Notice variant="danger">{t('dealRoom.forbidden')}</Notice>;
  return (
    <Card className="min-w-0 space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <h2 className="font-bold text-ink">
            {current?.productName || t('buyer.dealRoom.chatHeading')}
          </h2>
          <small className="text-muted">
            {t('dealRoom.roomCode')} · {roomId}
          </small>
        </div>
        <Badge tone={connected ? 'teal' : 'orange'}>
          {t(connected ? 'buyer.dealRoom.wsOnline' : 'buyer.dealRoom.wsReconnecting')}
        </Badge>
      </header>
      {current?.translationConfig?.autoTranslateEnabled && !readonly && (
        <p className="text-xs text-muted">{t('buyer.dealRoom.translationHint')}</p>
      )}
      {history.isPending && <p role="status">{t('dealRoom.loading')}</p>}
      {history.error && (
        <Notice variant="warning">
          {t('dealRoom.loadFailed')}{' '}
          <Button size="sm" onClick={() => void history.refetch()}>
            {t('dealRoom.retry')}
          </Button>
        </Notice>
      )}
      {history.hasNextPage && (
        <Button
          size="sm"
          variant="secondary"
          loading={history.isFetchingNextPage}
          onClick={async () => {
            const el = log.current;
            if (!el) return;
            const offset = el.scrollHeight - el.scrollTop;
            await history.fetchNextPage();
            requestAnimationFrame(() => {
              el.scrollTop = el.scrollHeight - offset;
            });
          }}
        >
          {t('dealRoom.earlier')}
        </Button>
      )}
      <div
        ref={log}
        role="log"
        aria-label={t('buyer.dealRoom.chatHeading')}
        onScroll={(event) => {
          const el = event.currentTarget;
          nearEnd.current = el.scrollHeight - el.clientHeight - el.scrollTop < 40;
        }}
        className="min-h-40 max-h-[48vh] space-y-3 overflow-y-auto rounded-lg border border-line bg-surface-alt p-3 [overflow-wrap:anywhere]"
      >
        {current && !messages.length && (
          <p className="p-4 text-center text-sm text-muted">
            {t(guestToken ? 'dealRoom.chatEmpty' : 'buyer.dealRoom.chatEmpty')}
          </p>
        )}
        {messages.map((msg) => {
          const mine = msg.sender?.id === current?.viewerId && !!msg.sender;
          const lang = /\p{Script=Han}/u.test(msg.body) ? 'vi' : 'zh';
          const count = msg.readByOthers ?? 0;
          const translations = msg.translations ?? [];
          const failed = translate.isError && translate.variables?.id === msg.id;
          const code =
            failed && translate.error instanceof ApiClientError ? translate.error.code : '';
          const blocked =
            code === 'CHAT_TRANSLATION_PRIVATE' || code === 'TRANSLATION_QUOTA_EXCEEDED';
          return (
            <article
              key={msg.id}
              data-unread-message={
                !mine && msg.type !== 'SYSTEM' && !msg.isSystem && msg.readByMe === false
                  ? msg.id
                  : undefined
              }
              className={
                'w-fit max-w-[96%] space-y-2 rounded-xl border p-3 text-sm sm:max-w-[88%] ' +
                (mine ? 'ml-auto border-teal/25 bg-mint/60' : 'border-line bg-surface')
              }
            >
              <header className="flex flex-wrap items-center gap-2 text-xs">
                <strong>
                  {msg.sender?.name || (msg.senderRole ? t('roles.' + msg.senderRole) : 'CVC')}
                </strong>
                {msg.senderRole && <Badge tone="gray">{t('roles.' + msg.senderRole)}</Badge>}
                <time dateTime={msg.createdAt} className="text-muted">
                  {formatDateTime(msg.createdAt, locale)}
                </time>
              </header>
              {coordinator && !guestToken && msg.contactWarning && (
                <p className="rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-950">
                  {t('buyer.dealRoom.contactWarning')}
                </p>
              )}
              <div className={translations.length ? 'grid gap-3 md:grid-cols-2' : ''}>
                <div className="min-w-0">
                  {translations.length > 0 && (
                    <small className="font-semibold text-muted">{t('dealRoom.original')}</small>
                  )}
                  <p className="whitespace-pre-wrap">{plain(msg.body)}</p>
                </div>
                {translations.map((tr) => (
                  <div key={tr.lang} className="min-w-0 border-l-2 border-teal/40 pl-3">
                    <small className="font-semibold text-teal">
                      {tr.source === 'auto'
                        ? t('buyer.dealRoom.autoTranslateAction')
                        : t('dealRoom.translation')}{' '}
                      · {tr.lang.toUpperCase()}
                    </small>
                    <p lang={tr.lang} className="whitespace-pre-wrap">
                      {plain(tr.text)}
                    </p>
                  </div>
                ))}
              </div>
              {msg.attachments?.map((file) => (
                <Button
                  key={file.id}
                  size="sm"
                  variant="secondary"
                  onClick={() => download.mutate(file.id)}
                >
                  {t('buyer.dealRoom.downloadAttachment')} {file.mime}
                </Button>
              ))}
              <footer className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                <span>
                  {count
                    ? t('buyer.dealRoom.readByCount', { count })
                    : mine
                      ? t('dealRoom.delivered')
                      : ''}
                </span>
                {!readonly &&
                  current?.translationConfig?.autoTranslateEnabled &&
                  !msg.isSystem &&
                  (!msg.type || msg.type === 'TEXT') &&
                  !!msg.body.trim() &&
                  !blocked &&
                  !translations.some((tr) => tr.lang === lang) && (
                    <button
                      type="button"
                      className="font-semibold text-teal"
                      disabled={translate.isPending}
                      title={t('buyer.dealRoom.translationHint')}
                      onClick={() => translate.mutate({ id: msg.id, lang })}
                    >
                      {translate.isPending &&
                      translate.variables?.id === msg.id &&
                      !translate.variables.text
                        ? t('buyer.dealRoom.translating')
                        : lang === 'zh'
                          ? t('buyer.dealRoom.toZh')
                          : t('buyer.dealRoom.toVi')}
                    </button>
                  )}
                {!readonly && !guestToken && msg.sender && (mine || coordinator) && (
                  <button
                    type="button"
                    className="font-semibold text-teal"
                    onClick={() => {
                      setEditing(editing === msg.id ? null : msg.id);
                      setManual('');
                      setTarget(lang);
                    }}
                  >
                    {t('buyer.dealRoom.translateToggle')}
                  </button>
                )}
              </footer>
              {editing === msg.id && (
                <div className="grid gap-2">
                  <select
                    aria-label={t('buyer.dealRoom.translateToggle')}
                    className="rounded border border-line bg-surface p-2"
                    value={target}
                    onChange={(e) => setTarget(e.target.value)}
                  >
                    {['vi', 'zh', 'en'].map((language) => (
                      <option key={language} value={language}>
                        {new Intl.DisplayNames([language], { type: 'language' }).of(language)}
                      </option>
                    ))}
                  </select>
                  <Input
                    maxLength={4000}
                    placeholder={t('buyer.dealRoom.manualTranslationLabel', { lang: target })}
                    value={manual}
                    onChange={(e) => setManual(e.target.value)}
                  />
                  <Button
                    size="sm"
                    disabled={!manual.trim() || translate.isPending}
                    onClick={() =>
                      translate.mutate({ id: msg.id, lang: target, text: manual.trim() })
                    }
                  >
                    {t('buyer.dealRoom.saveTranslation')}
                  </Button>
                </div>
              )}
              {failed && (
                <Notice variant="danger">
                  {code === 'CHAT_TRANSLATION_PRIVATE'
                    ? t('buyer.dealRoom.privateMessage')
                    : code === 'TRANSLATION_QUOTA_EXCEEDED'
                      ? t('buyer.dealRoom.translationQuota')
                      : t('dealRoom.translateFailed')}{' '}
                  {!blocked && (
                    <Button size="sm" onClick={() => translate.mutate(translate.variables)}>
                      {t('dealRoom.retry')}
                    </Button>
                  )}
                </Notice>
              )}
            </article>
          );
        })}
      </div>
      {download.isError && (
        <Notice variant="danger">
          {t('dealRoom.fileFailed')}{' '}
          <Button size="sm" onClick={() => download.mutate(download.variables)}>
            {t('dealRoom.retry')}
          </Button>
        </Notice>
      )}
      {!readonly && (
        <form onSubmit={submit} className="grid min-w-0 gap-3">
          {showSupportTemplate && !guestToken && !coordinator && (
            <SupportTemplate
              draft={draft}
              disabled={send.isPending || !current}
              onInsert={(text) => {
                form.setValue('body', text, { shouldDirty: true, shouldValidate: true });
                form.setFocus('body');
              }}
            />
          )}
          <label className="grid min-w-0 gap-1 text-sm font-semibold">
            {t('dealRoom.compose')}
            <textarea
              rows={draft.includes('\n') || draft.length > 80 ? 5 : 2}
              maxLength={maxBodyLength}
              {...form.register('body')}
              readOnly={send.isPending}
              placeholder={t('buyer.dealRoom.messagePlaceholder')}
              className="min-w-0 w-full rounded-lg border border-line bg-surface p-3 text-base font-normal focus:border-teal"
            />
          </label>
          {attachments.map((file) => (
            <div key={file.fileId} className="flex min-w-0 items-center gap-2 text-xs">
              <span className="truncate">{file.name}</span>
              <Button
                variant="ghost"
                size="sm"
                disabled={send.isPending}
                onClick={() => setAttachments((files) => files.filter((f) => f !== file))}
              >
                {t('dealRoom.removeFile')}
              </Button>
            </div>
          ))}
          {failedFile && (
            <Notice variant="danger">
              {t('dealRoom.fileFailed')}{' '}
              <Button
                size="sm"
                disabled={upload.isPending}
                onClick={() => upload.mutate(failedFile)}
              >
                {t('dealRoom.retry')}
              </Button>{' '}
              <Button size="sm" variant="secondary" onClick={() => setFailedFile(null)}>
                {t('dealRoom.removeFile')}
              </Button>
            </Notice>
          )}
          {send.isError && <Notice variant="warning">{t('dealRoom.unsent')}</Notice>}
          {(send.isPaused || upload.isPaused) && <p role="status">{t('dealRoom.waiting')}</p>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="min-w-0 cursor-pointer rounded-md border border-dashed border-teal/50 px-3 py-2 text-xs font-semibold text-teal focus-within:ring-2">
              {upload.isPending ? t('dealRoom.loading') : t('buyer.dealRoom.attachButton')}
              <input
                className="sr-only"
                type="file"
                aria-label={t('dealRoom.fileHint')}
                accept="image/jpeg,image/png,image/webp,application/pdf,video/mp4,video/webm"
                disabled={
                  upload.isPending || send.isPending || !!failedFile || attachments.length >= 10
                }
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) upload.mutate(file);
                  event.target.value = '';
                }}
              />
            </label>
            <Button
              type="submit"
              loading={send.isPending}
              disabled={
                !current ||
                (!body && !attachments.length) ||
                !!failedFile ||
                upload.isPending ||
                send.isPending
              }
              iconRight="arrow"
            >
              {t(
                send.isError
                  ? 'dealRoom.retry'
                  : guestToken
                    ? 'dealRoom.sendGuest'
                    : 'buyer.dealRoom.sendAction',
              )}
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}

function SupportTemplate({
  draft,
  disabled,
  onInsert,
}: {
  draft: string;
  disabled: boolean;
  onInsert: (text: string) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const id = useId();
  const vi = t('dealRoom.assistance.message', { lng: 'vi' });
  const zh = t('dealRoom.assistance.message', { lng: 'zh' });
  const prefix = draft && !draft.endsWith('\n') ? draft + '\n' : draft;
  const both = vi + '\n' + zh;
  const options = [
    { label: t('dealRoom.assistance.both'), text: both },
    { label: t('dealRoom.assistance.vi'), text: vi },
    { label: t('dealRoom.assistance.zh'), text: zh },
  ];
  const fits = (text: string) => prefix.length + text.length <= maxBodyLength;
  return (
    <div className="min-w-0">
      <Button
        type="button"
        size="sm"
        variant="soft"
        icon="message"
        aria-expanded={open}
        aria-controls={id}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
      >
        {t('dealRoom.assistance.template')}
      </Button>
      {open && (
        <div
          id={id}
          className="mt-2 space-y-2 rounded-lg border border-line bg-surface-alt p-3 text-sm"
        >
          <p lang="vi">{vi}</p>
          <p lang="zh" className="border-t border-line pt-2">
            {zh}
          </p>
          <p className="text-xs text-muted">{t('dealRoom.assistance.hint')}</p>
          <div className="flex flex-wrap gap-2">
            {options.map(({ label, text }) => (
              <Button
                key={label}
                type="button"
                variant="secondary"
                size="sm"
                icon="plus"
                disabled={disabled || !fits(text)}
                onClick={() => {
                  setOpen(false);
                  onInsert(prefix + text);
                }}
              >
                {label}
              </Button>
            ))}
          </div>
          {!fits(both) && (
            <p role="status" className="text-xs text-danger">
              {t('dealRoom.assistance.limit', { max: maxBodyLength })}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
