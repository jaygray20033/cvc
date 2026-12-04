// P5.9 / P5.10 — Vietnam NAPAS 247 (VietQR / EMVCo QRCPS-MPM) payload builder,
// parser, CRC-16/CCITT-FALSE checksum, bank BIN directory, payment reference
// code formatter, and anti-scam warning copy. Pure functions, zero external deps.

export interface VietnamBankInfo {
  bin: string;
  code: string;
  shortName: string;
  aliases: string[];
}

export const VIETNAM_BANKS: readonly VietnamBankInfo[] = [
  {
    bin: '970436',
    code: 'VCB',
    shortName: 'Vietcombank',
    aliases: ['vietcombank', 'vcb', 'ngoai thuong'],
  },
  {
    bin: '970407',
    code: 'TCB',
    shortName: 'Techcombank',
    aliases: ['techcombank', 'tcb', 'ky thuong'],
  },
  { bin: '970422', code: 'MB', shortName: 'MBBank', aliases: ['mbbank', 'mb', 'quan doi'] },
  {
    bin: '970415',
    code: 'CTG',
    shortName: 'VietinBank',
    aliases: ['vietinbank', 'ctg', 'icb', 'cong thuong'],
  },
  { bin: '970418', code: 'BIDV', shortName: 'BIDV', aliases: ['bidv', 'dau tu va phat trien'] },
  { bin: '970416', code: 'ACB', shortName: 'ACB', aliases: ['acb', 'a chau'] },
  {
    bin: '970432',
    code: 'VPB',
    shortName: 'VPBank',
    aliases: ['vpbank', 'vpb', 'viet nam thinh vuong'],
  },
  { bin: '970423', code: 'TPB', shortName: 'TPBank', aliases: ['tpbank', 'tpb', 'tien phong'] },
  {
    bin: '970403',
    code: 'STB',
    shortName: 'Sacombank',
    aliases: ['sacombank', 'stb', 'sai gon thuong tin'],
  },
  {
    bin: '970405',
    code: 'VBA',
    shortName: 'Agribank',
    aliases: ['agribank', 'vba', 'nong nghiep'],
  },
  {
    bin: '970437',
    code: 'HDB',
    shortName: 'HDBank',
    aliases: ['hdbank', 'hdb', 'phat trien tp hcm'],
  },
  { bin: '970441', code: 'VIB', shortName: 'VIB', aliases: ['vib', 'quoc te'] },
  { bin: '970443', code: 'SHB', shortName: 'SHB', aliases: ['shb', 'sai gon ha noi'] },
  { bin: '970426', code: 'MSB', shortName: 'MSB', aliases: ['msb', 'hang hai', 'maritime'] },
  { bin: '970448', code: 'OCB', shortName: 'OCB', aliases: ['ocb', 'phuong dong'] },
  { bin: '970440', code: 'SSB', shortName: 'SeABank', aliases: ['seabank', 'ssb', 'dong nam a'] },
  {
    bin: '970431',
    code: 'EIB',
    shortName: 'Eximbank',
    aliases: ['eximbank', 'eib', 'xuat nhap khau'],
  },
  {
    bin: '970449',
    code: 'LPB',
    shortName: 'LPBank',
    aliases: ['lpbank', 'lpb', 'lienvietpostbank', 'loc phat'],
  },
  { bin: '970428', code: 'NAB', shortName: 'NamABank', aliases: ['namabank', 'nab', 'nam a'] },
  { bin: '970425', code: 'ABB', shortName: 'ABBank', aliases: ['abbank', 'abb', 'an binh'] },
  { bin: '970409', code: 'BAB', shortName: 'BacABank', aliases: ['bacabank', 'bab', 'bac a'] },
  {
    bin: '970454',
    code: 'VCCB',
    shortName: 'BVBank',
    aliases: ['bvbank', 'vccb', 'ban viet', 'vietcapital'],
  },
  {
    bin: '970412',
    code: 'PVCB',
    shortName: 'PVcomBank',
    aliases: ['pvcombank', 'pvcb', 'dai chung'],
  },
  { bin: '970419', code: 'NCB', shortName: 'NCB', aliases: ['ncb', 'quoc dan'] },
  {
    bin: '970452',
    code: 'KLB',
    shortName: 'KienlongBank',
    aliases: ['kienlongbank', 'klb', 'kien long'],
  },
  { bin: '970424', code: 'SHBVN', shortName: 'ShinhanBank', aliases: ['shinhan', 'shbvn'] },
  { bin: '970457', code: 'WVN', shortName: 'WooriBank', aliases: ['woori', 'wvn'] },
  { bin: '970458', code: 'UOB', shortName: 'UOB', aliases: ['uob'] },
  { bin: '458761', code: 'HSBC', shortName: 'HSBC', aliases: ['hsbc'] },
  {
    bin: '970410',
    code: 'SCVN',
    shortName: 'StandardChartered',
    aliases: ['standard chartered', 'scvn'],
  },
  { bin: '546034', code: 'CAKE', shortName: 'CAKE', aliases: ['cake'] },
  { bin: '546035', code: 'UBANK', shortName: 'Ubank', aliases: ['ubank'] },
  { bin: '963388', code: 'TIMO', shortName: 'Timo', aliases: ['timo'] },
] as const;

