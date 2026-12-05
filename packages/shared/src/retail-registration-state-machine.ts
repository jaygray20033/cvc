// P4.40 — retail (bán giùm) registration state machine:
// registered -> pending_sign -> (pending_deposit) -> active, with rejected and
// cancelled as the exits that give the reserved listing quantity back.
//
// The admin approves the registration first (REGISTERED -> PENDING_SIGN), the
// retailer then signs the cooperation agreement. If the lot requires a
// deposit, signing moves to PENDING_DEPOSIT and finance approval of the proof
// activates it; otherwise signing activates it directly.

export const RETAIL_REGISTRATION_STATUSES = [
  'REGISTERED',
  'PENDING_SIGN',
  'PENDING_DEPOSIT',
  'ACTIVE',
  'REJECTED',
  'CANCELLED',
] as const;

export type RetailRegistrationStatusCode = (typeof RETAIL_REGISTRATION_STATUSES)[number];

export const RETAIL_REGISTRATION_TRANSITIONS: Record<
  RetailRegistrationStatusCode,
  readonly RetailRegistrationStatusCode[]
> = {
  REGISTERED: ['PENDING_SIGN', 'REJECTED', 'CANCELLED'],
  PENDING_SIGN: ['PENDING_DEPOSIT', 'ACTIVE', 'REJECTED', 'CANCELLED'],
  PENDING_DEPOSIT: ['ACTIVE', 'REJECTED', 'CANCELLED'],
  ACTIVE: [],
  REJECTED: [],
  CANCELLED: [],
};

// A registration in one of these states still holds quantity on the listing.
// Rejecting/cancelling it must put the quantity back exactly once.
export const RETAIL_QUANTITY_HOLDING_STATUSES: readonly RetailRegistrationStatusCode[] = [
  'REGISTERED',
  'PENDING_SIGN',
  'PENDING_DEPOSIT',
];

export const RETAIL_REGISTRATION_ACTOR_ROLES = ['retailer', 'admin', 'system'] as const;

export type RetailRegistrationActorRole = (typeof RETAIL_REGISTRATION_ACTOR_ROLES)[number];

export const RETAIL_REGISTRATION_TRANSITION_ACTORS: Record<
  RetailRegistrationStatusCode,
  Partial<Record<RetailRegistrationStatusCode, readonly RetailRegistrationActorRole[]>>
> = {
  REGISTERED: {
    PENDING_SIGN: ['admin'],
    REJECTED: ['admin'],
    CANCELLED: ['retailer', 'admin', 'system'],
  },
  PENDING_SIGN: {
    // Signing is the retailer's step; finance/system only ever activate after
    // a deposit proof, never skip the signature.
    PENDING_DEPOSIT: ['retailer'],
    ACTIVE: ['retailer'],
    REJECTED: ['admin'],
    CANCELLED: ['retailer', 'admin', 'system'],
  },
  PENDING_DEPOSIT: {
    ACTIVE: ['admin', 'system'],
    REJECTED: ['admin'],
    CANCELLED: ['retailer', 'admin', 'system'],
  },
  ACTIVE: {},
  REJECTED: {},
  CANCELLED: {},
};

export interface RetailRegistrationStateSnapshot {
  status: RetailRegistrationStatusCode;
}

export type RetailRegistrationTransitionResult =
  | { ok: true; from: RetailRegistrationStatusCode; to: RetailRegistrationStatusCode }
  | { ok: false; code: 'INVALID_TRANSITION' | 'FORBIDDEN'; message: string };

export function isRetailRegistrationStatus(value: unknown): value is RetailRegistrationStatusCode {
  return (
    typeof value === 'string' && (RETAIL_REGISTRATION_STATUSES as readonly string[]).includes(value)
  );
}

export function holdsRetailQuantity(status: unknown): boolean {
  return (RETAIL_QUANTITY_HOLDING_STATUSES as readonly string[]).includes(String(status));
}

export function retailRegistrationTransition(
  registration: RetailRegistrationStateSnapshot,
  to: RetailRegistrationStatusCode,
  actor: { role: RetailRegistrationActorRole },
): RetailRegistrationTransitionResult {
  const from = registration.status;
  const allowed = RETAIL_REGISTRATION_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    return {
      ok: false,
      code: 'INVALID_TRANSITION',
      message: `Không thể chuyển trạng thái đăng ký nhận bán từ ${from} sang ${to}.`,
    };
  }
  const roles = RETAIL_REGISTRATION_TRANSITION_ACTORS[from]?.[to] ?? [];
  if (!roles.includes(actor.role)) {
    return {
      ok: false,
      code: 'FORBIDDEN',
      message: `Vai trò ${actor.role} không được thực hiện bước này.`,
    };
  }
  return { ok: true, from, to };
}
