import { randomUUID } from 'node:crypto';

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import {
  decodeVcontractEnvelope,
  isVcontractSuccessCode,
  mapVcontractError,
  VcontractApiError,
} from './vcontract-codec';

export interface VcontractLoginResponse {
  token: string;
  expiresAt: number;
}

interface RequestOptions {
  query?: Record<string, string | number | undefined>;
  body?: unknown;
  auth?: boolean;
  retry?: boolean;
  idempotent?: boolean;
}

interface RawResponse {
  body: string;
  contentType: string;
  requestId: string;
}

interface RawBinaryResponse {
  buffer: Buffer;
  contentType: string;
  requestId: string;
}

// P5.3 — thin vContract HTTP client. It owns the base64 envelope, bearer
// token cache, timeout/backoff, a small circuit breaker and request-id logs.
// No PII, token or password is ever logged.
@Injectable()
export class VcontractClient {
  private readonly logger = new Logger(VcontractClient.name);
  private readonly baseUrl: string;
  private readonly username: string;
  private readonly password: string;
  private readonly cpCode: string;
  private readonly cpAccountCode: string;
  private readonly timeoutMs: number;
  private readonly retryAttempts: number;
  private readonly circuitFailures: number;
  private readonly circuitResetMs: number;

  private token: { value: string; expiresAt: number } | null = null;
  private loginInFlight: Promise<void> | null = null;
  private consecutiveFailures = 0;
  private circuitOpenUntil = 0;

  constructor(config: ConfigService) {
    this.baseUrl = config.get<string>('contract.vcontract.baseUrl', '').replace(/\/+$/, '');
    this.username = config.get<string>('contract.vcontract.username', '');
    this.password = config.get<string>('contract.vcontract.password', '');
    this.cpCode = config.get<string>('contract.vcontract.cpCode', '');
    this.cpAccountCode = config.get<string>('contract.vcontract.cpAccountCode', '');
    this.timeoutMs = config.get<number>('contract.vcontract.timeoutMs', 15_000);
    this.retryAttempts = config.get<number>('contract.vcontract.retryAttempts', 2);
    this.circuitFailures = config.get<number>('contract.vcontract.circuitFailures', 5);
    this.circuitResetMs = config.get<number>('contract.vcontract.circuitResetMs', 60_000);
  }

  isConfigured(): boolean {
    return Boolean(this.baseUrl && this.username && this.password && this.cpCode);
  }

  // Tests and an admin "reset session" action.
  clearToken(): void {
    this.token = null;
  }

  async login(): Promise<void> {
    if (!this.isConfigured()) {
      throw new VcontractApiError(
        'VCONTRACT_NOT_CONFIGURED',
        'Chưa cấu hình VCONTRACT_BASE_URL/USERNAME/PASSWORD/CP_CODE.',
      );
    }
    if (this.loginInFlight) return this.loginInFlight;
    this.loginInFlight = this.doLogin().finally(() => {
      this.loginInFlight = null;
    });
    return this.loginInFlight;
  }

  private async doLogin(): Promise<void> {
    const body: Record<string, unknown> = {
      username: this.username,
      password: this.password,
      isNotHuman: true,
      cpCode: this.cpCode,
    };
    if (this.cpAccountCode) body.cpAccountCode = this.cpAccountCode;
    const data = await this.request<unknown>('POST', '/api/auth/login', {
      body,
      auth: false,
      retry: true,
    });
    const token = extractToken(data);
    if (!token) {
      throw new VcontractApiError('LOGIN_NO_TOKEN', 'vContract không trả về token đăng nhập.');
    }
    this.token = { value: token, expiresAt: tokenExpiry(token) };
    this.logger.log({ requestId: randomUUID() }, 'vcontract login ok');
  }

  // ---- business calls -----------------------------------------------------

  async uploadFile(input: {
    contractCode: string;
    fileName: string;
    buffer: Buffer;
    mime?: string;
  }): Promise<string> {
    if (!input.contractCode || /\s/.test(input.contractCode)) {
      throw new VcontractApiError('INVALID_CONTRACT_CODE', 'contractCode không hợp lệ.');
    }
    const form = new FormData();
    form.append(
      'file',
      new Blob([input.buffer], { type: input.mime ?? 'application/pdf' }),
      input.fileName,
    );
    form.append('contractCode', input.contractCode);
    const data = await this.request<unknown>('POST', '/api/integration/upload/files', {
      body: form,
      retry: false,
    });
    const path = extractFilePath(data);
    if (!path) {
      throw new VcontractApiError('UPLOAD_NO_PATH', 'vContract không trả về đường dẫn file.');
    }
    return path;
  }

  async inputContract(payload: Record<string, unknown>): Promise<unknown> {
    return this.request('POST', '/api/integration/input-contract', {
      body: payload,
      retry: false,
    });
  }

  async startSignFlow(requestCode: string, contractCode: string): Promise<unknown> {
    return this.request('GET', '/api/integration/start-sign-flow', {
      query: { requestCode, contractCode },
      retry: true,
      idempotent: true,
    });
  }