export const RECEIVING_ACCOUNT_PURPOSES = ['DEPOSIT', 'PURCHASE', 'FEE', 'OTHER'] as const;
export type ReceivingAccountPurposeValue = (typeof RECEIVING_ACCOUNT_PURPOSES)[number];

export const RECEIVING_ACCOUNT_PURPOSE_LABELS: Record<ReceivingAccountPurposeValue, string> = {
  DEPOSIT: 'Đặt cọc',
  PURCHASE: 'Mua hộ',
  FEE: 'Phí dịch vụ',
  OTHER: 'Khác / Dùng chung',
};

export const RECEIVING_ACCOUNT_WARNING =
  'Chỉ chuyển khoản vào số tài khoản nhận tiền hiển thị chính thức trên hệ thống CVC. Không chuyển vào bất kỳ số tài khoản nào được gửi qua chat, tin nhắn hoặc cuộc gọi.';

export const PAYMENT_STATUS_LABELS: Record<string, string> = {
  PENDING: 'Chờ thanh toán',
  AWAITING_PROOF: 'Chờ nộp ảnh minh chứng',
  PROOF_SUBMITTED: 'Đã nộp minh chứng, chờ duyệt',
  APPROVED: 'Đã duyệt thanh toán',
  PARTIAL: 'Đã duyệt một phần (còn thiếu)',
  CONFIRMED: 'Đã xác nhận',
  REJECTED: 'Minh chứng bị từ chối',
  EXPIRED: 'Hết hạn nộp minh chứng',
  REFUNDED: 'Đã hoàn tiền',
};

const BANK_BIN_RE = /^\d{6}$/;
const ACCOUNT_NO_RE = /^[A-Za-z0-9]{1,19}$/;

function normalizeAsciiSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function sanitizeVietQrText(value: string, maxLength = 50): string {
  const ascii = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9 _\-./]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return ascii.slice(0, maxLength);
}

