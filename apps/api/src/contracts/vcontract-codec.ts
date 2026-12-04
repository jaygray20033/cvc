// P5.3 — vContract wire format. Every API response is a base64-encoded JSON
// envelope (`{ code, success, message, data }`). Some endpoints return a raw
// JSON body during UAT, so the decoder accepts both but never guesses twice.
export interface VcontractEnvelope<T = unknown> {
  code: string;
  success: boolean;
  message: string;
  data: T;
  raw: unknown;
}

export class VcontractApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly retryable = false,
  ) {
    super(message);
    this.name = 'VcontractApiError';
  }
}

const SUCCESS_CODES = new Set(['200', 'OK', 'SUCCESS', '0']);

export function isVcontractSuccessCode(code: string): boolean {
  return SUCCESS_CODES.has(code.toUpperCase());
}

export function decodeVcontractEnvelope<T = unknown>(input: unknown): VcontractEnvelope<T> {
  let json: unknown = input;
  if (typeof input === 'string') {
    const text = input.trim();
    if (!text) throw new VcontractApiError('INVALID_ENVELOPE', 'vContract trả về nội dung rỗng.');
    json = tryJson(text);
    if (json === undefined) {
      // Standard base64; tolerate URL-safe variants and whitespace/newlines.
      const normalized = text.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
      let decoded: string;
      try {
        decoded = Buffer.from(normalized, 'base64').toString('utf8');
      } catch {
        throw new VcontractApiError('INVALID_ENVELOPE', 'Không giải mã được phản hồi vContract.');
      }
      json = tryJson(decoded);
      if (json === undefined) {
        throw new VcontractApiError(
          'INVALID_ENVELOPE',
          'Phản hồi vContract không phải JSON/base64 hợp lệ.',
        );
      }
    }
  }

  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    throw new VcontractApiError('INVALID_ENVELOPE', 'Phản hồi vContract không phải object JSON.');
  }
  const obj = json as Record<string, unknown>;
  const rawCode = obj.code ?? obj.errorCode ?? obj.status ?? '';
  const code = typeof rawCode === 'number' ? String(rawCode) : String(rawCode);
  const success =
    obj.success === true ||
    (obj.success !== false &&
      (isVcontractSuccessCode(code) || (code === '' && obj.data !== undefined)));
  const message = String(obj.message ?? obj.msg ?? '');
  return {
    code,
    success,
    message,
    data: (obj.data ?? obj.result ?? obj) as T,
    raw: json,
  };
}

function tryJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

// Response body our callback can return when Viettel confirms the format.
// Kept in one place so UAT only changes this function.
export function encodeVcontractEnvelope(payload: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
}

const ERROR_MESSAGES: Record<string, string> = {
  '0x00109': 'Tài khoản vContract đang bị khóa.',
  '0x00110': 'Sai tài khoản hoặc mật khẩu vContract.',
  '0x00111': 'Phiên đăng nhập vContract đã hết hạn.',
  '0x002209': 'IP của server chưa được đăng ký với vContract.',
  '0x002221': 'Tài khoản vContract và cpCode không khớp.',
  '0x002223': 'Thiếu cpCode khi đăng nhập vContract.',
  '0x10001': 'Upload quá 10 file cho một hợp đồng.',
  '0x10002': 'Tổng dung lượng file vượt quá 10MB.',
  '0x10003': 'Hợp đồng này đã upload file rồi (mỗi hợp đồng chỉ upload một lần).',
  '0x10004': 'File gửi lên không phải PDF.',
  '0x10005': 'Thiếu hoặc sai contractCode khi upload.',
  '0x10007': 'Mã tỉnh/huyện/xã của khách không đúng danh mục vContract.',
  '0x10009': 'File hợp đồng bị lỗi.',
  '0x10010': 'Thông tin người ký không đúng.',
  '0x10011': 'contractType không đúng hoặc chưa được cấu hình.',
  '0x10012': 'contractCode bị trùng.',
  '0x10013': 'Thiếu file thuộc loại cần ký (40000/40001).',
  '0x10014': 'Tài khoản vContract hết tài nguyên lập hợp đồng (cần gia hạn).',
  '0x10015': 'Lỗi tạo file theo mẫu.',
  '0x10016': 'Tên file bị trùng trong cùng hợp đồng.',
  '0x10017': 'File vượt quá 10MB.',
  '0x10018': 'File lớn hơn 10MB nhưng chưa mua thêm dịch vụ.',
  '0x00211': 'PDF đã có chữ ký không hợp lệ.',
  '0x020101': 'Link ký không đăng nhập chỉ hỗ trợ phiên SCONTRACT.',
};

