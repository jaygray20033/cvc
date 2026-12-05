// P4.32 — participation state machine (mua hộ):
// pending_sign -> pending_payment -> paid -> active, with cancelled/expired as
// the exits that give the reserved capacity back.
// The legacy PENDING/CONFIRMED/COMPLETED rows (P3.6 seed + tests) stay valid:
// PENDING behaves like PENDING_SIGN, CONFIRMED/COMPLETED like an already paid
// slot. Cancel/refund of a paid slot is admin-only because money moves back.

export const PARTICIPATION_STATUSES = [
  'PENDING_SIGN',
  'PENDING_PAYMENT',
  'PAID',
  'ACTIVE',
  'CANCELLED',
  'EXPIRED',
  'PENDING',
  'CONFIRMED',
  'COMPLETED',
] as const;

export type ParticipationStatusCode = (typeof PARTICIPATION_STATUSES)[number];

export const PARTICIPATION_TRANSITIONS: Record<
  ParticipationStatusCode,
  readonly ParticipationStatusCode[]
> = {
  PENDING_SIGN: ['PENDING_PAYMENT', 'CANCELLED', 'EXPIRED'],
  PENDING: ['PENDING_PAYMENT', 'CANCELLED', 'EXPIRED'],
  PENDING_PAYMENT: ['PAID', 'CANCELLED', 'EXPIRED'],
  CONFIRMED: ['PAID', 'ACTIVE', 'CANCELLED', 'EXPIRED'],
  PAID: ['ACTIVE', 'CANCELLED'],
  ACTIVE: ['CANCELLED'],
  COMPLETED: ['CANCELLED'],
  CANCELLED: [],
  EXPIRED: [],
};

// A participation in one of these states still occupies lot capacity.
// The DB capacity trigger uses the same list (P4.32 migration).
export const RESERVED_PARTICIPATION_STATUSES: readonly ParticipationStatusCode[] = [
  'PENDING_SIGN',
  'PENDING',
  'PENDING_PAYMENT',
  'CONFIRMED',
  'PAID',
  'ACTIVE',
  'COMPLETED',
];

// States where money was received and must be returned on cancel.
export const PAID_PARTICIPATION_STATUSES: readonly ParticipationStatusCode[] = [
  'PAID',
  'ACTIVE',
  'COMPLETED',
];

export const PARTICIPATION_ACTOR_ROLES = ['buyer', 'admin', 'system'] as const;

export type ParticipationActorRole = (typeof PARTICIPATION_ACTOR_ROLES)[number];

export const PARTICIPATION_TRANSITION_ACTORS: Record<
  ParticipationStatusCode,
  Partial<Record<ParticipationStatusCode, readonly ParticipationActorRole[]>>
> = {
  PENDING_SIGN: {
    PENDING_PAYMENT: ['buyer', 'admin'],
    CANCELLED: ['buyer', 'admin', 'system'],
    EXPIRED: ['admin', 'system'],
  },
  PENDING: {
    PENDING_PAYMENT: ['buyer', 'admin'],
    CANCELLED: ['buyer', 'admin', 'system'],
    EXPIRED: ['admin', 'system'],
  },
  PENDING_PAYMENT: {
    PAID: ['admin', 'system'],
    CANCELLED: ['buyer', 'admin', 'system'],
    EXPIRED: ['admin', 'system'],
  },
  CONFIRMED: {
    PAID: ['admin', 'system'],
    ACTIVE: ['admin', 'system'],
    CANCELLED: ['admin', 'system'],
    EXPIRED: ['admin', 'system'],
  },
  PAID: { ACTIVE: ['admin', 'system'], CANCELLED: ['admin', 'system'] },
  ACTIVE: { CANCELLED: ['admin', 'system'] },
  COMPLETED: { CANCELLED: ['admin', 'system'] },
  CANCELLED: {},
  EXPIRED: {},
};

export interface ParticipationStateSnapshot {
  status: ParticipationStatusCode;
}

export type ParticipationTransitionResult =
  | { ok: true; from: ParticipationStatusCode; to: ParticipationStatusCode }
  | { ok: false; code: 'INVALID_TRANSITION' | 'FORBIDDEN'; message: string };

export function isParticipationStatus(value: unknown): value is ParticipationStatusCode {
  return typeof value === 'string' && (PARTICIPATION_STATUSES as readonly string[]).includes(value);
}

export function holdsParticipationCapacity(status: unknown): boolean {
  return (RESERVED_PARTICIPATION_STATUSES as readonly string[]).includes(String(status));
}

export function hasParticipationPaid(status: unknown): boolean {
  return (PAID_PARTICIPATION_STATUSES as readonly string[]).includes(String(status));
}

export function participationTransition(
  participation: ParticipationStateSnapshot,
  to: ParticipationStatusCode,
  actor: { role: ParticipationActorRole },
): ParticipationTransitionResult {
  const from = participation.status;
  const allowed = PARTICIPATION_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    return {
      ok: false,
      code: 'INVALID_TRANSITION',
      message: `Không thể chuyển trạng thái tham gia từ ${from} sang ${to}.`,
    };
  }
  const roles = PARTICIPATION_TRANSITION_ACTORS[from]?.[to] ?? [];
  if (!roles.includes(actor.role)) {
    return {
      ok: false,
      code: 'FORBIDDEN',
      message: `Vai trò ${actor.role} không được thực hiện bước này.`,
    };
  }
  return { ok: true, from, to };
}
