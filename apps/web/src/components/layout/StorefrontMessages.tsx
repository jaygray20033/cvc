import { Role } from '@cvc/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';

import { Icon } from '@/components/icons/Icon';
import { Badge, Button } from '@/components/ui';
import { inboxApi } from '@/features/shared/inbox-api';
import { ApiClientError } from '@/lib/api-client';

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
  const threads = [
    ...(role === Role.Buyer
      ? [
          {
            title: t('nav.orders'),
            count: counts?.dealCount ?? 0,
            to:
              '/app/buyer/orders' +
              (counts?.orderId ? '/' + encodeURIComponent(counts.orderId) + '?tab=deal' : ''),
          },
        ]
      : []),
    {
      title: t('nav.messages'),
      count: counts?.supportCount ?? 0,
      to:
        roleMessagesPath(role) +
        (counts?.ticketId ? '?ticketId=' + encodeURIComponent(counts.ticketId) : ''),
    },
  ];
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
          className="fixed inset-x-3 top-[62px] z-40 rounded-xl border border-line bg-surface p-2 text-sm shadow-elevated sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-72"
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
          {!denied &&
            threads.map((thread) => (
              <Link
                key={thread.to}
                to={thread.to}
                onClick={() => setOpen(false)}
                className="flex items-center gap-2 rounded-lg px-3 py-3 text-sm hover:bg-surface-alt focus-visible:ring-2 focus-visible:ring-teal"
              >
                <span className="flex-1 font-medium">{thread.title}</span>
                {thread.count > 0 && <Badge tone="teal">{thread.count}</Badge>}
                <Icon name="arrow" size={15} className="text-muted" />
              </Link>
            ))}
        </section>
      )}
    </div>
  );
}
