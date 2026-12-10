import { Role } from '@cvc/shared';

import { roleHomePath } from '@/components/layout/role-nav';

// H1.2 — Post-login landing policy.
//
// Customers must stay on the storefront after signing in (like Alibaba / Taobao /
// Shopee): land back on the page they were reading if it was a public page, and
// otherwise on the home page `/`. Only the workspace shell (/app/*) sends them
// into their account overview. Staff and suppliers keep going straight to their
// workspace because that is where their day starts.

const CUSTOMER_ROLES = new Set<string>([Role.Buyer, Role.Participant, Role.Retailer]);

export function isCustomerRole(role: Role | string | null | undefined): boolean {
  return typeof role === 'string' && CUSTOMER_ROLES.has(role);
}

/** Same-origin absolute paths only; blocks `//evil` and `/\evil` protocol tricks. */
export function sanitizeReturnTo(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return null;
  }
  // Never bounce back into an auth screen (would loop).
  if (/^\/(login|register|forgot-password|reset-password|verify-email)\b/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function resolvePostLoginPath(options: {
  role: Role | string | null | undefined;
  returnTo?: string | null;
  next?: string | null;
}): string {
  const safeReturnTo = sanitizeReturnTo(options.returnTo) ?? sanitizeReturnTo(options.next);
  if (safeReturnTo) return safeReturnTo;
  if (isCustomerRole(options.role)) return '/';
  return roleHomePath(options.role);
}

/** Append `next=<encoded path>` to an auth URL so the destination survives register → login. */
export function appendReturnTo(path: string, returnTo: string | null | undefined): string {
  const safe = sanitizeReturnTo(returnTo);
  if (!safe) return path;
  const sep = path.includes('?') ? '&' : '?';
  return `${path}${sep}next=${encodeURIComponent(safe)}`;
}
