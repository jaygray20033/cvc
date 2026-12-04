import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';

import { Button, Drawer, IconButton } from '@/components/ui';
import { useAuth } from '@/features/auth/AuthContext';
import { cn } from '@/lib/cn';
import { PwaInstallBanner } from '@/lib/pwa';

import { Logo } from './Logo';
import { roleHomePath } from './role-nav';
import { ThemeAndLocaleControls } from './ThemeAndLocaleControls';

export function PublicLayout() {
  const { t } = useTranslation();
  const location = useLocation();
  const { isAuthenticated, activeRole } = useAuth();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const publicLinks = [
    { to: '/', label: t('nav.home') },
    { to: '/market', label: t('services.sourcing') },
    { to: '/campaigns', label: t('services.purchasing') },
    { to: '/consignment', label: t('services.consignment') },
  ];

  const mobileServices = [
    { to: '/market', label: t('services.sourcing') },
    { to: '/campaigns', label: t('services.purchasing') },
    { to: '/consignment', label: t('services.consignment') },
  ];

  return (
    <div className="flex min-h-screen flex-col bg-bg text-ink">
      <a href="#main-content" className="skip-link">
        {t('common.skipToContent')}
      </a>

      <header className="sticky top-0 z-30 border-b border-line bg-surface">
        <nav
          aria-label={t('nav.mainAria')}
          className="mx-auto flex h-[68px] max-w-7xl items-center justify-between gap-4 px-4 sm:px-6"
        >
          <div className="flex items-center gap-6">
            <Logo />
            <div className="hidden items-center gap-6 lg:flex">
              {publicLinks.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/'}
                  className={({ isActive }) =>
                    cn(
                      'text-[13px] font-medium transition-colors',
                      isActive ? 'font-bold text-teal' : 'text-muted hover:text-teal',
                    )
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <ThemeAndLocaleControls />
            {isAuthenticated ? (
              <Link to={roleHomePath(activeRole)} className="hidden sm:inline-flex">
                <Button size="sm" iconRight="arrow">
                  {t('nav.dashboard')}
                </Button>
              </Link>
            ) : (
              <div className="hidden items-center gap-2 sm:flex">
                <Link to="/login">
                  <Button variant="secondary" size="sm">
                    {t('nav.login')}
                  </Button>
                </Link>
                <Link to="/register">
                  <Button variant="primary" size="sm" iconRight="arrow">
                    {t('nav.register')}
                  </Button>
                </Link>
              </div>
            )}
            <IconButton
              icon="menu"
              aria-label={t('nav.openMenu')}
              className="lg:hidden"
              onClick={() => setDrawerOpen(true)}
            />
          </div>
        </nav>

        {/* F5 — Sticky mobile quick service chooser (equivalent to demo mobileServicesNav). */}
        <nav
          aria-label={t('services.chooserAria')}
          className="flex border-t border-line bg-surface px-2 lg:hidden"
        >
          {mobileServices.map((srv) => {
            const active = location.pathname.startsWith(srv.to);
            return (
              <Link
                key={srv.to}
                to={srv.to}
                className={cn(
                  'relative flex-1 py-2.5 text-center text-xs font-semibold whitespace-nowrap transition-colors',
                  active ? 'font-bold text-teal' : 'text-muted hover:text-ink',
                )}
              >
                {srv.label}
                {active ? (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-3 bottom-0 h-[3px] rounded-full bg-teal"
                  />
                ) : null}
              </Link>
            );
          })}
        </nav>
      </header>

      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={t('brand.name')}
        side="right"
      >
        <div className="flex flex-col gap-2">
          {publicLinks.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              onClick={() => setDrawerOpen(false)}
              className={({ isActive }) =>
                cn(
                  'rounded-md px-3 py-2.5 text-sm font-medium',
                  isActive ? 'bg-mint font-bold text-teal' : 'text-ink hover:bg-surface-alt',
                )
              }
            >
              {item.label}
            </NavLink>
          ))}
          <div className="mt-4 flex flex-col gap-2 border-t border-line pt-4">
            {isAuthenticated ? (
              <Link to={roleHomePath(activeRole)} onClick={() => setDrawerOpen(false)}>
                <Button fullWidth iconRight="arrow">
                  {t('nav.dashboard')}
                </Button>
              </Link>
            ) : (
              <>
                <Link to="/login" onClick={() => setDrawerOpen(false)}>
                  <Button variant="secondary" fullWidth>
                    {t('nav.login')}
                  </Button>
                </Link>
                <Link to="/register" onClick={() => setDrawerOpen(false)}>
                  <Button variant="primary" fullWidth>
                    {t('nav.register')}
                  </Button>
                </Link>
              </>
            )}
          </div>
        </div>
      </Drawer>

      <main id="main-content" tabIndex={-1} className="flex-1">
        <Outlet />
      </main>

      <PwaInstallBanner />

      <footer className="border-t border-line bg-surface py-8 text-xs text-muted">
        <div className="mx-auto flex max-w-7xl flex-col justify-between gap-4 px-4 sm:flex-row sm:items-center sm:px-6">
          <div>
            <Logo />
            <p className="mt-2 font-semibold text-ink">{t('brand.companyLegal')}</p>
          </div>
          <p className="max-w-lg leading-relaxed">{t('brand.riskDisclaimer')}</p>
        </div>
      </footer>
    </div>
  );
}
