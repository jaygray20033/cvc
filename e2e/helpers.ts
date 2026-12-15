import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { deflateSync } from 'node:zlib';

import { expect, type Page } from '@playwright/test';

export const API_BASE = process.env.E2E_API_URL ?? 'http://localhost:3000';
export const APP_BASE = process.env.E2E_APP_URL ?? 'http://localhost:5180';
export const MAILPIT_BASE = process.env.E2E_MAILPIT_URL ?? 'http://localhost:8026';

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  _cacheKey?: string;
  user?: {
    id: string;
    email: string;
    roles?: string[];
  };
}

export interface ApiResponse<T = Record<string, unknown>> {
  status: number;
  ok: boolean;
  body: T;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const sessionCache = new Map<string, AuthSession>();
const SESSION_CACHE_FILE = path.join(os.tmpdir(), 'cvc-playwright-e2e-sessions.json');
let reqCounter = 1;

function loadDiskSessions(): Record<string, { savedAt: number; session: AuthSession }> {
  try {
    if (!fs.existsSync(SESSION_CACHE_FILE)) return {};
    return JSON.parse(fs.readFileSync(SESSION_CACHE_FILE, 'utf8')) as Record<
      string,
      { savedAt: number; session: AuthSession }
    >;
  } catch {
    return {};
  }
}

function saveDiskSession(key: string, session: AuthSession): void {
  try {
    const all = loadDiskSessions();
    all[key] = { savedAt: Date.now(), session };
    fs.writeFileSync(SESSION_CACHE_FILE, JSON.stringify(all), 'utf8');
  } catch {
    // ignore cache write issues
  }
}

function nextClientIp(): string {
  const n = reqCounter++;
  const octet3 = 10 + (Math.floor(n / 40) % 200);
  const octet4 = 10 + (n % 200);
  return `10.88.${octet3}.${octet4}`;
}

export async function apiFetch<T = Record<string, unknown>>(
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    idempotencyKey?: string;
    headers?: Record<string, string>;
  } = {},
): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = {
    'x-forwarded-for': nextClientIp(),
    ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
    ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
    ...(options.idempotencyKey ? { 'idempotency-key': options.idempotencyKey } : {}),
    ...(options.headers ?? {}),
  };

  const res = await fetch(`${API_BASE}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });

  const text = await res.text();
  let parsed: unknown = {};
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { raw: text };
    }
  }
  return {
    status: res.status,
    ok: res.ok,
    body: parsed as T,
  };
}

export async function loginViaOtp(email: string): Promise<AuthSession> {
  const reqRes = await apiFetch('/api/v1/auth/otp/request', {
    method: 'POST',
    body: { email },
  });
  if (!reqRes.ok) {
    throw new Error(
      `OTP request failed for ${email}: ${reqRes.status} ${JSON.stringify(reqRes.body)}`,
    );
  }

  let code: string | null = null;
  for (let attempt = 0; attempt < 25; attempt++) {
    await sleep(500);
    const listRes = await fetch(`${MAILPIT_BASE}/api/v1/messages?limit=15`);
    if (!listRes.ok) continue;
    const listJson = (await listRes.json()) as {
      messages?: Array<{ ID: string; To?: Array<{ Address?: string }> }>;
    };
    const msg = (listJson.messages ?? []).find((m) =>
      (m.To ?? []).some((to) => String(to.Address ?? '').toLowerCase() === email.toLowerCase()),
    );
    if (!msg) continue;

    const detailRes = await fetch(`${MAILPIT_BASE}/api/v1/message/${msg.ID}`);
    if (!detailRes.ok) continue;
    const detail = (await detailRes.json()) as {
      Text?: string;
      Snippet?: string;
      HTML?: string;
    };
    const combined = `${detail.Text ?? ''} ${detail.Snippet ?? ''} ${detail.HTML ?? ''}`;
    const match = combined.match(/\b(\d{6})\b/);
    if (match) {
      code = match[1];
      break;
    }
  }

  if (!code) {
    throw new Error(`Could not locate 6-digit OTP in Mailpit for ${email}`);
  }

  const verifyRes = await apiFetch<AuthSession>('/api/v1/auth/otp/verify', {
    method: 'POST',
    body: { email, code },
  });
  if (!verifyRes.ok) {
    throw new Error(
      `OTP verify failed for ${email}: ${verifyRes.status} ${JSON.stringify(verifyRes.body)}`,
    );
  }
  return verifyRes.body;
}

export async function loginApi(email: string, password = 'Dev@123456'): Promise<AuthSession> {
  const cacheKey = `${email.toLowerCase()}::${password}`;
  const cached = sessionCache.get(cacheKey);
  if (cached) {
    cached._cacheKey = cacheKey;
    return cached;
  }
  const disk = loadDiskSessions()[cacheKey];
  if (disk && Date.now() - disk.savedAt < 10 * 60_000) {
    disk.session._cacheKey = cacheKey;
    sessionCache.set(cacheKey, disk.session);
    return disk.session;
  }
  const res = await apiFetch<AuthSession>('/api/v1/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  if (res.status === 403) {
    const otpSession = await loginViaOtp(email);
    otpSession._cacheKey = cacheKey;
    sessionCache.set(cacheKey, otpSession);
    saveDiskSession(cacheKey, otpSession);
    return otpSession;
  }
  if (!res.ok) {
    throw new Error(`Login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  }
  res.body._cacheKey = cacheKey;
  sessionCache.set(cacheKey, res.body);
  saveDiskSession(cacheKey, res.body);
  return res.body;
}

