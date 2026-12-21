import type { paths as ApiPaths } from '@/api/generated/schema';
import { sessionStore } from '@/features/auth/session-store';
import { i18n } from '@/lib/i18n';
import { runtimeConfig } from '@/runtime-config';

export type { ApiPaths };

export interface ApiErrorShape {
  retryAfterSeconds?: number;
  status: number;
  code: string;
  message: string;
  details?: unknown;
  requestId?: string;
}

export class ApiClientError extends Error implements ApiErrorShape {
  readonly retryAfterSeconds?: number;
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly requestId?: string;

  constructor(shape: ApiErrorShape) {
    super(shape.message);
    this.name = 'ApiClientError';
    this.status = shape.status;
    this.code = shape.code;
    this.details = shape.details;
    this.requestId = shape.requestId;
    this.retryAfterSeconds = shape.retryAfterSeconds;
  }
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** Attach an explicit or auto-generated Idempotency-Key header (money & POS endpoints). */
  idempotent?: boolean | string;
  /** Skip Authorization header and 401 refresh loop (used for public auth endpoints). */
  skipAuth?: boolean;
  /** Maximum retries on transient 502/503/504 or network failure (only for safe/idempotent calls). */
  retries?: number;
}

const TRANSIENT_STATUSES = new Set([502, 503, 504]);

