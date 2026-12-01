// P4.36 — the 45-day + 3% return flow (D5): a lot's participants may hand goods
// back after the window opens. The funnel is
// eligible -> requested -> inspecting -> approved -> refunded
// and rejected / cancelled are side exits. Every step goes through this file so
// no caller can jump straight to "refunded" and print money.

export const RETURN_STATES = [
  'ELIGIBLE',
  'REQUESTED',
  'INSPECTING',
  'APPROVED',
  'REFUNDED',
  'REJECTED',
  'CANCELLED',
] as const;

export type ReturnStateCode = (typeof RETURN_STATES)[number];

// The visible funnel (what a stepper renders). REJECTED/CANCELLED are exits.
export const RETURN_FLOW_ORDER: readonly ReturnStateCode[] = [
  'ELIGIBLE',
  'REQUESTED',
  'INSPECTING',
  'APPROVED',
  'REFUNDED',
];

export const RETURN_STATE_LABELS: Record<ReturnStateCode, string> = {
  ELIGIBLE: 'Đủ điều kiện',
  REQUESTED: 'Đã yêu cầu',
  INSPECTING: 'Đang kiểm hàng',
  APPROVED: 'Đã duyệt',
  REFUNDED: 'Đã hoàn tiền',
  REJECTED: 'Từ chối',
  CANCELLED: 'Đã huỷ',
};

export const RETURN_ACTOR_ROLES = ['owner', 'admin', 'sales', 'system'] as const;

export type ReturnActorRole = (typeof RETURN_ACTOR_ROLES)[number];

export const RETURN_TRANSITIONS: Record<ReturnStateCode, readonly ReturnStateCode[]> = {
  ELIGIBLE: ['REQUESTED', 'CANCELLED'],
  REQUESTED: ['INSPECTING', 'REJECTED', 'CANCELLED'],
  INSPECTING: ['APPROVED', 'REJECTED'],
  APPROVED: ['REFUNDED', 'CANCELLED'],
  REFUNDED: [],
  REJECTED: [],
  CANCELLED: [],
};

// Who may run each step. Only admin approves or pays out; the owner may drop
// their own request while it is still waiting for inspection.
export const RETURN_ACTORS: Record<
  ReturnStateCode,
  Partial<Record<ReturnStateCode, readonly ReturnActorRole[]>>
> = {
  ELIGIBLE: {
    REQUESTED: ['owner', 'admin', 'sales', 'system'],
    CANCELLED: ['owner', 'admin', 'system'],
  },
  REQUESTED: {
    INSPECTING: ['admin', 'sales', 'system'],
    REJECTED: ['admin', 'sales'],
    CANCELLED: ['owner', 'admin', 'sales', 'system'],
  },
  INSPECTING: { APPROVED: ['admin'], REJECTED: ['admin'] },
  APPROVED: { REFUNDED: ['admin', 'system'], CANCELLED: ['admin'] },
  REFUNDED: {},
  REJECTED: {},
  CANCELLED: {},
};

export const RETURN_REQUIREMENTS = ['inspection_note', 'refund_amount', 'payout_proof'] as const;

export type ReturnRequirement = (typeof RETURN_REQUIREMENTS)[number];

const REQUIREMENTS: Record<
  ReturnStateCode,
  Partial<Record<ReturnStateCode, readonly ReturnRequirement[]>>
> = {
  ELIGIBLE: {},
  REQUESTED: {},
  INSPECTING: { APPROVED: ['inspection_note', 'refund_amount'], REJECTED: ['inspection_note'] },
  APPROVED: { REFUNDED: ['payout_proof'] },
  REFUNDED: {},
  REJECTED: {},
  CANCELLED: {},
};

export interface ReturnSnapshot {
  state: ReturnStateCode;
  /** An inspection result was recorded by staff. */
  hasInspectionNote?: boolean;
  /** Money to pay out (goods value + 3%), must be > 0 to approve. */
  refundAmount?: number;
  /** A payout proof image + bank reference exist (P5.13). */
  hasPayoutProof?: boolean;
}

