import { CURRENT_TERMS_VERSION } from '@cvc/shared';

// F61 — Granular cookie consent stored in standard HTTP cookie `document.cookie`
// (never in localStorage per CLAUDE.md). Analytics scripts MUST NOT load before
// `analytics === true` is explicitly granted by the user.

export interface CookieConsentPreferences {
  necessary: true;
  functional: boolean;
  analytics: boolean;
  version: string;
  decidedAt: string;
}

const COOKIE_NAME = 'cvc_cookie_consent';
const MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

type ConsentListener = (consent: CookieConsentPreferences | null) => void;
const listeners = new Set<ConsentListener>();

function readRawCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const parts = document.cookie ? document.cookie.split('; ') : [];
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    const k = eqIdx >= 0 ? part.slice(0, eqIdx) : part;
    if (k === name) {
      return eqIdx >= 0 ? decodeURIComponent(part.slice(eqIdx + 1)) : '';
    }
  }
  return null;
}

export function getCookieConsent(): CookieConsentPreferences | null {
  const raw = readRawCookie(COOKIE_NAME);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CookieConsentPreferences>;
    if (typeof parsed !== 'object' || parsed === null) return null;
    return {
      necessary: true,
      functional: Boolean(parsed.functional),
      analytics: Boolean(parsed.analytics),
      version: typeof parsed.version === 'string' ? parsed.version : CURRENT_TERMS_VERSION,
      decidedAt:
        typeof parsed.decidedAt === 'string' ? parsed.decidedAt : new Date(0).toISOString(),
    };
  } catch {
    return null;
  }
}

export function hasAnalyticsConsent(): boolean {
  const current = getCookieConsent();
  return Boolean(current?.analytics);
}

export function writeCookieConsent(input: {
  functional: boolean;
  analytics: boolean;
  version?: string;
}): CookieConsentPreferences {
  const next: CookieConsentPreferences = {
    necessary: true,
    functional: input.functional,
    analytics: input.analytics,
    version: input.version ?? CURRENT_TERMS_VERSION,
    decidedAt: new Date().toISOString(),
  };
  if (typeof document !== 'undefined') {
    const encoded = encodeURIComponent(JSON.stringify(next));
    const secureFlag =
      typeof window !== 'undefined' && window.location?.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${COOKIE_NAME}=${encoded}; Path=/; Max-Age=${MAX_AGE_SECONDS}; SameSite=Lax${secureFlag}`;
  }
  for (const listener of listeners) {
    listener(next);
  }
  return next;
}

export function clearCookieConsentForTests(): void {
  if (typeof document !== 'undefined') {
    document.cookie = `${COOKIE_NAME}=; Path=/; Max-Age=0; SameSite=Lax`;
  }
  for (const listener of listeners) {
    listener(null);
  }
}

export function subscribeCookieConsent(listener: ConsentListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
