import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import type { SupportedLocale } from '../format';
import { en } from './locales/en';
import { vi } from './locales/vi';
import { zh } from './locales/zh';

export const SUPPORTED_LOCALES: readonly SupportedLocale[] = ['vi', 'en', 'zh'] as const;

const UI_LOCALE_KEY_PREFIX = 'cvc.ui.locale';

export function hasCnSourcingAccess(roles?: readonly string[] | null): boolean {
  return !!roles?.some((role) => role === 'cn_sourcing' || role === 'cn_sourcing_lead');
}
export function isCnSourcingOnlyRoles(roles?: readonly string[] | null): boolean {
  if (!roles || roles.length === 0) return false;
  const set = new Set(roles);
  const hasCn = hasCnSourcingAccess(roles);
  const hasVn = set.has('vn_intake') || set.has('vn_intake_lead');
  return hasCn && !hasVn;
}

function readUiLocalePreference(
  userId?: string | null,
  roles?: readonly string[] | null,
): SupportedLocale {
  if (typeof window === 'undefined') {
    return isCnSourcingOnlyRoles(roles) ? 'zh' : 'vi';
  }
  try {
    if (userId) {
      const userScoped = window.localStorage.getItem(`${UI_LOCALE_KEY_PREFIX}:${userId}`);
      if (userScoped && (SUPPORTED_LOCALES as readonly string[]).includes(userScoped)) {
        return userScoped as SupportedLocale;
      }
      // H5.3 — CN sourcing staff default to Simplified Chinese (`zh`) on login
      // until they explicitly toggle `zh <-> vi` for their account.
      if (isCnSourcingOnlyRoles(roles)) return 'zh';
      if (roles?.includes('sales')) return 'vi';
    }
    const globalRaw = window.localStorage.getItem(UI_LOCALE_KEY_PREFIX);
    if (globalRaw && (SUPPORTED_LOCALES as readonly string[]).includes(globalRaw)) {
      return globalRaw as SupportedLocale;
    }
  } catch {
    // Ignore storage access errors in restricted webviews.
  }
  return isCnSourcingOnlyRoles(roles) ? 'zh' : 'vi';
}

export function setActiveLocale(locale: SupportedLocale, userId?: string | null): void {
  void i18n.changeLanguage(locale);
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale;
  }
  if (typeof window !== 'undefined') {
    try {
      if (!userId) window.localStorage.setItem(UI_LOCALE_KEY_PREFIX, locale);
      if (userId) {
        window.localStorage.setItem(`${UI_LOCALE_KEY_PREFIX}:${userId}`, locale);
      }
    } catch {
      // Ignore storage access errors.
    }
  }
}

export function syncLocaleForUser(userId?: string | null, roles?: readonly string[] | null): void {
  const preferred = readUiLocalePreference(userId, roles);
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