  async cancel(payload: Record<string, unknown>): Promise<unknown> {
    return this.request('POST', '/api/integration/cancel', { body: payload, retry: false });
  }

  async deleteContract(payload: Record<string, unknown>): Promise<unknown> {
    return this.request('POST', '/api/integration/delete-contract', {
      body: payload,
      retry: false,
    });
  }

  async getRequestResult(requestCode: string): Promise<unknown> {
    return this.request('GET', '/api/integration/get-request-result', {
      query: { requestCode },
      retry: true,
      idempotent: true,
    });
  }

  async getContractResult(requestCode: string, contractCode: string): Promise<unknown> {
    return this.request('GET', '/api/integration/get-contract-result', {
      query: { requestCode, contractCode },
      retry: true,
      idempotent: true,
    });
  }

  async getSignLink(input: {
    requestCode: string;
    contractCode: string;
    documentNumber: string;
  }): Promise<unknown> {
    return this.request('GET', '/api/integration/get-sign-link', {
      query: {
        requestCode: input.requestCode,
        contractCode: input.contractCode,
        documentNumber: input.documentNumber,
      },
      retry: true,
      idempotent: true,
    });
  }

  async getFiles(requestCode: string, contractCode: string): Promise<RawBinaryResponse> {
    await this.ensureToken();
    const url = this.buildUrl('/api/integration/get-files', { requestCode, contractCode });
    const requestId = randomUUID();
    const startedAt = Date.now();
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${this.token?.value ?? ''}` },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      this.recordFailure();
      throw new VcontractApiError('VCONTRACT_NETWORK', 'Không tải được file từ vContract.', true);
    }
    if (!response.ok) {
      this.recordFailure();
      throw new VcontractApiError(
        `HTTP_${response.status}`,
        `vContract trả về HTTP ${response.status} khi tải file.`,
        response.status >= 500,
      );
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    this.consecutiveFailures = 0;
    this.logger.log(
      {
        requestId,
        url: safePath(url),
        status: response.status,
        bytes: buffer.length,
        durationMs: Date.now() - startedAt,
      },
      'vcontract file downloaded',
    );
    return {
      buffer,
      contentType: response.headers.get('content-type') ?? 'application/octet-stream',
      requestId,
    };
  }

  async cities(): Promise<unknown> {
    return this.request('GET', '/api/integration/cities', { retry: true, idempotent: true });
  }

  async districts(cityCode?: string): Promise<unknown> {
    return this.request('GET', '/api/integration/districts', {
      query: cityCode ? { cityCode } : undefined,
      retry: true,
      idempotent: true,
    });
  }

  async wards(districtCode?: string): Promise<unknown> {
    return this.request('GET', '/api/integration/wards', {
      query: districtCode ? { districtCode } : undefined,
      retry: true,
      idempotent: true,
    });
  }

  // ---- transport ----------------------------------------------------------

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    options: RequestOptions = {},
  ): Promise<T> {
    const auth = options.auth !== false;
    const attempts = options.retry === false ? 0 : this.retryAttempts;
    let authRetried = false;
    let attempt = 0;

    for (;;) {
      try {
        await this.assertCircuit();
        if (auth) await this.ensureToken();
        const url = this.buildUrl(path, options.query);
        const requestId = randomUUID();
        const headers: Record<string, string> = {};
        if (auth) headers.Authorization = `Bearer ${this.token?.value ?? ''}`;
        let body: string | FormData | undefined;
        if (options.body instanceof FormData) {
          body = options.body;
        } else if (options.body !== undefined) {
          headers['Content-Type'] = 'application/json';
          body = JSON.stringify(options.body);
        }
        const response = await this.fetchWithPolicy(
          url,
          { method, headers, body },
          options.idempotent === true || method === 'GET',
          requestId,
        );
        const envelope = decodeVcontractEnvelope<T>(response.body);
        if (!envelope.success || !isVcontractSuccessCode(envelope.code || '200')) {
          if (isAuthError(envelope.code) && auth && !authRetried) {
            authRetried = true;
            this.token = null;
            continue;
          }
          throw mapVcontractError(envelope.code, envelope.message);
        }
        this.consecutiveFailures = 0;
        return envelope.data;
      } catch (error) {
        const apiError = toApiError(error);
        if (isAuthError(apiError.code) && auth && !authRetried) {
          authRetried = true;
          this.token = null;
          continue;
        }
        if (!apiError.retryable || attempt >= attempts) throw apiError;
        await sleep(backoffMs(attempt));
        attempt += 1;
      }
    }
  }

  private async ensureToken(): Promise<void> {
    if (this.token && this.token.expiresAt > Date.now() + 30_000) return;
    await this.login();
  }

  private async assertCircuit(): Promise<void> {
    if (this.circuitOpenUntil > Date.now()) {
      throw new VcontractApiError(
        'VCONTRACT_CIRCUIT_OPEN',
        'Tạm dừng gọi vContract do lỗi liên tiếp. Sẽ tự thử lại sau.',
        true,
      );
    }
  }

  private async fetchWithPolicy(
    url: string,
    init: RequestInit,
    retryable: boolean,
    requestId: string,
  ): Promise<RawResponse> {
    const startedAt = Date.now();
    let response: Response;
    try {
      response = await fetch(url, { ...init, signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (error) {
      this.recordFailure();
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        { requestId, url: safePath(url), durationMs: Date.now() - startedAt, message },
        'vcontract network error',
      );
      throw new VcontractApiError('VCONTRACT_NETWORK', 'Không kết nối được vContract.', true);
    }
    const contentType = response.headers.get('content-type') ?? '';
    const body = await response.text();
    if (!response.ok) {
      this.recordFailure();
      this.logger.warn(
        {
          requestId,
          url: safePath(url),
          status: response.status,
          durationMs: Date.now() - startedAt,
        },
        'vcontract http error',
      );
      const retry =
        retryable && (response.status >= 500 || response.status === 429 || response.status === 408);
      throw new VcontractApiError(
        `HTTP_${response.status}`,
        `vContract trả về HTTP ${response.status}.`,
        retry,
      );
    }
    this.consecutiveFailures = 0;
    this.logger.log(
      {
        requestId,
        url: safePath(url),
        status: response.status,
        durationMs: Date.now() - startedAt,
      },
      'vcontract request ok',
    );
    return { body, contentType, requestId };
  }

  private recordFailure(): void {
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.circuitFailures) {
      this.circuitOpenUntil = Date.now() + this.circuitResetMs;
      this.logger.error(
        { failures: this.consecutiveFailures, openUntil: this.circuitOpenUntil },
        'vcontract circuit opened',
      );
    }
  }

  private buildUrl(path: string, query?: Record<string, string | number | undefined>): string {
    const url = new URL(`${this.baseUrl}${path}`);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined && value !== '') url.searchParams.set(key, String(value));
    }
    return url.toString();
  }
}

function extractToken(data: unknown): string | null {
  if (typeof data === 'string') return data;
  if (!data || typeof data !== 'object') return null;
  const obj = data as Record<string, unknown>;
  for (const key of ['token', 'accessToken', 'access_token', 'jwt', 'bearerToken']) {
    if (typeof obj[key] === 'string' && obj[key]) return obj[key] as string;
  }
  // Some UAT builds nest the session: { data: { token } }.
  if (obj.data && typeof obj.data === 'object') return extractToken(obj.data);
  return null;
}

function tokenExpiry(token: string): number {
  const parts = token.split('.');
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
        exp?: number;
      };
      if (payload.exp) return payload.exp * 1000 - 30_000;
    } catch {
      // Non-JWT token: fall through to the conservative TTL.
    }
  }
  return Date.now() + 8 * 3600_000;
}

export function extractFilePath(data: unknown): string | null {
  if (typeof data === 'string') return data;
  if (Array.isArray(data)) {
    for (const item of data) {
      const path = extractFilePath(item);
      if (path) return path;
    }
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const obj = data as Record<string, unknown>;
  for (const key of ['path', 'filePath', 'fileUrl', 'url', 'key']) {
    if (typeof obj[key] === 'string' && obj[key]) return obj[key] as string;
  }
  for (const value of Object.values(obj)) {
    if (value && typeof value === 'object') {
      const path = extractFilePath(value);
      if (path) return path;
    }
  }
  return null;
}

export function extractSignUrl(data: unknown): string | null {
  if (typeof data === 'string' && /^https?:\/\//i.test(data)) return data;
  if (!data || typeof data !== 'object') return null;
  const obj = data as Record<string, unknown>;
  for (const key of ['signUrl', 'url', 'link', 'redirectUrl']) {
    if (typeof obj[key] === 'string' && obj[key]) return obj[key] as string;
  }
  for (const value of Object.values(obj)) {
    if (value && typeof value === 'object') {
      const url = extractSignUrl(value);
      if (url) return url;
    }
  }
  return null;
}

function isAuthError(code: string): boolean {
  const normalized = code.toLowerCase();
  return (
    normalized === '0x00111' ||
    normalized === '0x00109' ||
    normalized === '0x00110' ||
    normalized === '0x002209' ||
    normalized === '0x002221' ||
    normalized === '0x002223' ||
    normalized === 'unauthorized' ||
    normalized === 'http_401' ||
    normalized === 'http_403'
  );
}

function toApiError(error: unknown): VcontractApiError {
  if (error instanceof VcontractApiError) return error;
  const message = error instanceof Error ? error.message : String(error);
  return new VcontractApiError('VCONTRACT_UNKNOWN', message, false);
}

function safePath(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.pathname;
  } catch {
    return url;
  }
}

function backoffMs(attempt: number): number {
  return Math.min(30_000, 500 * 2 ** attempt);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