export function resolveBankBin(input: {
  bankBin?: string | null;
  bankCode?: string | null;
  bankName?: string | null;
}): string | null {
  const rawBin = input.bankBin?.trim();
  if (rawBin && BANK_BIN_RE.test(rawBin)) return rawBin;

  const rawCode = input.bankCode?.trim().toUpperCase();
  if (rawCode) {
    if (BANK_BIN_RE.test(rawCode)) return rawCode;
    const byCode = VIETNAM_BANKS.find((bank) => bank.code === rawCode);
    if (byCode) return byCode.bin;
  }

  const rawName = input.bankName?.trim();
  if (rawName) {
    const normalized = normalizeAsciiSearch(rawName);
    const exact = VIETNAM_BANKS.find(
      (bank) =>
        normalizeAsciiSearch(bank.shortName) === normalized ||
        bank.aliases.some((alias) => alias === normalized),
    );
    if (exact) return exact.bin;
    const partial = VIETNAM_BANKS.find(
      (bank) =>
        normalized.includes(normalizeAsciiSearch(bank.shortName)) ||
        bank.aliases.some((alias) => alias.length >= 3 && normalized.includes(alias)),
    );
    if (partial) return partial.bin;
  }

  return null;
}

// CRC-16/CCITT-FALSE: poly 0x1021, init 0xFFFF, no reflection, xorout 0x0000.
// Standard EMVCo Tag 63 checksum (test vector: "123456789" -> "29B1").
export function crc16CcittFalse(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i += 1) {
    crc ^= (input.charCodeAt(i) & 0xff) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function tlv(tag: string, value: string): string {
  if (value.length > 99) {
    throw new Error(`VietQR TLV tag ${tag} value exceeds 99 characters`);
  }
  return `${tag}${String(value.length).padStart(2, '0')}${value}`;
}

export function formatVietQrAmount(amount: string | number): string {
  const raw = typeof amount === 'number' ? String(amount) : amount.trim();
  if (!/^\d+(?:\.\d+)?$/.test(raw)) {
    throw new Error('VietQR amount must be a positive decimal string');
  }
  // Strip trailing fractional zeros (e.g. "1000000.00" -> "1000000", "10.50" -> "10.5").
  let normalized = raw.includes('.') ? raw.replace(/\.?0+$/, '') : raw;
  normalized = normalized.replace(/^0+(?=\d)/, '');
  const numeric = Number(normalized);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    throw new Error('VietQR amount must be greater than zero');
  }
  if (normalized.length > 13) {
    throw new Error('VietQR amount exceeds 13 characters');
  }
  return normalized;
}

export interface VietQrBuildInput {
  bankBin: string;
  accountNo: string;
  amount?: string | number | null;
  content?: string | null;
  dynamic?: boolean;
}

// Build an EMVCo QRCPS-MPM + NAPAS IBFT 247 (VietQR) payload string.
// Supported natively by all Vietnamese banking apps without calling any external API.
export function buildVietQrPayload(input: VietQrBuildInput): string {
  const bankBin = input.bankBin.trim();
  if (!BANK_BIN_RE.test(bankBin)) {
    throw new Error('VietQR requires a 6-digit NAPAS bank BIN');
  }
  const accountNo = input.accountNo.replace(/\s+/g, '').trim();
  if (!ACCOUNT_NO_RE.test(accountNo)) {
    throw new Error('VietQR account number must be 1-19 alphanumeric characters');
  }

  const formattedAmount =
    input.amount !== undefined && input.amount !== null && String(input.amount).trim() !== ''
      ? formatVietQrAmount(input.amount)
      : null;
  const isDynamic = input.dynamic ?? formattedAmount !== null;

  // Tag 38: Merchant Account Information (NAPAS 247)
  //   00: NAPAS GUID ("A000000727")
  //   01: Beneficiary (00: Bank BIN, 01: Account No)
  //   02: Service Code ("QRIBFTTA" = transfer to bank account)
  const beneficiary = tlv('00', bankBin) + tlv('01', accountNo);
  const merchantAccountInfo =
    tlv('00', 'A000000727') + tlv('01', beneficiary) + tlv('02', 'QRIBFTTA');

  const parts: string[] = [
    tlv('00', '01'), // Payload Format Indicator
    tlv('01', isDynamic ? '12' : '11'), // Point of Initiation Method
    tlv('38', merchantAccountInfo),
    tlv('53', '704'), // Transaction Currency: VND (ISO 4217)
  ];

  if (formattedAmount) {
    parts.push(tlv('54', formattedAmount));
  }

  parts.push(tlv('58', 'VN')); // Country Code

  const cleanContent = input.content ? sanitizeVietQrText(input.content, 50) : '';
  if (cleanContent.length > 0) {
    parts.push(tlv('62', tlv('08', cleanContent)));
  }

  const withoutCrc = `${parts.join('')}6304`;
  return `${withoutCrc}${crc16CcittFalse(withoutCrc)}`;
}