export type ReturnTransitionResult =
  | {
      ok: true;
      from: ReturnStateCode;
      to: ReturnStateCode;
      requirements: readonly ReturnRequirement[];
    }
  | {
      ok: false;
      code:
        | 'INVALID_TRANSITION'
        | 'FORBIDDEN'
        | 'INSPECTION_NOTE_REQUIRED'
        | 'REFUND_AMOUNT_REQUIRED'
        | 'PAYOUT_PROOF_REQUIRED';
      message: string;
    };

export function isReturnState(value: unknown): value is ReturnStateCode {
  return typeof value === 'string' && (RETURN_STATES as readonly string[]).includes(value);
}

export function isReturnTerminal(state: ReturnStateCode): boolean {
  return RETURN_TRANSITIONS[state].length === 0;
}

export function returnRequirements(
  from: ReturnStateCode,
  to: ReturnStateCode,
): readonly ReturnRequirement[] {
  return REQUIREMENTS[from]?.[to] ?? [];
}

// The next funnel step (null once the request reached its end).
export function nextReturnState(state: ReturnStateCode): ReturnStateCode | null {
  const index = RETURN_FLOW_ORDER.indexOf(state);
  if (index < 0) return null;
  return RETURN_FLOW_ORDER[index + 1] ?? null;
}

export function returnProgress(state: ReturnStateCode): {
  index: number;
  total: number;
  label: string;
  done: boolean;
} {
  const index = RETURN_FLOW_ORDER.indexOf(state);
  return {
    index: index < 0 ? RETURN_FLOW_ORDER.length - 1 : index,
    total: RETURN_FLOW_ORDER.length,
    label: RETURN_STATE_LABELS[state],
    done: state === 'REFUNDED',
  };
}

export function returnTransition(
  request: ReturnSnapshot,
  to: ReturnStateCode,
  actor: { role: ReturnActorRole },
): ReturnTransitionResult {
  const from = request.state;
  const allowed = RETURN_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    return {
      ok: false,
      code: 'INVALID_TRANSITION',
      message: `Không thể chuyển yêu cầu hoàn từ ${from} sang ${to}.`,
    };
  }
  const roles = RETURN_ACTORS[from]?.[to] ?? [];
  if (!roles.includes(actor.role)) {
    return {
      ok: false,
      code: 'FORBIDDEN',
      message: `Vai trò ${actor.role} không được thực hiện bước hoàn ${from} -> ${to}.`,
    };
  }
  const requirements = returnRequirements(from, to);
  if (requirements.includes('inspection_note') && request.hasInspectionNote !== true) {
    return {
      ok: false,
      code: 'INSPECTION_NOTE_REQUIRED',
      message: 'Bước kiểm hàng cần ghi chú kết quả trước khi quyết định.',
    };
  }
  if (requirements.includes('refund_amount') && !(Number(request.refundAmount ?? 0) > 0)) {
    return {
      ok: false,
      code: 'REFUND_AMOUNT_REQUIRED',
      message: 'Số tiền hoàn phải lớn hơn 0.',
    };
  }
  if (requirements.includes('payout_proof') && request.hasPayoutProof !== true) {
    return {
      ok: false,
      code: 'PAYOUT_PROOF_REQUIRED',
      message: 'Cần ảnh minh chứng chi và mã giao dịch trước khi ghi nhận đã hoàn.',
    };
  }
  return { ok: true, from, to, requirements };
}

// Used by the cron / simulation: pushes one open request to its next step as far
// as the recorded data allows, without ever skipping a gate.
export function returnNext(
  request: ReturnSnapshot,
  actor: { role: ReturnActorRole },
): ReturnTransitionResult & { to: ReturnStateCode | null } {
  const next = nextReturnState(request.state);
  if (!next) {
    return {
      ok: false,
      code: 'INVALID_TRANSITION',
      to: null,
      message: `Yêu cầu hoàn đã ở bước cuối (${RETURN_STATE_LABELS[request.state]}).`,
    };
  }
  const result = returnTransition(request, next, actor);
  return result.ok ? { ...result, to: next } : { ...result, to: null };
}
