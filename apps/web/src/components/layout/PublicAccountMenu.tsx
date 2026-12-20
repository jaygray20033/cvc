import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';

import { Icon } from '@/components/icons/Icon';
import { Avatar, Badge, Button } from '@/components/ui';
import { useAuth } from '@/features/auth/AuthContext';
import { inboxApi, useNotificationsSyncSubscription } from '@/features/shared/inbox-api';
import { cn } from '@/lib/cn';

import { customerQuickLinks, roleHomePath, roleNotificationsPath } from './role-nav';
import { StorefrontMessages } from './StorefrontMessages';

/**
 * H1.2 — Public-header account menu for signed-in customers.
 *
 * Mirrors the Alibaba/Taobao pattern: the storefront header keeps the visitor
 * shopping, and account management is one deliberate click away. Staff and
 * suppliers (internal workspace roles) keep the plain "Dashboard" shortcut.
 */
export function PublicAccountMenu() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { me, activeRole, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const menuId = useId();

  const notificationsQuery = useQuery({
    queryKey: ['shared', 'notifications', 'public-header-unread', me?.id],
    queryFn: ({ signal }) => inboxApi.listNotifications({ page: 1, limit: 1 }, signal),
    enabled: Boolean(me),
    staleTime: 30_000,
  });

  useNotificationsSyncSubscription(() => {
    void notificationsQuery.refetch();
  });

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (!me) return null;

  const unreadCount = notificationsQuery.data?.unreadCount ?? 0;
  const quickLinks = customerQuickLinks(activeRole);
  const overviewPath = roleHomePath(activeRole);
  const displayName = me.email;

  const handleSignOut = async () => {
    setOpen(false);
    await signOut();
    // Stay on the storefront after signing out (Shopee/Taobao behaviour).
    navigate('/', { replace: true });
  };

  return (
    <>
      <StorefrontMessages key={me.id + '-' + activeRole} userId={me.id} role={activeRole} />
      <Link
        to={roleNotificationsPath(activeRole)}
        aria-label={t('sharedInbox.notifications.headerBellAria', { count: unreadCount })}
        title={t('nav.notifications')}
        className="relative inline-flex h-9 w-9 items-center justify-center rounded-md text-ink hover:bg-surface-alt hover:text-teal focus-visible:ring-2 focus-visible:ring-teal"
      >
        <Icon name="bell" size={20} />
        {unreadCount > 0 && (
          <span
            aria-hidden="true"
            className="absolute -right-1 -top-1 rounded-full bg-danger px-1 py-0.5 text-[10px] font-bold leading-none text-white"
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </Link>
      <div ref={rootRef} className="relative">
        <button
          type="button"
          data-testid="public-account-trigger"
          aria-label={t('nav.accountMenu')}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          onClick={() => setOpen((prev) => !prev)}
          className="inline-flex h-9 max-w-[190px] items-center gap-2 rounded-md border border-line bg-surface px-1 sm:px-2.5 text-xs font-semibold text-ink transition-colors hover:bg-surface-alt focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal"
        >
          <Avatar name={displayName} size="sm" />
          <span className="hidden max-w-[110px] truncate md:inline-block">{displayName}</span>
          <Icon name="chevronDown" size={14} className="hidden sm:block text-muted" />
        </button>

        {open ? (
          <div
            id={menuId}
            role="menu"
            aria-label={t('nav.accountMenu')}
            className="absolute right-0 z-40 mt-2 w-64 overflow-hidden rounded-lg border border-line bg-surface shadow-elevated"
          >
            <div className="border-b border-line px-3 py-2.5">
              <div className="truncate text-xs font-bold text-ink">{displayName}</div>
              {activeRole ? (
                <div className="mt-0.5 text-[11px] text-muted">{t(`roles.${activeRole}`)}</div>
              ) : null}
            </div>

            <div className="py-1">
              {quickLinks.map((item) => (
                <Link
                  key={item.key}
                  to={item.to}
                  role="menuitem"
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-2 px-3 py-2 text-xs font-medium text-ink hover:bg-surface-alt"
                >
                  <Icon name="file" size={14} className="text-muted" />
                  {t(item.labelKey)}
                </Link>
              ))}

              <Link
                to={roleNotificationsPath(activeRole)}
                role="menuitem"
                onClick={() => setOpen(false)}
                className="flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-ink hover:bg-surface-alt"
              >
                <span className="flex items-center gap-2">
                  <Icon name="bell" size={14} className="text-muted" />
                  {t('nav.notifications')}
                </span>
                {unreadCount > 0 ? (
                  <Badge tone="teal">{unreadCount > 99 ? '99+' : unreadCount}</Badge>
                ) : null}
              </Link>

              <Link
                to={overviewPath}
                role="menuitem"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2 border-t border-line px-3 py-2 text-xs font-bold text-teal hover:bg-surface-alt"
              >
                <Icon name="grid" size={14} />
                {t('nav.accountOverview')}
              </Link>
            </div>

            <div className="border-t border-line p-2">
              <Button
                variant="ghost"
                size="sm"
                fullWidth
                icon="logout"
                onClick={() => void handleSignOut()}
              >
                {t('nav.logout')}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </>
  );
}

/** Mobile counterpart rendered inside the public drawer. */
export function PublicAccountDrawerLinks({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  const { me, activeRole } = useAuth();
  if (!me) return null;
  const quickLinks = customerQuickLinks(activeRole);

  return (
    <div className="space-y-1">
      {quickLinks.map((item) => (
        <Link
          key={item.key}
          to={item.to}
          onClick={onNavigate}
          className={cn(
            'block rounded-md px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt',
          )}
        >
          {t(item.labelKey)}
        </Link>
      ))}
      <Link
        to={roleNotificationsPath(activeRole)}
        onClick={onNavigate}
        className="block rounded-md px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt"
      >
        {t('nav.notifications')}
      </Link>
      <Link
        to={roleHomePath(activeRole)}
        onClick={onNavigate}
        className="block rounded-md px-3 py-2 text-sm font-bold text-teal hover:bg-surface-alt"
      >
        {t('nav.accountOverview')}
      </Link>
    </div>
  );
}
