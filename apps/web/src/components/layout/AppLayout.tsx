import { Role } from '@cvc/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FocusEvent, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';

import { Icon } from '@/components/icons/Icon';
import { CookieConsentBanner } from '@/components/privacy/CookieConsentBanner';
import {
  Avatar,
  Badge,
  Breadcrumb,
  type BreadcrumbItem,
  Button,
  Drawer,
  IconButton,
} from '@/components/ui';
import { useAuth } from '@/features/auth/AuthContext';
import { isCustomerRole } from '@/features/auth/post-login';
import { usePosOutbox } from '@/features/pos/hooks';
import { inboxApi, useNotificationsSyncSubscription } from '@/features/shared/inbox-api';
import { cn } from '@/lib/cn';
import { useRealtimeSubscription } from '@/lib/realtime';

import { Logo } from './Logo';
import {
  ACCOUNT_NAV_ITEMS,
  getRoleNavItems,
  roleHomePath,
  roleNotificationsPath,
} from './role-nav';
import { RoleSwitcher } from './RoleSwitcher';
import { ThemeAndLocaleControls } from './ThemeAndLocaleControls';

function revealFocusedControl(event: FocusEvent<HTMLElement>) {
  const field = event.target;
  if (
    field === event.currentTarget ||
    !event.currentTarget.contains(field) ||
    !field.matches(':focus-visible') ||
    field.closest('[role="dialog"]')
  )
    return;

  const shell = event.currentTarget.closest('[data-app-shell]');
  const top = shell?.querySelector(':scope > header')?.getBoundingClientRect().bottom ?? 0;
  const bottom =
    shell?.querySelector('[data-mobile-nav]')?.getBoundingClientRect().top || innerHeight;
  const bounds = field.getBoundingClientRect();
  if (bounds.top < top || bounds.bottom > bottom) {
    field.scrollIntoView?.({ block: 'center', inline: 'nearest', behavior: 'instant' });
  }
}

