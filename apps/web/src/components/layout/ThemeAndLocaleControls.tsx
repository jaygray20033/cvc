import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { IconButton } from '@/components/ui';
import { useAuth } from '@/features/auth/AuthContext';
import type { SupportedLocale } from '@/lib/format';
import { setActiveLocale, SUPPORTED_LOCALES } from '@/lib/i18n';

const THEME_STORAGE_KEY = 'cvc.ui.theme';

function readInitialTheme(): 'light' | 'dark' {
  if (typeof window === 'undefined') return 'light';
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // Ignore storage access errors.
  }
  return 'light';
}

export function ThemeAndLocaleControls() {
  const { t, i18n } = useTranslation();
  const { me } = useAuth();
  const [theme, setTheme] = useState<'light' | 'dark'>(readInitialTheme);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', theme);
    }
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage access errors.
    }
  }, [theme]);

  const currentLang = (i18n.language?.slice(0, 2) ?? 'vi') as SupportedLocale;

  return (
    <div className="inline-flex items-center gap-2">
      <label className="sr-only" htmlFor="cvc-locale-select">
        {t('common.language')}
      </label>
      <select
        id="cvc-locale-select"
        aria-label={t('common.language')}
        value={SUPPORTED_LOCALES.includes(currentLang) ? currentLang : 'vi'}
        onChange={(e) => setActiveLocale(e.target.value as SupportedLocale, me?.id)}
        className="h-9 rounded-md border border-line bg-surface px-2 text-xs font-semibold uppercase text-ink"
      >
        <option value="vi">VI</option>
        <option value="en">EN</option>
        <option value="zh">中文</option>
      </select>
      <IconButton
        icon={theme === 'dark' ? 'sun' : 'moon'}
        aria-label={theme === 'dark' ? t('common.themeLight') : t('common.themeDark')}
        onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
      />
    </div>
  );
}