// Money & state-mutating POST prefixes that always receive an Idempotency-Key if omitted.
const AUTO_IDEMPOTENT_PATTERNS = [
  /^\/api\/v1\/orders\/[^/]+\/payments$/,
  /^\/api\/v1\/payments\//,
  /^\/api\/v1\/campaigns\/[^/]+\/participations$/,
  /^\/api\/v1\/participations\//,
  /^\/api\/v1\/me\/participations\//,
  /^\/api\/v1\/me\/returns\//,
  /^\/api\/v1\/me\/withdrawals/,
  /^\/api\/v1\/retail\/registrations/,
  /^\/api\/v1\/retail\/sales/,
  /^\/api\/v1\/retail\/settlements\//,
  /^\/api\/v1\/retail\/returns/,
  /^\/api\/v1\/allocations\//,
  /^\/api\/v1\/transfers/,
  /^\/api\/v1\/inventory\//,
  /^\/api\/v1\/withdrawals/,
  /^\/api\/v1\/payouts/,
  /^\/api\/v1\/admin\/payments\//,
  /^\/api\/v1\/admin\/payouts/,
  /^\/api\/v1\/admin\/withdrawals\//,
  /^\/api\/v1\/admin\/campaigns\/[^/]+\/(close|cancel|receive-goods)$/,
  /^\/api\/v1\/admin\/inventory\//,
  /^\/api\/v1\/admin\/allocations/,
  /^\/api\/v1\/admin\/retail-returns\//,
  /^\/api\/v1\/admin\/returns\//,
  /^\/api\/v1\/admin\/settlements/,
  /^\/api\/v1\/admin\/reconciliation\//,
  /^\/api\/v1\/admin\/fx-/,
];

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function resolveUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = runtimeConfig.apiUrl.replace(/\/+$/, '');
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${base}${normalized}`;
}

function shouldAutoIdempotency(method: string, path: string): boolean {
  if (method !== 'POST') return false;
  return AUTO_IDEMPOTENT_PATTERNS.some((re) => re.test(path));
}

async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true },
    );
  });
}

let inflightRefresh: Promise<string | null> | null = null;

/**
 * Single-flight refresh token rotation via POST /api/v1/auth/refresh.
 */
export async function refreshAccessTokenSingleFlight(): Promise<string | null> {
  if (inflightRefresh) return inflightRefresh;
  const refreshToken = sessionStore.getRefreshToken();
  if (!refreshToken) return null;

  inflightRefresh = (async () => {
    try {
      const response = await fetch(resolveUrl('/api/v1/auth/refresh'), {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ refreshToken }),
      });
      // An old tab request must not restore a signed-out account or clear a new login.
      if (sessionStore.getRefreshToken() !== refreshToken) return null;
      if (response.status === 429) throw await parseErrorResponse(response);
      if (!response.ok) {
        sessionStore.clearAllTabs();
        return null;
      }
      const data = (await response.json()) as {
        accessToken?: string;
        refreshToken?: string;
      };
      if (sessionStore.getRefreshToken() !== refreshToken) return null;
      if (!data.accessToken) {
        sessionStore.clearAllTabs();
        return null;
      }
      sessionStore.setTokens(data.accessToken, data.refreshToken ?? refreshToken, true);
      return data.accessToken;
    } catch (error) {
      if (error instanceof ApiClientError) throw error;
      return null;
    } finally {
      inflightRefresh = null;
    }
  })();

  return inflightRefresh;
}

function retryAfterSeconds(value: string | null): number {
  if (!value) return 60;
  const seconds = /^\d+$/.test(value)
    ? Number(value)
    : Math.ceil((Date.parse(value) - Date.now()) / 1000);
  return Number.isFinite(seconds) && seconds >= 0 && seconds <= 86400 ? Math.max(1, seconds) : 60;
}

async function parseErrorResponse(res: Response): Promise<ApiClientError> {
  const headerReqId = res.headers.get('x-request-id') ?? undefined;
  let payload: Record<string, unknown> | null = null;
  try {
    payload = (await res.json()) as Record<string, unknown>;
  } catch {
    payload = null;
  }
  const code =
    typeof payload?.code === 'string'
      ? payload.code
      : res.status === 401
        ? 'UNAUTHORIZED'
        : res.status === 403
          ? 'FORBIDDEN'
          : res.status === 404
            ? 'NOT_FOUND'
            : res.status === 429
              ? 'RATE_LIMITED'
              : `HTTP_${res.status}`;
  const message =
    typeof payload?.message === 'string'
      ? payload.message
      : res.status >= 500
        ? i18n.t('errors.serverErrorBody')
        : i18n.t('errors.unexpectedError');
  const requestId = typeof payload?.requestId === 'string' ? payload.requestId : headerReqId;

  return new ApiClientError({
    status: res.status,
    retryAfterSeconds:
      res.status === 429 ? retryAfterSeconds(res.headers.get('Retry-After')) : undefined,
    code,
    message,
    details: payload?.details,
    requestId,
  });
}

/**
 * F8 — Central HTTP client for the entire frontend.
 * Handles auth headers, 401 refresh, Idempotency-Key, AbortSignal cancellation,
 * conditional retry on safe/idempotent calls, and normalized `{ code, message, requestId }` errors.
 */
export async function apiRequest<TResponse = unknown>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<TResponse> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...options.headers,
  };

  if (options.idempotent || shouldAutoIdempotency(method, path)) {
    const key =
      typeof options.idempotent === 'string'
        ? options.idempotent
        : (headers['Idempotency-Key'] ?? generateUuid());
    headers['Idempotency-Key'] = key;
  }

  const canRetry = method === 'GET' || Boolean(headers['Idempotency-Key']);
  const maxRetries = options.retries ?? (canRetry ? 2 : 0);

  let serializedBody: BodyInit | undefined;
  if (options.body !== undefined) {
    if (options.body instanceof FormData || typeof options.body === 'string') {
      serializedBody = options.body;
    } else {
      headers['Content-Type'] = headers['Content-Type'] ?? 'application/json';
      serializedBody = JSON.stringify(options.body);
    }
  }

  let attempt = 0;
  let refreshedOnce = false;

  while (true) {
    if (options.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    if (!options.skipAuth) {
      let token = sessionStore.getAccessToken();
      if (!token && sessionStore.getRefreshToken() && !refreshedOnce) {
        refreshedOnce = true;
        token = await refreshAccessTokenSingleFlight();
      }
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      } else {
        delete headers.Authorization;
      }
    }

    let response: Response;
    try {
      response = await fetch(resolveUrl(path), {
        method,
        headers,
        body: serializedBody,
        signal: options.signal,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      if (attempt < maxRetries && canRetry) {
        attempt += 1;
        await sleep(200 * 2 ** (attempt - 1), options.signal);
        continue;
      }
      throw new ApiClientError({
        status: 0,
        code: 'NETWORK_ERROR',
        message: i18n.t('errors.networkError'),
      });
    }

    if (response.status === 401 && !options.skipAuth && !refreshedOnce) {
      refreshedOnce = true;
      const newToken = await refreshAccessTokenSingleFlight();
      if (newToken) {
        continue;
      }
    }

    if (!response.ok) {
      if (TRANSIENT_STATUSES.has(response.status) && attempt < maxRetries && canRetry) {
        attempt += 1;
        await sleep(250 * 2 ** (attempt - 1), options.signal);
        continue;
      }
      throw await parseErrorResponse(response);
    }

    if (response.status === 204) {
      return undefined as TResponse;
    }
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      return (await response.json()) as TResponse;
    }
    return (await response.text()) as unknown as TResponse;
  }
}

// OpenAPI-derived typed GET helper (preserves P1.7 contract).
type GetPaths = {
  [P in keyof ApiPaths]: ApiPaths[P] extends {
    get: { responses: { 200: { content: { 'application/json': unknown } } } };
  }
    ? P
    : never;
}[keyof ApiPaths];

type GetResponse<P extends GetPaths> =
  ApiPaths[P]['get']['responses'][200]['content']['application/json'];

export function apiGetTyped<P extends GetPaths>(
  path: P,
  signal?: AbortSignal,
): Promise<GetResponse<P>> {
  return apiRequest<GetResponse<P>>(String(path), { method: 'GET', signal });
}

/**
 * Authenticated binary/CSV/PDF file download with automatic 401 refresh.
 * Kept inside api-client.ts so feature modules never call raw fetch().
 */
export async function apiDownloadBlob(
  path: string,
  signal?: AbortSignal,
  guestToken?: string,
): Promise<{ blob: Blob; filename: string }> {
  let refreshedOnce = false;
  while (true) {
    const headers: Record<string, string> = {};
    let token = guestToken ?? sessionStore.getAccessToken();
    if (guestToken === undefined && !token && sessionStore.getRefreshToken() && !refreshedOnce) {
      refreshedOnce = true;
      token = await refreshAccessTokenSingleFlight();
    }
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    let response: Response;
    try {
      response = await fetch(resolveUrl(path), {
        method: 'GET',
        headers,
        signal,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      throw new ApiClientError({
        status: 0,
        code: 'NETWORK_ERROR',
        message: i18n.t('errors.networkError'),
      });
    }

    if (guestToken === undefined && response.status === 401 && !refreshedOnce) {
      refreshedOnce = true;
      const newToken = await refreshAccessTokenSingleFlight();
      if (newToken) continue;
    }

    if (!response.ok) {
      throw await parseErrorResponse(response);
    }

    const disposition = response.headers.get('content-disposition') ?? '';
    const match = /filename="?([^";]+)"?/i.exec(disposition);
    const filename = match?.[1] ?? 'cvc-download';
    const blob = await response.blob();
    return { blob, filename };
  }
}

/**
 * Upload bytes directly to a presigned S3/SeaweedFS PUT URL with progress reporting.
 * Kept inside api-client.ts so no feature module invokes raw XHR/fetch directly.
 */
export function uploadToPresignedUrl(
  uploadUrl: string,
  file: Blob,
  mimeType: string,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (typeof XMLHttpRequest === 'undefined') {
      fetch(uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': mimeType },
        body: file,
        signal,
      })
        .then((res) => {
          if (!res.ok) {
            reject(
              new ApiClientError({
                status: res.status,
                code: 'UPLOAD_FAILED',
                message: `Upload failed (${res.status})`,
              }),
            );
            return;
          }
          onProgress?.(100);
          resolve();
        })
        .catch(reject);
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    xhr.setRequestHeader('Content-Type', mimeType);

    const onAbort = () => {
      xhr.abort();
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) {
        onProgress(Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
      }
    };
    xhr.onload = () => {
      signal?.removeEventListener('abort', onAbort);
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100);
        resolve();
      } else {
        reject(
          new ApiClientError({
            status: xhr.status,
            code: 'UPLOAD_FAILED',
            message: `Upload failed (${xhr.status})`,
          }),
        );
      }
    };
    xhr.onerror = () => {
      signal?.removeEventListener('abort', onAbort);
      reject(
        new ApiClientError({
          status: 0,
          code: 'NETWORK_ERROR',
          message: i18n.t('errors.networkError'),
        }),
      );
    };
    xhr.send(file);
  });
}