export interface ParsedVietQr {
  payloadFormat: string;
  initiationMethod: string;
  guid: string;
  bankBin: string;
  accountNo: string;
  serviceCode: string;
  currency: string;
  amount: string | null;
  countryCode: string;
  content: string | null;
  crc: string;
  crcValid: boolean;
}

function parseTlvMap(raw: string): Map<string, string> {
  const result = new Map<string, string>();
  let offset = 0;
  while (offset < raw.length) {
    if (offset + 4 > raw.length) {
      throw new Error('Malformed TLV structure');
    }
    const tag = raw.slice(offset, offset + 2);
    const lenStr = raw.slice(offset + 2, offset + 4);
    if (!/^\d{2}$/.test(lenStr)) {
      throw new Error(`Invalid TLV length for tag ${tag}`);
    }
    const len = Number(lenStr);
    const start = offset + 4;
    const end = start + len;
    if (end > raw.length) {
      throw new Error(`TLV tag ${tag} value overflows payload`);
    }
    result.set(tag, raw.slice(start, end));
    offset = end;
  }
  return result;
}

export function parseVietQrPayload(payload: string): ParsedVietQr {
  const top = parseTlvMap(payload);
  const crc = top.get('63') ?? '';
  const body = payload.slice(0, Math.max(0, payload.length - 4));
  const crcValid = crc.length === 4 && crc16CcittFalse(body) === crc.toUpperCase();

  const tag38 = parseTlvMap(top.get('38') ?? '');
  const beneficiary = parseTlvMap(tag38.get('01') ?? '');
  const tag62 = top.has('62') ? parseTlvMap(top.get('62') ?? '') : new Map<string, string>();

  return {
    payloadFormat: top.get('00') ?? '',
    initiationMethod: top.get('01') ?? '',
    guid: tag38.get('00') ?? '',
    bankBin: beneficiary.get('00') ?? '',
    accountNo: beneficiary.get('01') ?? '',
    serviceCode: tag38.get('02') ?? '',
    currency: top.get('53') ?? '',
    amount: top.get('54') ?? null,
    countryCode: top.get('58') ?? '',
    content: tag62.get('08') ?? null,
    crc,
    crcValid,
  };
}

// P5.10 — Build human-readable, bank-safe transfer reference codes like
// "CVC-ORD-000123-C1" (deposit #1), "CVC-ORD-000123-C2" (follow-up),
// "CVC-ORD-000123-F1" (final), "CVC-ORD-000123-S1" (sample fee).
// Guaranteed ASCII uppercase [A-Z0-9-], max 32 chars (matches DB VarChar(32)).
export function formatOrderPaymentReference(
  orderNo: string,
  kind: 'DEPOSIT' | 'FINAL' | 'SAMPLE_FEE',
  sequence: number,
): string {
  const kindChar = kind === 'DEPOSIT' ? 'C' : kind === 'FINAL' ? 'F' : 'S';
  const seq = Math.max(1, Math.trunc(sequence));
  const suffix = `-${kindChar}${seq}`;

  const clean = orderNo
    .toUpperCase()
    .replace(/[^A-Z0-9-]+/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  const prefixed = clean.startsWith('CVC-') ? clean : `CVC-${clean}`;
  const maxBaseLen = 32 - suffix.length;
  const base = prefixed.slice(0, maxBaseLen).replace(/-+$/, '');
  return `${base}${suffix}`;
}
