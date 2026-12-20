import { Role } from '@cvc/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';

import { Icon } from '@/components/icons/Icon';
import { Badge, Button } from '@/components/ui';
import { inboxApi, type StorefrontConversation } from '@/features/shared/inbox-api';
import { ApiClientError } from '@/lib/api-client';
import { formatDateTime } from '@/lib/format';

import { roleMessagesPath } from './role-nav';

export function StorefrontMessages({ userId, role }: { userId: string; role: Role | null }) {
  const { t } = useTranslation();
  const { key } = useLocation();
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const summary = useQuery({
    queryKey: ['shared', 'message-counts', userId, role],
    queryFn: ({ signal }) => inboxApi.unreadSummary(signal),
    gcTime: 0,
    refetchInterval: 30000,
    retry: false,
  });
  useEffect(() => setOpen(false), [key]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  const denied =
    summary.error instanceof ApiClientError && [401, 403].includes(summary.error.status);
  const counts = denied ? undefined : summary.data;
  const total = counts?.unreadCount ?? 0;
  const title = t('nav.inboxTitle');
  return (
    <div
      ref={root}
      className="relative"
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
          setOpen(false);
      }}
    >
      <button
        type="button"
        ref={trigger}
        data-testid="storefront-messages"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={counts ? t('nav.inboxUnread', { count: total }) : title}
        title={title}
        onClick={() => {
          if (!open && !denied) void summary.refetch();
          setOpen(!open);
        }}
        className="relative inline-flex h-9 w-9 items-center justify-center rounded-md text-ink transition hover:bg-mint hover:text-teal focus-visible:ring-2 focus-visible:ring-teal aria-expanded:bg-mint aria-expanded:text-teal"
      >
        <Icon name="message" size={22} />
        {total > 0 && (
          <span
            aria-hidden="true"
            data-testid="storefront-messages-count"
            className="absolute -right-1 -top-1 inline-flex min-w-[18px] justify-center rounded-full bg-danger px-1 py-0.5 text-[10px] font-extrabold leading-none text-white ring-2 ring-surface"
          >
            {total > 99 ? '99+' : total}
          </span>
        )}
      </button>
      {open && (
        <section
          id={id}
          aria-label={title}
          className="fixed inset-x-3 top-[62px] z-40 max-h-[calc(100dvh-88px)] overflow-y-auto overscroll-contain rounded-xl border border-line bg-surface p-2 text-sm shadow-elevated sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96"
        >
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <h2 className="font-bold">{title}</h2>
            {counts && total === 0 && (
              <span className="text-xs text-muted">{t('nav.inboxCaughtUp')}</span>
            )}
          </div>
          {summary.isPending && (
            <p role="status" className="px-3 py-2 text-xs text-muted">
              {t('dealRoom.loading')}
            </p>
          )}
          {summary.isError && (
            <div role="alert" className="space-y-2 px-3 py-2 text-xs text-danger">
              <p>{t(denied ? 'nav.inboxDenied' : 'nav.inboxFailed')}</p>
              {!denied && (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={summary.isFetching}
                  onClick={() => void summary.refetch()}
                >
                  {t('dealRoom.retry')}
                </Button>
              )}
            </div>
          )}
          {!denied && <ConversationList userId={userId} role={role} close={() => setOpen(false)} />}
        </section>
      )}
    </div>
  );
}

function ConversationList({
  userId,
  role,
  close,
}: {
  userId: string;
  role: Role | null;
  close: () => void;
}) {
  const { t, i18n } = useTranslation();
  const query = useInfiniteQuery({
    queryKey: ['shared', 'conversations', userId, role],
    queryFn: ({ pageParam, signal }) => inboxApi.conversations(pageParam, signal),
    initialPageParam: 1,
    getNextPageParam: (last, pages) => (last.hasMore ? pages.length + 1 : undefined),
    gcTime: 0,
    retry: false,
  });
  if (query.isPending)
    return (
      <p role="status" className="px-3 py-2 text-muted">
        {t('dealRoom.loading')}
      </p>
    );
  if (query.error instanceof ApiClientError && [401, 403].includes(query.error.status))
    return (
      <p role="alert" className="px-3 py-2 text-danger">
        {t('nav.inboxDenied')}
      </p>
    );

  const threads = new Map<string, StorefrontConversation>();
  for (const page of query.data?.pages ?? []) {
    for (const item of page.items) {
      if (item.channel === 'deal' && role !== Role.Buyer) continue;
      const to =
        item.channel === 'deal'
          ? '/app/buyer/orders/' + encodeURIComponent(item.orderId) + '?tab=deal'
          : roleMessagesPath(role) + '?ticketId=' + encodeURIComponent(item.ticketId);
      if (!threads.has(to)) threads.set(to, item);
    }
  }
  const senders = {
    self: t('nav.inboxSelf'),
    supplier: t('nav.inboxSupplier'),
    staff: t('nav.inboxStaff'),
    member: t('nav.inboxMember'),
  };
  return (
    <>
      {!threads.size && !query.isError && (
        <p className="px-3 py-4 text-muted">{t('nav.inboxEmpty')}</p>
      )}
      <ul className="divide-y divide-line">
        {Array.from(threads, ([to, item]) => (
          <li key={to}>
            <Link
              to={to}
              onClick={close}
              className="block space-y-1 rounded-lg px-3 py-3 hover:bg-surface-alt focus-visible:ring-2 focus-visible:ring-teal"
            >
              <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                <span
                  className={item.channel === 'deal' ? 'font-bold text-teal' : 'font-bold text-ink'}
                >
                  {t(item.channel === 'deal' ? 'nav.inboxDeal' : 'nav.inboxSupport')}
                </span>
                <time dateTime={item.createdAt} className="text-muted">
                  {formatDateTime(item.createdAt, i18n.language)}
                </time>
              </div>
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate font-semibold">
                  {item.reference}
                  {item.title && ' · ' + item.title}
                </span>
                {item.unreadCount > 0 && <Badge tone="teal">{item.unreadCount}</Badge>}
              </div>
              <p className="line-clamp-2 break-words text-sm text-muted">
                <span className="font-medium text-ink">
                  {item.senderName || senders[item.sender]}
                </span>
                {' · '}
                {item.preview}
              </p>
            </Link>
          </li>
        ))}
      </ul>
      {query.isError ? (
        <div role="alert" className="space-y-2 px-3 py-2 text-danger">
          <p>{t('nav.inboxListFailed')}</p>
          <Button
            size="sm"
            variant="secondary"
            loading={query.isFetching}
            onClick={() =>
              query.isFetchNextPageError ? void query.fetchNextPage() : void query.refetch()
            }
          >
            {t('dealRoom.retry')}
          </Button>
        </div>
      ) : (
        query.hasNextPage && (
          <Button
            size="sm"
            variant="secondary"
            className="w-full"
            loading={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {t('nav.inboxMore')}
          </Button>
        )
      )}
    </>
  );
}
