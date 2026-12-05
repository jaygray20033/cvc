// T4 / P4.26 — User Wallet Withdrawal state machine.
//
// Lifecycle:
//   PENDING -> APPROVED -> COMPLETED
//   PENDING -> REJECTED | CANCELLED
//   APPROVED -> PROCESSING -> COMPLETED | FAILED
//   APPROVED -> REJECTED | CANCELLED
//   FAILED -> APPROVED | CANCELLED

export const WITHDRAWAL_STATUSES = [
  'PENDING',
  'APPROVED',
  'PROCESSING',
  'COMPLETED',
  'FAILED',
  'REJECTED',
  'CANCELLED',
] as const;

export type WithdrawalStatusCode = (typeof WITHDRAWAL_STATUSES)[number];

export const WITHDRAWAL_TRANSITIONS: Record<WithdrawalStatusCode, readonly WithdrawalStatusCode[]> =
  {
    PENDING: ['APPROVED', 'REJECTED', 'CANCELLED'],
    APPROVED: ['PROCESSING', 'COMPLETED', 'REJECTED', 'CANCELLED'],
    PROCESSING: ['COMPLETED', 'FAILED'],
    COMPLETED: [],
    FAILED: ['APPROVED', 'CANCELLED'],
    REJECTED: [],
    CANCELLED: [],
  };

export const WITHDRAWAL_COMMITTED_STATUSES: readonly WithdrawalStatusCode[] = [
  'PENDING',
  'APPROVED',
  'PROCESSING',
  'COMPLETED',
];

export const WITHDRAWAL_TERMINAL_STATUSES: readonly WithdrawalStatusCode[] = [
  'COMPLETED',
  'REJECTED',
  'CANCELLED',
];

export const WITHDRAWAL_ACTOR_ROLES = ['owner', 'admin', 'finance', 'system'] as const;

export type WithdrawalActorRole = (typeof WITHDRAWAL_ACTOR_ROLES)[number];

export const WITHDRAWAL_TRANSITION_ACTORS: Record<
  WithdrawalStatusCode,
  Partial<Record<WithdrawalStatusCode, readonly WithdrawalActorRole[]>>
> = {
  PENDING: {
    APPROVED: ['admin', 'finance'],
    REJECTED: ['admin', 'finance'],
    CANCELLED: ['owner', 'admin', 'finance'],
  },
  APPROVED: {
    PROCESSING: ['admin', 'finance', 'system'],
    COMPLETED: ['admin', 'finance'],
    REJECTED: ['admin', 'finance'],
    CANCELLED: ['owner', 'admin', 'finance'],
  },
  PROCESSING: {
    COMPLETED: ['admin', 'finance'],
    FAILED: ['admin', 'finance', 'system'],
  },
  COMPLETED: {},
  FAILED: {
    APPROVED: ['admin', 'finance'],
    CANCELLED: ['admin', 'finance'],
  },
  REJECTED: {},
  CANCELLED: {},
};

export type WithdrawalTransitionResult =
  | { ok: true; from: WithdrawalStatusCode; to: WithdrawalStatusCode }
  | { ok: false; code: 'INVALID_TRANSITION' | 'FORBIDDEN'; message: string };

export function isWithdrawalStatus(value: unknown): value is WithdrawalStatusCode {
  return typeof value === 'string' && (WITHDRAWAL_STATUSES as readonly string[]).includes(value);
}

export function holdsWalletFunds(status: unknown): boolean {
  return status === 'PENDING' || status === 'APPROVED' || status === 'PROCESSING';
}

export function withdrawalTransition(
  from: WithdrawalStatusCode,
  to: WithdrawalStatusCode,
  actor: { role: WithdrawalActorRole | string },
): WithdrawalTransitionResult {
  const allowed = WITHDRAWAL_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    return {
      ok: false,
      code: 'INVALID_TRANSITION',
      message: `Không thể chuyển trạng thái rút tiền từ ${from} sang ${to}.`,
    };
  }
  const actors = WITHDRAWAL_TRANSITION_ACTORS[from]?.[to] ?? [];
  if (!actors.includes(actor.role as WithdrawalActorRole)) {
    return {
      ok: false,
      code: 'FORBIDDEN',
      message: `Vai trò ${actor.role} không được chuyển ${from} → ${to}.`,
    };
  }
  return { ok: true, from, to };
}
