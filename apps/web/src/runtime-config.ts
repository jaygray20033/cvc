// Runtime config: prod reads window.__CVC_CONFIG__ (public/config.js); dev falls back to Vite env.
export interface CvcConfig {
  apiUrl: string;
  wsUrl: string;
  sentryDsn?: string;
  analyticsProvider?: 'ga' | 'posthog' | 'none';
  analyticsKey?: string;
  release?: string;
}

declare global {
  interface Window {
    __CVC_CONFIG__?: CvcConfig;
    __CVC_ANALYTICS_ACTIVE__?: boolean;
  }
}

const fromWindow = typeof window !== 'undefined' ? window.__CVC_CONFIG__ : undefined;

export const runtimeConfig: CvcConfig = {
  apiUrl: fromWindow?.apiUrl ?? import.meta.env.VITE_API_URL ?? '',
  wsUrl: fromWindow?.wsUrl ?? import.meta.env.VITE_WS_URL ?? '',
  sentryDsn: fromWindow?.sentryDsn ?? import.meta.env.VITE_SENTRY_DSN ?? '',
  analyticsProvider:
    (fromWindow?.analyticsProvider as CvcConfig['analyticsProvider']) ??
    (import.meta.env.VITE_ANALYTICS_PROVIDER as CvcConfig['analyticsProvider']) ??
    'none',
  analyticsKey: fromWindow?.analyticsKey ?? import.meta.env.VITE_ANALYTICS_KEY ?? '',
  release: fromWindow?.release ?? import.meta.env.VITE_APP_RELEASE ?? 'web@1.0.0',
};