export function AppLayout() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { me, activeRole, signOut } = useAuth();
  const isCustomer = isCustomerRole(activeRole);
  const { isOnline, pendingCount, syncing, syncNow } = usePosOutbox();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const queryClient = useQueryClient();

  const headerNotifQuery = useQuery({
    queryKey: ['shared', 'notifications', 'header-unread', me?.id, activeRole],
    queryFn: ({ signal }) => inboxApi.listNotifications({ page: 1, limit: 1 }, signal),
    enabled: Boolean(me),
    staleTime: 20_000,
    refetchOnReconnect: 'always',
    refetchOnWindowFocus: 'always',
    gcTime: 0,
  });

  const refreshUnreadCounts = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['shared', 'notifications'] });
    void queryClient.invalidateQueries({ queryKey: ['buyer', 'notifications'] });
    void queryClient.invalidateQueries({ queryKey: ['staff-thread'] });
  }, [queryClient]);

  useRealtimeSubscription({
    enabled: Boolean(me),
    onReady: refreshUnreadCounts,
    onEvent: (event) => {
      if (event === 'notification.new' || event === 'notification.read') {
        refreshUnreadCounts();
      }
    },
  });

  useNotificationsSyncSubscription(refreshUnreadCounts);

  const unreadCount = headerNotifQuery.data?.unreadCount ?? 0;
  const notificationsPath = roleNotificationsPath(activeRole);

  const navItems = useMemo(() => getRoleNavItems(activeRole, me?.roles), [activeRole, me?.roles]);
  const allItems = useMemo(() => [...navItems, ...ACCOUNT_NAV_ITEMS], [navItems]);

  const currentNav = allItems.find((item) => location.pathname.startsWith(item.to));
  const breadcrumbs = useMemo(() => {
    const rootLabel = activeRole ? t(`roles.${activeRole}`) : t('nav.dashboard');
    const items: BreadcrumbItem[] = [{ label: rootLabel, to: roleHomePath(activeRole) }];
    if (currentNav && currentNav.to !== roleHomePath(activeRole)) {
      items.push({ label: t(currentNav.labelKey) });
    }
    return items;
  }, [activeRole, currentNav, t]);

  const cnDetail = /^\/app\/staff\/cn-sourcing\/[^/]+\/?$/.test(location.pathname);
  const vnDetail = /^\/app\/staff\/vn-intake\/[^/]+\/?$/.test(location.pathname);
  const mobileQuickItems = navItems.slice(0, 4);

  const handleLogout = async () => {
    await signOut();
    navigate(isCustomer ? '/' : '/login', { replace: true });
  };

  const renderSidebarLinks = (onSelect?: () => void) => (
    <div className="flex flex-col gap-6">
      <div>
        <div className="mb-2 px-3 text-[10px] font-bold tracking-widest uppercase text-muted">
          {activeRole ? t(`roles.${activeRole}`) : t('nav.dashboard')}
        </div>
        <div className="space-y-1">
          {navItems.map((item) => (
            <NavLink
              key={item.key}
              to={item.to}
              onClick={onSelect}
              className={({ isActive }) =>
                cn(
                  'flex items-center justify-between gap-3 rounded-md px-3 py-2.5 text-xs font-medium transition-colors',
                  isActive
                    ? 'bg-mint font-bold text-teal'
                    : 'text-muted hover:bg-surface-alt hover:text-ink',
                )
              }
            >
              <span className="flex items-center gap-3">
                <Icon name={item.icon} size={17} />
                <span>{t(item.labelKey)}</span>
              </span>
              {item.key === 'notifications' && unreadCount > 0 ? (
                <Badge tone="teal">{unreadCount > 99 ? '99+' : unreadCount}</Badge>
              ) : null}
            </NavLink>
          ))}
        </div>
      </div>

      <div className="border-t border-line pt-4">
        <div className="space-y-1">
          {ACCOUNT_NAV_ITEMS.map((item) => (
            <NavLink
              key={item.key}
              to={item.to}
              onClick={onSelect}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-3 rounded-md px-3 py-2 text-xs font-medium transition-colors',
                  isActive
                    ? 'bg-mint font-bold text-teal'
                    : 'text-muted hover:bg-surface-alt hover:text-ink',
                )
              }
            >
              <Icon name={item.icon} size={17} />
              <span>{t(item.labelKey)}</span>
            </NavLink>
          ))}
        </div>
      </div>
    </div>
  );

  return (
    <div data-app-shell="" className="min-h-screen bg-bg text-ink">
      <a href="#main-content" className="skip-link">
        {t('common.skipToContent')}
      </a>

      <header className="sticky top-0 z-30 border-b border-line bg-surface">
        <div className="flex min-h-[68px] flex-wrap items-center justify-between gap-2 px-3 py-2 sm:gap-3 sm:px-4 lg:h-[68px] lg:flex-nowrap lg:px-6 lg:py-0">
          <div className="flex items-center gap-1.5 sm:gap-3">
            <IconButton
              icon="menu"
              aria-label={t('nav.openMenu')}
              className={cnDetail ? undefined : 'lg:hidden'}
              onClick={() => setDrawerOpen(true)}
            />
            <Logo to={isCustomer ? '/' : roleHomePath(activeRole)} />
            {isCustomer ? (
              // H1.2 — one tap back to browsing products from the account area.
              <Link
                to="/"
                data-testid="back-to-storefront"
                className="inline-flex h-9 w-9 items-center justify-center gap-1.5 rounded-md border border-teal/40 bg-mint text-xs font-bold text-teal transition-colors hover:bg-teal hover:text-white sm:h-auto sm:w-auto sm:px-2.5 sm:py-1.5"
              >
                <Icon name="arrowLeft" size={14} />
                <span className="hidden sm:inline">{t('nav.backToStore')}</span>
                <span className="sr-only sm:hidden">{t('nav.home')}</span>
              </Link>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2.5">
            {!isOnline ? (
              <Badge tone="orange">
                <Icon name="wifiOff" size={13} />
                {t('common.offline')}
              </Badge>
            ) : null}

            {pendingCount > 0 ? (
              <Button
                variant="soft"
                size="sm"
                icon="refresh"
                loading={syncing}
                onClick={() => void syncNow()}
              >
                {t('pos.pendingBanner', { count: pendingCount })}
              </Button>
            ) : null}

            <RoleSwitcher />
            <ThemeAndLocaleControls />

            <button
              type="button"
              data-testid="header-notifications-bell"
              aria-label={t('sharedInbox.notifications.headerBellAria', { count: unreadCount })}
              onClick={() => navigate(notificationsPath)}
              className="relative inline-flex h-9 w-9 items-center justify-center rounded-md border border-line bg-surface text-ink transition-colors hover:bg-surface-alt focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal"
            >
              <Icon name="bell" size={18} />
              {unreadCount > 0 ? (
                <span
                  data-testid="header-unread-badge"
                  className="absolute -top-1.5 -right-1.5 inline-flex min-w-[18px] items-center justify-center rounded-full bg-danger px-1 py-0.5 text-[10px] font-extrabold leading-none text-white"
                >
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              ) : null}
            </button>

            {me ? (
              <div className="hidden items-center gap-2 border-l border-line pl-3 md:flex">
                <Avatar name={me.email} size="sm" />
                <span className="max-w-[160px] truncate text-xs font-medium text-ink">
                  {me.email}
                </span>
              </div>
            ) : null}

            <IconButton
              icon="logout"
              aria-label={t('nav.logout')}
              onClick={() => void handleLogout()}
            />
          </div>
        </div>
      </header>

      <div
        className={cn(
          'mx-auto grid max-w-[1680px] grid-cols-1',
          !cnDetail &&
            (vnDetail
              ? 'lg:grid-cols-[208px_minmax(0,1fr)]'
              : 'lg:grid-cols-[244px_minmax(0,1fr)]'),
        )}
      >
        <aside
          aria-label={t('nav.sidebarAria')}
          className={cn(
            'hidden h-[calc(100vh-68px)] sticky top-[68px] overflow-y-auto border-r border-line bg-surface p-4',
            !cnDetail && 'lg:block',
          )}
        >
          {renderSidebarLinks()}
        </aside>

        <main
          id="main-content"
          onFocusCapture={
            activeRole === Role.Buyer || activeRole === Role.Supplier
              ? revealFocusedControl
              : undefined
          }
          tabIndex={-1}
          className="min-w-0 px-4 pt-5 pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-6 lg:px-8 lg:pb-12"
        >
          {!cnDetail && <Breadcrumb items={breadcrumbs} />}
          <Outlet />
        </main>
      </div>

      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={t('brand.name')}
        side="left"
      >
        {renderSidebarLinks(() => setDrawerOpen(false))}
      </Drawer>

      {/* F5 — One-handed mobile bottom bar with safe-area padding. */}
      <nav
        data-mobile-nav="true"
        aria-label={t('nav.mobileAria')}
        className="pb-safe fixed inset-x-0 bottom-0 z-30 flex gap-1 border-t border-line bg-surface px-2 pt-2 lg:hidden"
      >
        {mobileQuickItems.map((item) => (
          <NavLink
            key={item.key}
            to={item.to}
            className={({ isActive }) =>
              cn(
                'flex min-w-0 flex-1 flex-col items-center gap-1 py-1 text-center text-[11px] leading-tight font-semibold',
                isActive ? 'text-teal' : 'text-muted',
              )
            }
          >
            <Icon name={item.icon} size={18} />
            <span className="line-clamp-2 max-w-full break-words">{t(item.labelKey)}</span>
          </NavLink>
        ))}
        <NavLink
          to="/app/account/profile"
          className={({ isActive }) =>
            cn(
              'flex min-w-0 flex-1 flex-col items-center gap-1 py-1 text-center text-[11px] leading-tight font-semibold',
              isActive ? 'text-teal' : 'text-muted',
            )
          }
        >
          <Icon name="users" size={18} />
          <span className="line-clamp-2 max-w-full break-words">{t('nav.accountProfile')}</span>
        </NavLink>
      </nav>
      <CookieConsentBanner />
    </div>
  );
}
