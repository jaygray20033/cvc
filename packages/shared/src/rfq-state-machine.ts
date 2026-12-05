// T4 / P4.7–P4.11 — Sourcing Request (RFQ) state machine.
//
// Lifecycle:
//   OPEN -> QUOTED -> SELECTED -> CONVERTED (-> CLOSED)
//   OPEN -> CONVERTED (CVC concierge direct match)
//   QUOTED -> OPEN (last open quote withdrawn by supplier)
//   OPEN | QUOTED -> EXPIRED | CANCELLED | CLOSED
//   SELECTED -> CLOSED

export const RFQ_STATUSES = [
  'OPEN',
  'QUOTED',
  'SELECTED',
  'CONVERTED',
  'EXPIRED',
  'CLOSED',
  'CANCELLED',
] as const;

export type RfqStatusCode = (typeof RFQ_STATUSES)[number];

export const RFQ_TRANSITIONS: Record<RfqStatusCode, readonly RfqStatusCode[]> = {
  OPEN: ['QUOTED', 'CONVERTED', 'EXPIRED', 'CLOSED', 'CANCELLED'],
  QUOTED: ['OPEN', 'SELECTED', 'CONVERTED', 'EXPIRED', 'CLOSED', 'CANCELLED'],
  SELECTED: ['CONVERTED', 'CLOSED'],
  CONVERTED: ['CLOSED'],
  EXPIRED: [],
  CLOSED: [],
  CANCELLED: [],
};

export const RFQ_ACTOR_ROLES = ['buyer', 'supplier', 'sales', 'admin', 'system'] as const;

export type RfqActorRole = (typeof RFQ_ACTOR_ROLES)[number];

export const RFQ_TRANSITION_ACTORS: Record<
  RfqStatusCode,
  Partial<Record<RfqStatusCode, readonly RfqActorRole[]>>
> = {
  OPEN: {
    QUOTED: ['supplier', 'admin', 'system'],
    CONVERTED: ['sales', 'admin'],
    EXPIRED: ['admin', 'system'],
    CLOSED: ['sales', 'admin'],
    CANCELLED: ['buyer', 'admin'],
  },
  QUOTED: {
    OPEN: ['supplier', 'admin', 'system'],
    SELECTED: ['buyer', 'sales', 'admin'],
    CONVERTED: ['buyer', 'sales', 'admin'],
    EXPIRED: ['admin', 'system'],
    CLOSED: ['sales', 'admin'],
    CANCELLED: ['buyer', 'admin'],
  },
  SELECTED: {
    CONVERTED: ['buyer', 'sales', 'admin', 'system'],
    CLOSED: ['sales', 'admin'],
  },
  CONVERTED: {
    CLOSED: ['sales', 'admin'],
  },
  EXPIRED: {},
  CLOSED: {},
  CANCELLED: {},
};

export const RFQ_TERMINAL_STATUSES: readonly RfqStatusCode[] = ['EXPIRED', 'CLOSED', 'CANCELLED'];

export type RfqTransitionResult =
  | { ok: true; from: RfqStatusCode; to: RfqStatusCode }
  | { ok: false; code: 'INVALID_TRANSITION' | 'FORBIDDEN'; message: string };

export function isRfqStatus(value: unknown): value is RfqStatusCode {
  return typeof value === 'string' && (RFQ_STATUSES as readonly string[]).includes(value);
}

export function canQuoteOnRfq(status: unknown): boolean {
  return status === 'OPEN' || status === 'QUOTED';
}

export function rfqTransition(
  from: RfqStatusCode,
  to: RfqStatusCode,
  actor: { role: RfqActorRole | string },
): RfqTransitionResult {
  const allowed = RFQ_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    return {
      ok: false,
      code: 'INVALID_TRANSITION',
      message: `Không thể chuyển yêu cầu tìm nguồn từ ${from} sang ${to}.`,
    };
  }
  const actors = RFQ_TRANSITION_ACTORS[from]?.[to] ?? [];
  if (!actors.includes(actor.role as RfqActorRole)) {
    return {
      ok: false,
      code: 'FORBIDDEN',
      message: `Vai trò ${actor.role} không được chuyển ${from} → ${to}.`,
    };
  }
  return { ok: true, from, to };
}