export function mapVcontractError(code: string, fallback: string): VcontractApiError {
  const normalized = code.startsWith('0x') ? code.toLowerCase() : code;
  const message = ERROR_MESSAGES[normalized] ?? (fallback || `Lỗi vContract (${code}).`);
  const retryable =
    normalized === '0x00111' ||
    normalized === '0x002209' ||
    normalized === '0x00109' ||
    normalized === '0x10014' ||
    normalized === '';
  return new VcontractApiError(code, message, retryable);
}

// Provider status -> internal ContractStatus. Kept pure so tests can cover the
// whole table without a database.
export type ProviderContractStatusCode =
  'DRAFT' | 'PROCESSING' | 'FINISHED' | 'REJECTED' | 'CANCEL' | 'UNKNOWN';

export function normalizeProviderContractStatus(raw: unknown): ProviderContractStatusCode {
  const status = String(raw ?? '').toUpperCase();
  if (status === 'DRAFT') return 'DRAFT';
  if (status === 'PROCESSING') return 'PROCESSING';
  if (status === 'FINISHED' || status === 'COMPLETED' || status === 'SIGNED') return 'FINISHED';
  if (status === 'REJECTED' || status === 'DECLINED') return 'REJECTED';
  if (status === 'CANCEL' || status === 'CANCELLED') return 'CANCEL';
  return 'UNKNOWN';
}

// Create/process notifications -> contract state hint. Returns null when the
// event is informational only (reminders, MOIT_ERROR handled separately).
export function mapNotificationToContractStatus(
  notiType: string,
  notiStatus: string,
):
  | 'PENDING_SIGNATURE'
  | 'PARTIALLY_SIGNED'
  | 'SIGNED'
  | 'DECLINED'
  | 'CANCELLED'
  | 'REJECTED'
  | null {
  const type = notiType.toUpperCase();
  const status = notiStatus.toUpperCase();
  if (type === 'CREATE_NOTI') {
    if (status === 'DONE_DRAFT' || status === 'DONE_START_FLOW') return 'PENDING_SIGNATURE';
    if (status === 'ERROR') return 'REJECTED';
    return null;
  }
  if (type === 'PROCESS_NOTI') {
    if (status === 'CUSTOMER_SIGNED' || status === 'USER_SIGNED' || status === 'USER_APPROVED') {
      return 'PARTIALLY_SIGNED';
    }
    if (status === 'CUSTOMER_REJECTED' || status === 'USER_REJECTED') return 'DECLINED';
    if (status === 'USER_CANCELLED' || status === 'DELETE_CONTRACT') return 'CANCELLED';
    if (status === 'MOIT_DONE') return 'SIGNED';
    if (status === 'MOIT_ERROR') return 'REJECTED';
    if (status === 'DONE_START_FLOW') return 'PENDING_SIGNATURE';
    if (status === 'ERROR_START_FLOW') return 'REJECTED';
    return null;
  }
  if (type === 'ACTION_NOTI') {
    // NEED_APROVE / NEED_SIGN are reminders; the contract stays where it is.
    return null;
  }
  return null;
}

export function isTerminalContractStatus(status: string): boolean {
  return ['SIGNED', 'REJECTED', 'DECLINED', 'EXPIRED', 'CANCELLED'].includes(status);
}
