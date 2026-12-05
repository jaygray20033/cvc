// P4.44 — retailer settlement state machine.
//
//   DRAFT -> CONFIRMED_BY_RETAILER -> APPROVED -> PAID
//          \-> DISPUTED             \-> DISPUTED
//
// PENDING is kept for settlements created before P4.44; it behaves like
// CONFIRMED_BY_RETAILER for the approval step. Disputes can be reopened by ops
// (DISPUTED -> DRAFT) after the figures are corrected.

export const SETTLEMENT_STATUSES = [
  'DRAFT',
  'CONFIRMED_BY_RETAILER',
  'PENDING',
  'APPROVED',
  'DISPUTED',
  'PAID',
  'CANCELLED',
] as const;

export type SettlementStatusCode = (typeof SETTLEMENT_STATUSES)[number];

export const SETTLEMENT_TRANSITIONS: Record<SettlementStatusCode, readonly SettlementStatusCode[]> =
  {
    DRAFT: ['CONFIRMED_BY_RETAILER', 'DISPUTED', 'CANCELLED'],
    CONFIRMED_BY_RETAILER: ['APPROVED', 'DISPUTED', 'CANCELLED'],
    PENDING: ['APPROVED', 'DISPUTED', 'CANCELLED'],
    APPROVED: ['PAID', 'DISPUTED'],
    DISPUTED: ['DRAFT', 'CANCELLED'],
    PAID: [],
    CANCELLED: [],
  };

export const SETTLEMENT_ACTOR_ROLES = ['retailer', 'sales', 'admin', 'finance', 'system'] as const;

export type SettlementActorRole = (typeof SETTLEMENT_ACTOR_ROLES)[number];

export const SETTLEMENT_TRANSITION_ACTORS: Record<
  SettlementStatusCode,
  Partial<Record<SettlementStatusCode, readonly SettlementActorRole[]>>
> = {
  DRAFT: {
    CONFIRMED_BY_RETAILER: ['retailer', 'admin', 'finance'],
    DISPUTED: ['retailer', 'admin', 'finance'],
    CANCELLED: ['admin', 'finance'],
  },
  CONFIRMED_BY_RETAILER: {
    APPROVED: ['admin', 'finance'],
    DISPUTED: ['retailer', 'admin', 'finance'],
    CANCELLED: ['admin', 'finance'],
  },
  PENDING: {
    APPROVED: ['admin', 'finance'],
    DISPUTED: ['retailer', 'admin', 'finance'],
    CANCELLED: ['admin', 'finance'],
  },
  APPROVED: {
    PAID: ['admin', 'finance'],
    DISPUTED: ['retailer', 'admin', 'finance'],
  },
  DISPUTED: {
    DRAFT: ['admin', 'finance'],
    CANCELLED: ['admin', 'finance'],
  },
  PAID: {},
  CANCELLED: {},
};

export interface SettlementStateSnapshot {
  status: SettlementStatusCode;
}

export type SettlementTransitionResult =
  | { ok: true; from: SettlementStatusCode; to: SettlementStatusCode }
  | { ok: false; code: 'INVALID_TRANSITION' | 'FORBIDDEN'; message: string };

export function settlementTransition(
  settlement: SettlementStateSnapshot,
  to: SettlementStatusCode,
  actor: { role: SettlementActorRole },
): SettlementTransitionResult {
  const from = settlement.status;
  const allowed = SETTLEMENT_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    return {
      ok: false,
      code: 'INVALID_TRANSITION',
      message: `Không thể chuyển trạng thái đối soát từ ${from} sang ${to}.`,
    };
  }
  const roles = SETTLEMENT_TRANSITION_ACTORS[from]?.[to] ?? [];
  if (!roles.includes(actor.role)) {
    return {
      ok: false,
      code: 'FORBIDDEN',
      message: `Vai trò ${actor.role} không được thực hiện bước này.`,
    };
  }
  return { ok: true, from, to };
}
