import { ConfigService } from '@nestjs/config';

import { VcontractClient } from './vcontract-client';
import { VcontractApiError } from './vcontract-codec';

function buildConfig(overrides: Record<string, unknown> = {}): ConfigService {
  const values: Record<string, unknown> = {
    'contract.vcontract.baseUrl': 'https://vcontract-fault.test',
    'contract.vcontract.username': 'cvc-svc',
    'contract.vcontract.password': 'secret-not-logged',
    'contract.vcontract.cpCode': 'CVC-CP',
    'contract.vcontract.cpAccountCode': 'CVC-ACC',
    'contract.vcontract.timeoutMs': 250,
    'contract.vcontract.retryAttempts': 1,
    'contract.vcontract.circuitFailures': 3,
    'contract.vcontract.circuitResetMs': 5_000,
    ...overrides,
  };
  return {
    get: (key: string, fallback?: unknown) => (values[key] !== undefined ? values[key] : fallback),
  } as unknown as ConfigService;
}

function envelope(payload: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
}

function okResponse(data: unknown): Response {
  return new Response(envelope({ code: '200', success: true, data }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

describe('T9 — VcontractClient Fault Injection Unit Suite (Timeout / Slow / 5xx / Circuit Breaker)', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = jest.fn();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  it('attaches AbortSignal.timeout and maps request timeout / AbortError on POST without duplicating non-idempotent writes', async () => {
    const client = new VcontractClient(buildConfig({ 'contract.vcontract.timeoutMs': 40 }));
    const fetchMock = global.fetch as jest.Mock;

    // 1st call: login succeeds
    fetchMock.mockResolvedValueOnce(okResponse({ token: 'tok-timeout-1' }));
    // 2nd call: inputContract hangs past AbortSignal.timeout(40)
    fetchMock.mockImplementationOnce((_url: string, init?: RequestInit) => {
      expect(init?.signal).toBeDefined();
      return new Promise<Response>((_resolve, reject) => {
        const sig = init?.signal;
        if (sig?.aborted) {
          reject(sig.reason ?? new DOMException('The operation timed out.', 'TimeoutError'));
          return;
        }
        sig?.addEventListener('abort', () => {
          reject(sig.reason ?? new DOMException('The operation timed out.', 'TimeoutError'));
        });
      });
    });

    await expect(
      client.inputContract({ requestCode: 'REQ-TO-1', contractList: [] }),
    ).rejects.toMatchObject({
      name: 'VcontractApiError',
      code: 'VCONTRACT_NETWORK',
      retryable: true,
    });

    // Login (1) + non-retryable POST inputContract (1) = 2 calls total (never retried!)
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('allows a slow response that completes within timeoutMs budget to succeed cleanly', async () => {
    const client = new VcontractClient(buildConfig({ 'contract.vcontract.timeoutMs': 500 }));
    const fetchMock = global.fetch as jest.Mock;

    fetchMock.mockResolvedValueOnce(okResponse({ token: 'tok-slow-ok' }));
    fetchMock.mockImplementationOnce(async (_url: string, init?: RequestInit) => {
      expect(init?.signal).toBeDefined();
      await new Promise((resolve) => setTimeout(resolve, 35));
      expect(init?.signal?.aborted).toBe(false);
      return okResponse({ contractStatus: 'PROCESSING', signUrl: 'https://sign.test/slow-ok' });
    });

    const result = await client.getContractResult('REQ-SLOW', 'CT-SLOW');
    expect(result).toEqual({
      contractStatus: 'PROCESSING',
      signUrl: 'https://sign.test/slow-ok',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([500, 502, 504])(
    'maps HTTP %i on non-retryable POST endpoints (uploadFile, inputContract, cancel, deleteContract) to non-retryable HTTP_%i without retrying',
    async (status) => {
      const client = new VcontractClient(
        buildConfig({
          'contract.vcontract.retryAttempts': 2,
          'contract.vcontract.circuitFailures': 10,
        }),
      );
      const fetchMock = global.fetch as jest.Mock;

      // Pre-authenticate once, then inject 5xx on each non-retryable POST
      fetchMock.mockResolvedValueOnce(okResponse({ token: `tok-${status}` }));

      for (const action of [
        () =>
          client.uploadFile({
            contractCode: `CT-${status}`,
            fileName: 'contract.pdf',
            buffer: Buffer.from('%PDF-1.4 mock'),
          }),
        () => client.inputContract({ requestCode: `REQ-${status}` }),
        () => client.cancel({ requestCode: `REQ-${status}`, contractCode: `CT-${status}` }),
        () => client.deleteContract({ requestCode: `REQ-${status}`, contractCode: `CT-${status}` }),
      ]) {
        fetchMock.mockResolvedValueOnce(new Response('upstream gateway error', { status }));
        let caught: unknown;
        try {
          await action();
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(VcontractApiError);
        expect(caught).toMatchObject({
          code: `HTTP_${status}`,
          retryable: false,
        });
      }

      // 1 login + 4 single-shot POSTs = 5 total calls (0 retries on POST!)
      expect(fetchMock).toHaveBeenCalledTimes(5);
    },
  );

  it('opens the circuit breaker (VCONTRACT_CIRCUIT_OPEN) after circuitFailures consecutive errors and recovers after circuitResetMs', async () => {
    let fakeNow = 1_700_000_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => fakeNow);

    const client = new VcontractClient(
      buildConfig({
        'contract.vcontract.retryAttempts': 0,
        'contract.vcontract.circuitFailures': 3,
        'contract.vcontract.circuitResetMs': 5_000,
      }),
    );
    const fetchMock = global.fetch as jest.Mock;

    // Seed valid bearer token with 8-hour TTL so business calls go straight to integration endpoint
    fetchMock.mockResolvedValueOnce(okResponse({ token: 'tok-cb' }));
    await client.login();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 3 consecutive failures: 502 -> 504 -> network timeout
    fetchMock.mockResolvedValueOnce(new Response('Bad Gateway', { status: 502 }));
    await expect(client.inputContract({ requestCode: 'CB-1' })).rejects.toMatchObject({
      code: 'HTTP_502',
    });

    fetchMock.mockResolvedValueOnce(new Response('Gateway Timeout', { status: 504 }));
    await expect(client.inputContract({ requestCode: 'CB-2' })).rejects.toMatchObject({
      code: 'HTTP_504',
    });

    fetchMock.mockRejectedValueOnce(new DOMException('Timed out', 'TimeoutError'));
    await expect(client.inputContract({ requestCode: 'CB-3' })).rejects.toMatchObject({
      code: 'VCONTRACT_NETWORK',
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);

    // 4th call while circuit is open MUST fail fast with VCONTRACT_CIRCUIT_OPEN without calling fetch!
    fakeNow += 1_000; // 1s < 5s reset window
    await expect(client.getContractResult('CB-4', 'CT-CB-4')).rejects.toMatchObject({
      code: 'VCONTRACT_CIRCUIT_OPEN',
      retryable: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);

    // Advance clock past circuitResetMs (5_000ms) -> half-open probe succeeds and closes circuit!
    fakeNow += 5_000;
    fetchMock.mockResolvedValueOnce(okResponse({ contractStatus: 'FINISHED' }));
    await expect(client.getContractResult('CB-4', 'CT-CB-4')).resolves.toEqual({
      contractStatus: 'FINISHED',
    });
    expect(fetchMock).toHaveBeenCalledTimes(5);

    // Subsequent single failure does NOT immediately re-open circuit (consecutiveFailures was reset to 0)
    fetchMock.mockResolvedValueOnce(new Response('Transient 502', { status: 502 }));
    await expect(client.inputContract({ requestCode: 'CB-5' })).rejects.toMatchObject({
      code: 'HTTP_502',
    });
    fetchMock.mockResolvedValueOnce(okResponse({ contractStatus: 'PROCESSING' }));
    await expect(client.getContractResult('CB-5', 'CT-CB-5')).resolves.toEqual({
      contractStatus: 'PROCESSING',
    });
  });
});
