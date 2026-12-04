import {
  extractCallbackFields,
  statusFromProviderResult,
  statusFromProviderStatus,
} from './contracts.service';
import {
  decodeVcontractEnvelope,
  encodeVcontractEnvelope,
  isTerminalContractStatus,
  isVcontractSuccessCode,
  mapNotificationToContractStatus,
  mapVcontractError,
  normalizeProviderContractStatus,
} from './vcontract-codec';

// P5.3 — pure wire-format tests. No network, no DB.
describe('vContract codec (P5.3)', () => {
  it('decodes a raw JSON envelope', () => {
    const envelope = decodeVcontractEnvelope(
      JSON.stringify({ code: '200', success: true, message: 'OK', data: { token: 't' } }),
    );
    expect(envelope.success).toBe(true);
    expect(envelope.code).toBe('200');
    expect(envelope.data).toEqual({ token: 't' });
  });

  it('decodes a base64 JSON envelope with whitespace and URL-safe characters', () => {
    const base64 = Buffer.from(
      JSON.stringify({ code: 200, message: 'OK', data: { requestCode: 'REQ-1' } }),
      'utf8',
    )
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
    const envelope = decodeVcontractEnvelope(`\n${base64}\n`);
    expect(envelope.success).toBe(true);
    expect(envelope.data).toEqual({ requestCode: 'REQ-1' });
  });

  it('accepts a raw payload with no code when data is present', () => {
    const envelope = decodeVcontractEnvelope(JSON.stringify({ data: { path: '/file.pdf' } }));
    expect(envelope.success).toBe(true);
    expect(envelope.data).toEqual({ path: '/file.pdf' });
  });

  it('rejects an empty or non-JSON response instead of guessing', () => {
    expect(() => decodeVcontractEnvelope('')).toThrow('rỗng');
    expect(() => decodeVcontractEnvelope('not base64 at all')).toThrow('không phải JSON/base64');
  });

  it('encodes the callback response envelope as base64', () => {
    const encoded = encodeVcontractEnvelope({ code: '200', success: true, message: 'OK' });
    const decoded = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
    expect(decoded).toEqual({ code: '200', success: true, message: 'OK' });
  });

  it('recognises success codes case-insensitively', () => {
    for (const code of ['200', 'OK', 'success', '0']) {
      expect(isVcontractSuccessCode(code)).toBe(true);
    }
    expect(isVcontractSuccessCode('0x10012')).toBe(false);
  });

  it('maps known provider errors to Vietnamese messages and retryability', () => {
    expect(mapVcontractError('0x00110', '').message).toContain('Sai tài khoản');
    expect(mapVcontractError('0x002209', '').retryable).toBe(true);
    expect(mapVcontractError('0x10012', '').message).toContain('trùng');
    expect(mapVcontractError('0x00999', 'fallback').message).toBe('fallback');
  });

  it('maps provider contract statuses to the internal state hints', () => {
    expect(normalizeProviderContractStatus('DRAFT')).toBe('DRAFT');
    expect(normalizeProviderContractStatus('processing')).toBe('PROCESSING');
    expect(normalizeProviderContractStatus('FINISHED')).toBe('FINISHED');
    expect(normalizeProviderContractStatus('SIGNED')).toBe('FINISHED');
    expect(normalizeProviderContractStatus('CANCEL')).toBe('CANCEL');
    expect(normalizeProviderContractStatus('something')).toBe('UNKNOWN');
  });

  it('maps create/process notifications without inventing progress', () => {
    expect(mapNotificationToContractStatus('CREATE_NOTI', 'DONE_DRAFT')).toBe('PENDING_SIGNATURE');
    expect(mapNotificationToContractStatus('CREATE_NOTI', 'ERROR')).toBe('REJECTED');
    expect(mapNotificationToContractStatus('PROCESS_NOTI', 'CUSTOMER_SIGNED')).toBe(
      'PARTIALLY_SIGNED',
    );
    expect(mapNotificationToContractStatus('PROCESS_NOTI', 'MOIT_DONE')).toBe('SIGNED');
    expect(mapNotificationToContractStatus('PROCESS_NOTI', 'MOIT_ERROR')).toBe('REJECTED');
    expect(mapNotificationToContractStatus('PROCESS_NOTI', 'USER_CANCELLED')).toBe('CANCELLED');
    // Reminders must not move the contract.
    expect(mapNotificationToContractStatus('ACTION_NOTI', 'NEED_SIGN')).toBeNull();
  });

  it('treats PROCESSING as no local transition', () => {
    expect(statusFromProviderStatus('PROCESSING')).toBeNull();
    expect(statusFromProviderStatus('FINISHED')).toBe('SIGNED');
    expect(statusFromProviderResult('CANCEL')).toBe('CANCELLED');
    expect(statusFromProviderResult('REJECTED')).toBe('REJECTED');
  });

  it('knows which statuses are terminal', () => {
    for (const status of ['SIGNED', 'REJECTED', 'DECLINED', 'EXPIRED', 'CANCELLED']) {
      expect(isTerminalContractStatus(status)).toBe(true);
    }
    expect(isTerminalContractStatus('PENDING_SIGNATURE')).toBe(false);
    expect(isTerminalContractStatus('PARTIALLY_SIGNED')).toBe(false);
  });

  it('extracts callback fields from both flat and nested payloads', () => {
    expect(
      extractCallbackFields({
        type: 'PROCESS_NOTI',
        status: 'MOIT_DONE',
        requestCode: 'REQ-1',
        contractCode: 'CT-1',
      }),
    ).toEqual({
      notiType: 'PROCESS_NOTI',
      notiStatus: 'MOIT_DONE',
      requestCode: 'REQ-1',
      contractCode: 'CT-1',
      contractStatus: undefined,
      message: undefined,
    });

    const nested = extractCallbackFields({
      data: {
        requestCode: 'REQ-2',
        contractNo: 'CT-2',
        type: 'ACTION_NOTI',
        status: 'NEED_APROVE',
        contractStatus: 'PROCESSING',
      },
    });
    expect(nested.requestCode).toBe('REQ-2');
    expect(nested.contractCode).toBe('CT-2');
    expect(nested.notiType).toBe('ACTION_NOTI');
  });
});
