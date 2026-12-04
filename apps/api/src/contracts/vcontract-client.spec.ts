import { ConfigService } from '@nestjs/config';

import { extractFilePath, extractSignUrl, VcontractClient } from './vcontract-client';
import { toStatusResult } from './vcontract-contract.provider';

// P5.3 — HTTP client contract with a mocked fetch. No real vContract call and
// no credentials are ever printed.
const CONFIG: Record<string, unknown> = {
  'contract.vcontract.baseUrl': 'https://vcontract.test',
  'contract.vcontract.username': 'svc-user',
  'contract.vcontract.password': 'svc-pass',
  'contract.vcontract.cpCode': 'CP-1',
  'contract.vcontract.cpAccountCode': 'VCONTRACT',
  'contract.vcontract.timeoutMs': 1000,
  'contract.vcontract.retryAttempts': 1,
  'contract.vcontract.circuitFailures': 5,
  'contract.vcontract.circuitResetMs': 60_000,
};

function configService(): ConfigService {
  return {
    get: (key: string, fallback?: unknown) => CONFIG[key] ?? fallback,
  } as unknown as ConfigService;
}

function envelope(body: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(body), 'utf8').toString('base64');
}

function mockFetchOnce(body: string, status = 200): void {
  (global.fetch as jest.Mock).mockResolvedValueOnce(
    new Response(body, { status, headers: { 'content-type': 'application/json' } }),
  );
}

describe('VcontractClient (P5.3)', () => {
  const originalFetch = global.fetch;
  let client: VcontractClient;

  beforeEach(() => {
    global.fetch = jest.fn();
    client = new VcontractClient(configService());
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  it('logs in once and reuses the bearer token', async () => {
    mockFetchOnce(envelope({ code: '200', success: true, data: { token: 'token-1' } }));
    mockFetchOnce(envelope({ code: '200', success: true, data: [{ code: '01', name: 'Hà Nội' }] }));
    mockFetchOnce(envelope({ code: '200', success: true, data: [{ code: '01', name: 'Hà Nội' }] }));

    await expect(client.cities()).resolves.toEqual([{ code: '01', name: 'Hà Nội' }]);
    await expect(client.cities()).resolves.toEqual([{ code: '01', name: 'Hà Nội' }]);

    expect(global.fetch).toHaveBeenCalledTimes(3);
    const loginCall = (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit];
    expect(loginCall[0]).toContain('/api/auth/login');
    const businessCall = (global.fetch as jest.Mock).mock.calls[2] as [string, RequestInit];
    expect((businessCall[1].headers as Record<string, string>).Authorization).toBe(
      'Bearer token-1',
    );
    // The raw password must never appear in the URL or headers.
    expect(loginCall[0]).not.toContain('svc-pass');
    expect(JSON.stringify(businessCall[1].headers)).not.toContain('svc-pass');
  });

  it('clears an expired session and logs in again', async () => {
    mockFetchOnce(envelope({ code: '200', success: true, data: { token: 'old-token' } }));
    mockFetchOnce(envelope({ code: '0x00111', success: false, message: 'expired' }));
    mockFetchOnce(envelope({ code: '200', success: true, data: { token: 'new-token' } }));
    mockFetchOnce(envelope({ code: '200', success: true, data: { ok: true } }));

    await expect(client.startSignFlow('REQ-1', 'CT-1')).resolves.toEqual({ ok: true });
    expect(global.fetch).toHaveBeenCalledTimes(4);
    const lastCall = (global.fetch as jest.Mock).mock.calls[3] as [string, RequestInit];
    expect((lastCall[1].headers as Record<string, string>).Authorization).toBe('Bearer new-token');
  });

  it('retries a retryable 5xx once', async () => {
    mockFetchOnce(envelope({ code: '200', success: true, data: { token: 'token-1' } }));
    mockFetchOnce('', 503);
    mockFetchOnce(envelope({ code: '200', success: true, data: { ok: true } }));

    await expect(client.startSignFlow('REQ-2', 'CT-2')).resolves.toEqual({ ok: true });
    expect(global.fetch).toHaveBeenCalledTimes(3);
  });

  it('refuses to upload an invalid contractCode before touching the network', async () => {
    await expect(
      client.uploadFile({
        contractCode: 'bad code',
        fileName: 'x.pdf',
        buffer: Buffer.from('%PDF-1.4'),
      }),
    ).rejects.toMatchObject({ code: 'INVALID_CONTRACT_CODE' });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('extracts file paths and sign links from nested payloads', () => {
    expect(extractFilePath({ data: [{ path: '/files/a.pdf' }] })).toBe('/files/a.pdf');
    expect(extractFilePath({ filePath: '/files/b.pdf' })).toBe('/files/b.pdf');
    expect(extractSignUrl({ data: { signUrl: 'https://sign.test/abc' } })).toBe(
      'https://sign.test/abc',
    );
  });

  it('maps get-contract-result payloads to the provider status', () => {
    expect(toStatusResult({ contract: { contractStatus: 'FINISHED' } })).toMatchObject({
      status: 'FINISHED',
      providerStatus: 'FINISHED',
    });
    expect(toStatusResult({ contractStatus: 'PROCESSING', signUrl: 'https://x' })).toMatchObject({
      status: 'PROCESSING',
      signUrl: 'https://x',
    });
  });
});
