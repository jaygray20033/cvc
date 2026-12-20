import { CURRENT_TERMS_VERSION } from '@cvc/shared';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';

import { CookieConsentBanner } from '@/components/privacy/CookieConsentBanner';
import { Badge, Button, Drawer, IconButton } from '@/components/ui';
import { useAuth } from '@/features/auth/AuthContext';
import { appendReturnTo, isCustomerRole } from '@/features/auth/post-login';
import { cn } from '@/lib/cn';
import { PwaInstallBanner } from '@/lib/pwa';

import { Logo } from './Logo';
import { PublicAccountDrawerLinks, PublicAccountMenu } from './PublicAccountMenu';
import { roleHomePath } from './role-nav';
import { ThemeAndLocaleControls } from './ThemeAndLocaleControls';

export function PublicLayout() {
  const { t } = useTranslation();
  const location = useLocation();
  const { isAuthenticated, activeRole } = useAuth();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const isCustomer = isCustomerRole(activeRole);
  const showCustomerTools = isAuthenticated && isCustomer;

  // New page → start at the top (query-string changes keep the scroll position).
  useEffect(() => {
    if (typeof window.scrollTo === 'function') window.scrollTo({ top: 0, left: 0 });
  }, [location.pathname]);

  // H1.2 — signing in from any public page brings the visitor back to it.
  const currentPath = `${location.pathname}${location.search}`;
  const loginHref = appendReturnTo('/login', currentPath === '/' ? null : currentPath);
  const registerHref = appendReturnTo('/register', currentPath === '/' ? null : currentPath);

  const publicLinks = [
    { to: '/', label: t('nav.home') },
    { to: '/market', label: t('nav.market') },
    { to: '/services', label: t('publicPages.nav.servicesGuide') },
    { to: '/showroom', label: t('publicPages.nav.showroom') },
    { to: '/contact', label: t('publicPages.nav.contact') },
    { to: '/legal', label: t('publicPages.nav.legal') },
  ];

  const mobileServices = [
    { to: '/market', matchPrefix: '/market', label: t('services.sourcing') },
    { to: '/services?tab=purchasing', matchTab: 'purchasing', label: t('services.purchasing') },
    { to: '/services?tab=consignment', matchTab: 'consignment', label: t('services.consignment') },
  ];

  const searchParams = new URLSearchParams(location.search);
  const currentTab = searchParams.get('tab');

  return (
    <div className="flex min-h-screen flex-col bg-bg text-ink">
      <a href="#main-content" className="skip-link">
        {t('common.skipToContent')}
      </a>

      <header className="sticky top-0 z-30 border-b border-line bg-surface">
        <nav
          aria-label={t('nav.mainAria')}
          className="mx-auto flex h-[68px] max-w-7xl items-center justify-between gap-1 px-2 sm:gap-4 sm:px-6"
        >
          <div className="flex items-center gap-6">
            <Logo />
            <div
              className={cn(
                'hidden items-center gap-4',
                showCustomerTools ? 'min-[1240px]:flex' : 'lg:flex',
              )}
            >
              {publicLinks.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/'}
                  className={({ isActive }) =>
                    cn(
                      'text-[13px] font-medium whitespace-nowrap transition-colors',
                      isActive ? 'font-bold text-teal' : 'text-muted hover:text-teal',
                    )
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1 sm:gap-2.5">
            <ThemeAndLocaleControls />
            {showCustomerTools ? (
              <PublicAccountMenu />
            ) : isAuthenticated ? (
              <Link to={roleHomePath(activeRole)} className="hidden sm:inline-flex">
                <Button size="sm" iconRight="arrow">
                  {t('nav.dashboard')}
                </Button>
              </Link>
            ) : (
              <div className="hidden items-center gap-2 sm:flex">
                <Link to={loginHref}>
                  <Button variant="secondary" size="sm">
                    {t('nav.login')}
                  </Button>
                </Link>
                <Link to={registerHref}>
                  <Button variant="primary" size="sm" iconRight="arrow">
                    {t('nav.register')}
                  </Button>
                </Link>
              </div>
            )}
            <IconButton
              icon="menu"
              aria-label={t('nav.openMenu')}
              className={showCustomerTools ? 'min-[1240px]:hidden' : 'lg:hidden'}
              onClick={() => setDrawerOpen(true)}
            />
          </div>
        </nav>

        {/* F5 — Sticky mobile quick service chooser */}
        <nav
          aria-label={t('services.chooserAria')}
          className="flex border-t border-line bg-surface px-2 lg:hidden"
        >
          {mobileServices.map((srv) => {
            const active = srv.matchPrefix
              ? location.pathname.startsWith(srv.matchPrefix) ||
                location.pathname.startsWith('/san-pham/')
              : location.pathname === '/services' && currentTab === srv.matchTab;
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
            {showCustomerTools ? (
              <PublicAccountDrawerLinks onNavigate={() => setDrawerOpen(false)} />
            ) : isAuthenticated ? (
              <Link to={roleHomePath(activeRole)} onClick={() => setDrawerOpen(false)}>
                <Button fullWidth iconRight="arrow">
                  {t('nav.dashboard')}
                </Button>
              </Link>
            ) : (
              <>
                <Link to={loginHref} onClick={() => setDrawerOpen(false)}>
                  <Button variant="secondary" fullWidth>
                    {t('nav.login')}
                  </Button>
                </Link>
                <Link to={registerHref} onClick={() => setDrawerOpen(false)}>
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

      <footer className="border-t border-line bg-surface py-10 text-xs text-muted">
        <div className="mx-auto max-w-7xl space-y-8 px-4 sm:px-6">
          <div className="grid grid-cols-1 gap-8 md:grid-cols-12">
            <div className="space-y-2.5 md:col-span-5">
              <Logo />
              <p className="font-semibold text-ink">{t('brand.companyLegal')}</p>
              <p className="leading-relaxed">{t('publicPages.footer.taxAndAddress')}</p>
              <p className="leading-relaxed">{t('brand.riskDisclaimer')}</p>
              <div>
                <Badge tone="teal">
                  {t('publicPages.footer.versionBadge', { version: CURRENT_TERMS_VERSION })}
                </Badge>
              </div>
            </div>

            <div className="space-y-2 md:col-span-2">
              <div className="font-bold text-ink">{t('publicPages.footer.servicesCol')}</div>
              <ul className="space-y-1.5">
                <li>
                  <Link to="/market" className="hover:text-teal hover:underline">
                    {t('nav.market')}
                  </Link>
                </li>
                <li>
                  <Link to="/services?tab=sourcing" className="hover:text-teal hover:underline">
                    {t('services.sourcing')}
                  </Link>
                </li>
                <li>
                  <Link to="/services?tab=purchasing" className="hover:text-teal hover:underline">
                    {t('services.purchasing')}
                  </Link>
                </li>
                <li>
                  <Link to="/services?tab=consignment" className="hover:text-teal hover:underline">
                    {t('services.consignment')}
                  </Link>
                </li>
              </ul>
            </div>

            <div className="space-y-2 md:col-span-2">
              <div className="font-bold text-ink">{t('publicPages.footer.supportCol')}</div>
              <ul className="space-y-1.5">
                <li>
                  <Link to="/showroom" className="hover:text-teal hover:underline">
                    {t('publicPages.nav.showroom')}
                  </Link>
                </li>
                <li>
                  <Link to="/contact" className="hover:text-teal hover:underline">
                    {t('publicPages.nav.contact')}
                  </Link>
                </li>
                <li>
                  <Link to="/register" className="hover:text-teal hover:underline">
                    {t('nav.register')}
                  </Link>
                </li>
              </ul>
            </div>

            <div className="space-y-2 md:col-span-3">
              <div className="font-bold text-ink">{t('publicPages.footer.legalCol')}</div>
              <ul className="space-y-1.5">
                <li>
                  <Link to="/legal/terms" className="hover:text-teal hover:underline">
                    {t('publicPages.legal.docs.terms.tab')}
                  </Link>
                </li>
                <li>
                  <Link to="/legal/privacy" className="hover:text-teal hover:underline">
                    {t('publicPages.legal.docs.privacy.tab')}
                  </Link>
                </li>
                <li>
                  <Link to="/legal/operations" className="hover:text-teal hover:underline">
                    {t('publicPages.legal.docs.operations.tab')}
                  </Link>
                </li>
                <li>
                  <Link to="/legal/refund-claims" className="hover:text-teal hover:underline">
                    {t('publicPages.legal.docs.refundClaims.tab')}
                  </Link>
                </li>
                <li>
                  <Link
                    to="/legal/purchasing-risk"
                    className="font-semibold text-teal hover:underline"
                  >
                    {t('publicPages.legal.docs.purchasingRisk.tab')}
                  </Link>
                </li>
                <li>
                  <Link to="/legal/service-terms" className="hover:text-teal hover:underline">
                    {t('publicPages.legal.docs.serviceTerms.tab')}
                  </Link>
                </li>
              </ul>
            </div>
          </div>

          <div className="border-t border-line pt-5 text-[11px] text-muted">
            {t('publicPages.footer.copyright')}
          </div>
        </div>
      </footer>
      <CookieConsentBanner />
    </div>
  );
}
