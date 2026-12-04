import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import type { SupportedLocale } from '../format';
import { en } from './locales/en';
import { vi } from './locales/vi';
import { zh } from './locales/zh';

export const SUPPORTED_LOCALES: readonly SupportedLocale[] = ['vi', 'en', 'zh'] as const;

const UI_LOCALE_KEY_PREFIX = 'cvc.ui.locale';

function readUiLocalePreference(userId?: string | null): SupportedLocale {
  if (typeof window === 'undefined') return 'vi';
  try {
    const scopedKey = userId ? `${UI_LOCALE_KEY_PREFIX}:${userId}` : UI_LOCALE_KEY_PREFIX;
    const raw =
      window.localStorage.getItem(scopedKey) ?? window.localStorage.getItem(UI_LOCALE_KEY_PREFIX);
    if (raw && (SUPPORTED_LOCALES as readonly string[]).includes(raw)) {
      return raw as SupportedLocale;
    }
  } catch {
    // Ignore storage access errors in restricted webviews.
  }
  return 'vi';
}

export function setActiveLocale(locale: SupportedLocale, userId?: string | null): void {
  void i18n.changeLanguage(locale);
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale;
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(UI_LOCALE_KEY_PREFIX, locale);
      if (userId) {
        window.localStorage.setItem(`${UI_LOCALE_KEY_PREFIX}:${userId}`, locale);
      }
    } catch {
      // Ignore storage access errors.
    }
  }
}

export function syncLocaleForUser(userId?: string | null): void {
  const preferred = readUiLocalePreference(userId);
  if (i18n.language !== preferred) {
    void i18n.changeLanguage(preferred);
  }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = preferred;
  }
}

if (!i18n.isInitialized) {
  const initialLocale = readUiLocalePreference();
  void i18n.use(initReactI18next).init({
    resources: {
      vi: { translation: vi },
      en: { translation: en },
      zh: { translation: zh },
    },
    lng: initialLocale,
    fallbackLng: 'vi',
    interpolation: {
      escapeValue: false,
    },
  });
  if (typeof document !== 'undefined') {
    document.documentElement.lang = initialLocale;
  }
}

export { i18n };