export async function mountBrowserSession(page: Page, session: AuthSession): Promise<void> {
  // For non-OTP accounts, mint a fresh dedicated login token so browser refresh rotation never invalidates cached tokens
  let activeRefresh = session.refreshToken;
  const key = session._cacheKey ?? '';
  const emailPart = key.split('::')[0] ?? '';
  const isStaffOtp = /^(admin|sales|inspector)@/i.test(emailPart);
  if (emailPart && !isStaffOtp && key.endsWith('::Dev@123456')) {
    const fresh = await apiFetch<AuthSession>('/api/v1/auth/login', {
      method: 'POST',
      body: { email: emailPart, password: 'Dev@123456' },
    });
    if (fresh.ok && fresh.body.refreshToken) {
      activeRefresh = fresh.body.refreshToken;
    }
  }

  await page.context().clearCookies();
  await page.context().addCookies([
    {
      name: 'cvc_cookie_consent',
      value: 'essential',
      url: APP_BASE,
    },
  ]);
  // Use /offline (lightweight public route that never redirects authenticated users like /login does)
  await page.goto('/offline', { waitUntil: 'domcontentloaded' });
  await page.evaluate((refreshToken) => {
    window.sessionStorage.clear();
    window.sessionStorage.setItem('cvc.session.refresh', refreshToken);
  }, activeRefresh);
  await page.reload({ waitUntil: 'networkidle' });
  const rotatedRefresh = await page.evaluate(() =>
    window.sessionStorage.getItem('cvc.session.refresh'),
  );
  if (isStaffOtp && rotatedRefresh && key) {
    session.refreshToken = rotatedRefresh;
    sessionCache.set(key, session);
    saveDiskSession(key, session);
  }
}

export async function createOpenCampaign(token: string, label: string) {
  const products = await apiFetch<{ items: Array<{ id: string }> }>(
    '/api/v1/public/products?limit=1',
  );
  expect(products.ok, JSON.stringify(products.body)).toBe(true);
  const productId = products.body.items[0]?.id;
  if (!productId) throw new Error('Thiếu sản phẩm đã xuất bản để tạo lô kiểm thử.');

  const capacity = 2;
  const unitPrice = 100_000;
  const campaign = await apiFetch<{ id: string }>('/api/v1/admin/campaigns', {
    method: 'POST',
    token,
    body: {
      name: `${label} ${randomUUID().slice(0, 8)}`,
      capacity,
      costPrice: unitPrice,
      retailPrice: 130_000,
      currency: 'VND',
      participantShareRate: 0.2,
      retailerShareRate: 0.1,
      cvcFeeRate: 0.1,
      depositRate: 1,
      returnAfterDays: 45,
      returnBonusRate: 0.03,
      deadline: new Date(Date.now() + 5 * 86_400_000).toISOString(),
      lines: [{ productId, plannedQty: capacity, unitPrice }],
    },
  });
  expect(campaign.ok, JSON.stringify(campaign.body)).toBe(true);
  const published = await apiFetch(`/api/v1/admin/campaigns/${campaign.body.id}/publish`, {
    method: 'POST',
    token,
    body: {},
  });
  expect(published.ok, JSON.stringify(published.body)).toBe(true);
  return { id: campaign.body.id, capacity, unitPrice };
}

export async function signParticipationManually(
  token: string,
  participationId: string,
): Promise<void> {
  const contract = await apiFetch<{ id: string; parties: Array<{ id: string }> }>(
    '/api/v1/admin/contracts/from-owner',
    { method: 'POST', token, body: { ownerType: 'participation', ownerId: participationId } },
  );
  expect(contract.ok, JSON.stringify(contract.body)).toBe(true);
  expect(contract.body.parties.length).toBeGreaterThan(0);
  const contractPath = '/api/v1/admin/contracts/' + contract.body.id;
  const pdf = Buffer.from(
    `%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n% pt-${randomUUID()}\n%%EOF\n`,
    'utf8',
  );
  const slot = await apiFetch<{ fileId: string; uploadUrl: string }>('/api/v1/files/presign', {
    method: 'POST',
    token,
    body: {
      purpose: 'general',
      filename: 'signed-participation.pdf',
      mime: 'application/pdf',
      sizeBytes: pdf.length,
    },
  });
  expect(slot.ok, JSON.stringify(slot.body)).toBe(true);
  const uploadStatus = await putPresignedS3(slot.body.uploadUrl, pdf, 'application/pdf');
  expect(uploadStatus).toBeGreaterThanOrEqual(200);
  expect(uploadStatus).toBeLessThan(300);

  for (const [path, body] of [
    ['/api/v1/files/' + slot.body.fileId + '/confirm', {}],
    [contractPath + '/send', {}],
    [contractPath + '/signed-file', { fileId: slot.body.fileId, note: 'Thỏa thuận đã ký E2E' }],
  ] as const) {
    const result = await apiFetch(path, { method: 'POST', token, body });
    expect(result.ok, JSON.stringify(result.body)).toBe(true);
  }
  for (const party of contract.body.parties) {
    const result = await apiFetch(contractPath + '/parties/' + party.id + '/confirm', {
      method: 'POST',
      token,
      body: { note: 'Đã kiểm tra chữ ký' },
    });
    expect(result.ok, JSON.stringify(result.body)).toBe(true);
  }
}

