// G3 / G10: Strict anti-circumvention contact info patterns for public storefronts.
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_RE = /(?:\+?\d[\d\s().-]{7,}\d)/;
const URL_RE = /(?:https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|cn|vn|net|org|io|co|me)\b)/i;
const HANDLE_RE = /\b(?:zalo|wechat|weixin|whatsapp|telegram|viber|line\s*id|qq)\b/i;

export function detectStorefrontContactViolation(text: string | null | undefined): string | null {
  if (!text) return null;
  if (EMAIL_RE.test(text)) return 'email';
  if (PHONE_RE.test(text)) return 'phone';
  if (URL_RE.test(text)) return 'url';
  if (HANDLE_RE.test(text)) return 'messaging_handle';
  return null;
}
