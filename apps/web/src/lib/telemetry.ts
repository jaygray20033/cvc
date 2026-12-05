import {
  getCookieConsent,
  hasAnalyticsConsent,
  subscribeCookieConsent,
} from '@/lib/cookie-consent';
import { runtimeConfig } from '@/runtime-config';

// F60 & F61 — Sanitized error telemetry (with requestId correlation) and
// consent-gated behavioral analytics (GA/PostHog NEVER loaded before consent).

export interface CapturedClientErrorEvent {
  message: string;
  code?: string;
  requestId?: string;
  url?: string;
  release: string;
  stack?: string;
  context?: Record<string, unknown>;
  capturedAt: string;
}

export interface TrackedAnalyticsEvent {
  event: string;
  properties?: Record<string, string | number | boolean>;
  at: string;
}

const SENSITIVE_KEY_RE =
  /password|secret|token|authorization|cookie|cccd|accountno|card|cvv|otp|pin/i;
const SENSITIVE_VALUE_RE =
  /(Bearer\s+[A-Za-z0-9._-]+)|(\b\d{9,19}\b)|([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/gi;

export function scrubClientPii(text: string): string {
  return text.replace(SENSITIVE_VALUE_RE, '[REDACTED]');
}

function scrubMetadata(meta?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!meta) return undefined;
  const clean: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(meta)) {
    if (SENSITIVE_KEY_RE.test(key)) {
      clean[key] = '[REDACTED]';
    } else if (typeof val === 'string') {
      clean[key] = scrubClientPii(val).slice(0, 300);
    } else if (typeof val === 'number' || typeof val === 'boolean' || val === null) {
      clean[key] = val;
    }
  }
  return clean;
}

type ErrorReporterFn = (payload: CapturedClientErrorEvent) => Promise<void>;

let errorReporterTransport: ErrorReporterFn | null = null;
const capturedErrorsBuffer: CapturedClientErrorEvent[] = [];
const analyticsEventBuffer: TrackedAnalyticsEvent[] = [];
let analyticsInitialized = false;
let consentUnsubscribe: (() => void) | null = null;

export function registerTelemetryTransport(fn: ErrorReporterFn): void {
  errorReporterTransport = fn;
}

export function getCapturedTelemetryErrors(): readonly CapturedClientErrorEvent[] {
  return capturedErrorsBuffer;
}

export function getTrackedAnalyticsEvents(): readonly TrackedAnalyticsEvent[] {
  return analyticsEventBuffer;
}

export function isAnalyticsLoaded(): boolean {
  return analyticsInitialized;
}

export function resetTelemetryForTests(): void {
  capturedErrorsBuffer.length = 0;
  analyticsEventBuffer.length = 0;
  analyticsInitialized = false;
  if (typeof window !== 'undefined') {
    window.__CVC_ANALYTICS_ACTIVE__ = false;
    document
      .querySelectorAll('script[data-cvc-analytics="true"]')
      .forEach((node) => node.parentNode?.removeChild(node));
  }
}

export function syncAnalyticsWithConsent(): boolean {
  const allowed = hasAnalyticsConsent();
  if (!allowed) {
    analyticsInitialized = false;
    if (typeof window !== 'undefined') {
      window.__CVC_ANALYTICS_ACTIVE__ = false;
      document
        .querySelectorAll('script[data-cvc-analytics="true"]')
        .forEach((node) => node.parentNode?.removeChild(node));
    }
    return false;
  }

  if (!analyticsInitialized) {
    analyticsInitialized = true;
    if (typeof window !== 'undefined') {
      window.__CVC_ANALYTICS_ACTIVE__ = true;
      // Inject external analytics tag ONLY when an explicit provider + key are configured AND consent is true.
      if (
        runtimeConfig.analyticsProvider === 'ga' &&
        runtimeConfig.analyticsKey &&
        !document.querySelector('script[data-cvc-analytics="true"]')
      ) {
        const script = document.createElement('script');
        script.async = true;
        script.dataset.cvcAnalytics = 'true';
        script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(runtimeConfig.analyticsKey)}`;
        document.head.appendChild(script);
      }
    }
  }
  return true;
}

export function initTelemetryAndAnalyticsLifecycle(): void {
  syncAnalyticsWithConsent();
  if (!consentUnsubscribe) {
    consentUnsubscribe = subscribeCookieConsent(() => {
      syncAnalyticsWithConsent();
    });
  }
}

export function trackAnalyticsEvent(
  event: string,
  properties?: Record<string, string | number | boolean>,
): boolean {
  // F60 & F61 DoD: Strictly drop analytics events before user grants analytics cookie consent.
  if (!hasAnalyticsConsent() || !syncAnalyticsWithConsent()) {
    return false;
  }
  const cleanProps: Record<string, string | number | boolean> = {};
  if (properties) {
    for (const [k, v] of Object.entries(properties)) {
      if (SENSITIVE_KEY_RE.test(k)) continue;
      cleanProps[k] = typeof v === 'string' ? scrubClientPii(v) : v;
    }
  }
  analyticsEventBuffer.unshift({
    event,
    properties: Object.keys(cleanProps).length > 0 ? cleanProps : undefined,
    at: new Date().toISOString(),
  });
  if (analyticsEventBuffer.length > 100) analyticsEventBuffer.pop();
  return true;
}

export function captureClientException(
  error: unknown,
  options?: {
    requestId?: string;
    code?: string;
    context?: Record<string, unknown>;
  },
): CapturedClientErrorEvent {
  const errObj = error instanceof Error ? error : new Error(String(error));
  const attachedReqId =
    options?.requestId ??
    (typeof (error as { requestId?: unknown })?.requestId === 'string'
      ? (error as { requestId: string }).requestId || undefined
      : undefined);
  const attachedCode =
    options?.code ??
    (typeof (error as { code?: unknown })?.code === 'string'
      ? (error as { code: string }).code || undefined
      : undefined);

  const event: CapturedClientErrorEvent = {
    message: scrubClientPii(errObj.message || 'Unknown client error'),
    code: attachedCode,
    requestId: attachedReqId,
    url: typeof window !== 'undefined' ? scrubClientPii(window.location.href) : undefined,
    release: runtimeConfig.release ?? 'web@1.0.0',
    stack: errObj.stack ? scrubClientPii(errObj.stack).slice(0, 1500) : undefined,
    context: scrubMetadata({
      ...options?.context,
      sentryConfigured: Boolean(runtimeConfig.sentryDsn),
      consentDecided: Boolean(getCookieConsent()),
    }),
    capturedAt: new Date().toISOString(),
  };

  capturedErrorsBuffer.unshift(event);
  if (capturedErrorsBuffer.length > 50) capturedErrorsBuffer.pop();

  if (errorReporterTransport) {
    void errorReporterTransport(event).catch(() => undefined);
  }

  return event;
}