/**
 * Generates a unique, valid 420x420 RGB PNG buffer whose pixel data encodes `tag`
 * so `sharp` validation (minWidth/minHeight) and post-compression SHA-256 uniqueness always pass.
 */
export function makeUniquePngBuffer(
  tag = randomUUID(),
  width = 420,
  height = 420,
): { buffer: Buffer; sha256: string } {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c = crcTable[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
  };

  const seed = createHash('sha256').update(tag).digest();
  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter type 0 (None)
    for (let x = 0; x < width; x++) {
      const idx = rowStart + 1 + x * 3;
      const s = seed[(x + y * 7) % seed.length]!;
      raw[idx] = (x + s) & 0xff;
      raw[idx + 1] = (y + seed[(x * 3 + y) % seed.length]!) & 0xff;
      raw[idx + 2] = (x ^ y ^ s) & 0xff;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type RGB
  const idatData = deflateSync(raw, { level: 6 });

  const png = Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', idatData),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  const sha256 = createHash('sha256').update(png).digest('hex');
  return { buffer: png, sha256 };
}

export async function putPresignedS3(
  uploadUrl: string,
  buffer: Buffer,
  mime: string,
  extraHeaders: Record<string, string> = {},
): Promise<number> {
  const parsed = new URL(uploadUrl);
  if (parsed.pathname.startsWith('/signed-media/')) {
    const res = await fetch(parsed, {
      method: 'PUT',
      headers: { 'Content-Type': mime, ...extraHeaders },
      body: new Uint8Array(buffer),
      redirect: 'error',
    });
    await res.body?.cancel();
    return res.status;
  }
  const connectHost = parsed.hostname === 'seaweedfs' ? '127.0.0.1' : parsed.hostname;
  const connectPort = Number(parsed.port || 9000);
  return new Promise<number>((resolve, reject) => {
    const req = http.request(
      {
        hostname: connectHost,
        port: connectPort,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'PUT',
        headers: {
          Host: parsed.host,
          'Content-Type': mime,
          'Content-Length': buffer.length,
          ...extraHeaders,
        },
      },
      (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode ?? 0));
      },
    );
    req.on('error', reject);
    req.write(buffer);
    req.end();
  });
}

export async function uploadReadyPng(
  token: string,
  purpose: string,
  fileName = `proof-${randomUUID().slice(0, 8)}.png`,
): Promise<{ fileObjectId: string; sha256: string }> {
  const { buffer, sha256 } = makeUniquePngBuffer();
  const presign = await apiFetch<{
    fileId?: string;
    id?: string;
    uploadUrl: string;
    headers?: Record<string, string>;
  }>('/api/v1/files/presign', {
    method: 'POST',
    token,
    body: {
      purpose,
      filename: fileName,
      mime: 'image/png',
      sizeBytes: buffer.length,
    },
  });
  if (!presign.ok) {
    throw new Error(
      `Presign failed (${purpose}): ${presign.status} ${JSON.stringify(presign.body)}`,
    );
  }

  const fileId = presign.body.fileId ?? presign.body.id ?? '';
  const putStatus = await putPresignedS3(
    presign.body.uploadUrl,
    buffer,
    'image/png',
    presign.body.headers ?? {},
  );
  if (putStatus < 200 || putStatus >= 300) {
    throw new Error(`S3 PUT failed: ${putStatus}`);
  }

  const confirm = await apiFetch<{ id: string }>(`/api/v1/files/${fileId}/confirm`, {
    method: 'POST',
    token,
    body: {},
  });
  if (!confirm.ok) {
    throw new Error(`Confirm file failed: ${confirm.status} ${JSON.stringify(confirm.body)}`);
  }
  return { fileObjectId: fileId, sha256 };
}

export async function assertNoHorizontalOverflow360px(page: Page, label: string): Promise<void> {
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(450);
  const metrics = await page.evaluate(() => ({
    innerWidth: window.innerWidth,
    docScrollWidth: document.documentElement.scrollWidth,
  }));
  expect(metrics.innerWidth, `[${label}] viewport width should be 360px`).toBe(360);
  expect(
    metrics.docScrollWidth,
    `[${label}] page overflowed horizontally at 360px (${metrics.docScrollWidth}px > 362px)`,
  ).toBeLessThanOrEqual(362);
}
