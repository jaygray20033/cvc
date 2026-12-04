import { useTranslation } from 'react-i18next';
import { Outlet } from 'react-router-dom';

import { Logo } from './Logo';
import { ThemeAndLocaleControls } from './ThemeAndLocaleControls';

export function AuthLayout() {
  const { t } = useTranslation();

  return (
    <div className="flex min-h-screen flex-col bg-bg text-ink">
      <a href="#main-content" className="skip-link">
        {t('common.skipToContent')}
      </a>

      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4">
          <Logo />
          <ThemeAndLocaleControls />
        </div>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-10"
      >
        <Outlet />
      </main>

      <footer className="border-t border-line bg-surface py-5 text-center text-[11px] text-muted">
        <div className="mx-auto max-w-3xl px-4">{t('brand.riskDisclaimer')}</div>
      </footer>
    </div>
  );
}
