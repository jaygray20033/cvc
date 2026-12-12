import {
  type CnTeamCode,
  type IntakeChecklistState,
  isCnTeamCode,
  isIntakeChecklistComplete,
} from './sourcing-ops';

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

// ---------------------------------------------------------------------------
// H5.1 — VN <-> CN Internal Sourcing Intake & Coordination State Machine
// ---------------------------------------------------------------------------
//
// 5 VN intake stages (VN workflow PDF) + 4 cross-border CN/proposal stages:
//   NEW -> IN_REVIEW -> WAITING_CUSTOMER_INFO -> IN_REVIEW
//   IN_REVIEW -> READY_FOR_CN -> SENT_TO_CN -> CN_ACCEPTED -> CN_QUOTED
//             -> PROPOSALS_PUBLISHED -> DEAL_ROOM_OPENED
//   (Fast-track from Internal Data Warehouse: IN_REVIEW | READY_FOR_CN -> PROPOSALS_PUBLISHED)

export const SOURCING_INTAKE_STATUSES = [
  'NEW',
  'IN_REVIEW',
  'WAITING_CUSTOMER_INFO',
  'READY_FOR_CN',
  'SENT_TO_CN',
  'CN_ACCEPTED',
  'CN_QUOTED',
  'PROPOSALS_PUBLISHED',
  'DEAL_ROOM_OPENED',
] as const;

export type SourcingIntakeStatusCode = (typeof SOURCING_INTAKE_STATUSES)[number];

export const SOURCING_INTAKE_ACTOR_ROLES = [
  'vn_intake',
  'vn_intake_lead',
  'cn_sourcing',
  'cn_sourcing_lead',
  'buyer',
  'sales',
  'admin',
  'system',
] as const;

export type SourcingIntakeActorRole = (typeof SOURCING_INTAKE_ACTOR_ROLES)[number];

export const SOURCING_INTAKE_TRANSITIONS: Record<
  SourcingIntakeStatusCode,
  readonly SourcingIntakeStatusCode[]
> = {
  NEW: ['IN_REVIEW'],
  IN_REVIEW: ['WAITING_CUSTOMER_INFO', 'READY_FOR_CN', 'PROPOSALS_PUBLISHED'],
  WAITING_CUSTOMER_INFO: ['IN_REVIEW'],
  READY_FOR_CN: ['IN_REVIEW', 'SENT_TO_CN', 'PROPOSALS_PUBLISHED'],
  SENT_TO_CN: ['IN_REVIEW', 'CN_ACCEPTED'],
  CN_ACCEPTED: ['CN_QUOTED'],
  CN_QUOTED: ['CN_ACCEPTED', 'PROPOSALS_PUBLISHED'],
  PROPOSALS_PUBLISHED: ['IN_REVIEW', 'CN_ACCEPTED', 'DEAL_ROOM_OPENED'],
  DEAL_ROOM_OPENED: [],
};

export const SOURCING_INTAKE_TRANSITION_ACTORS: Record<
  SourcingIntakeStatusCode,
  Partial<Record<SourcingIntakeStatusCode, readonly SourcingIntakeActorRole[]>>
> = {
  NEW: {
    IN_REVIEW: ['vn_intake', 'vn_intake_lead', 'sales', 'admin'],
  },
  IN_REVIEW: {
    WAITING_CUSTOMER_INFO: ['vn_intake', 'vn_intake_lead', 'sales', 'admin'],
    READY_FOR_CN: ['vn_intake', 'vn_intake_lead', 'sales', 'admin'],
    PROPOSALS_PUBLISHED: ['vn_intake', 'vn_intake_lead', 'sales', 'admin'],
  },
  WAITING_CUSTOMER_INFO: {
    IN_REVIEW: ['vn_intake', 'vn_intake_lead', 'buyer', 'sales', 'admin', 'system'],
  },
  READY_FOR_CN: {
    IN_REVIEW: ['vn_intake', 'vn_intake_lead', 'sales', 'admin'],
    SENT_TO_CN: ['vn_intake', 'vn_intake_lead', 'sales', 'admin'],
    PROPOSALS_PUBLISHED: ['vn_intake', 'vn_intake_lead', 'sales', 'admin'],
  },
  SENT_TO_CN: {
    IN_REVIEW: ['vn_intake', 'vn_intake_lead', 'admin'],
    CN_ACCEPTED: ['cn_sourcing', 'cn_sourcing_lead', 'admin'],
  },
  CN_ACCEPTED: {
    CN_QUOTED: ['cn_sourcing', 'cn_sourcing_lead', 'admin'],
  },
  CN_QUOTED: {
    CN_ACCEPTED: ['vn_intake', 'vn_intake_lead', 'cn_sourcing', 'cn_sourcing_lead', 'admin'],
    PROPOSALS_PUBLISHED: ['vn_intake', 'vn_intake_lead', 'sales', 'admin'],
  },
  PROPOSALS_PUBLISHED: {
    IN_REVIEW: ['vn_intake', 'vn_intake_lead', 'admin'],
    CN_ACCEPTED: ['vn_intake', 'vn_intake_lead', 'admin'],
    DEAL_ROOM_OPENED: ['buyer', 'vn_intake', 'vn_intake_lead', 'sales', 'admin', 'system'],
  },
  DEAL_ROOM_OPENED: {},
};

export const SOURCING_INTAKE_TERMINAL_STATUSES: readonly SourcingIntakeStatusCode[] = [
  'DEAL_ROOM_OPENED',
];

export type SourcingIntakeTransitionResult =
  | { ok: true; from: SourcingIntakeStatusCode; to: SourcingIntakeStatusCode }
  | {
      ok: false;
      code: 'INVALID_TRANSITION' | 'FORBIDDEN' | 'CHECKLIST_INCOMPLETE' | 'CN_TEAM_REQUIRED';
      message: string;
    };

export function isSourcingIntakeStatus(value: unknown): value is SourcingIntakeStatusCode {
  return (
    typeof value === 'string' && (SOURCING_INTAKE_STATUSES as readonly string[]).includes(value)
  );
}

export function sourcingIntakeTransition(
  from: SourcingIntakeStatusCode,
  to: SourcingIntakeStatusCode,
  actor: { role: SourcingIntakeActorRole | string },
  context?: {
    checklist?: IntakeChecklistState | unknown;
    targetCnTeamCode?: CnTeamCode | string | null;
  },
): SourcingIntakeTransitionResult {
  const allowed = SOURCING_INTAKE_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    return {
      ok: false,
      code: 'INVALID_TRANSITION',
      message: `Không thể chuyển phiếu tiếp nhận từ ${from} sang ${to}.`,
    };
  }
  const actors = SOURCING_INTAKE_TRANSITION_ACTORS[from]?.[to] ?? [];
  if (!actors.includes(actor.role as SourcingIntakeActorRole)) {
    return {
      ok: false,
      code: 'FORBIDDEN',
      message: `Vai trò ${actor.role} không được phép chuyển phiếu ${from} → ${to}.`,
    };
  }
  if (context && (to === 'READY_FOR_CN' || to === 'SENT_TO_CN')) {
    if (!isIntakeChecklistComplete(context.checklist)) {
      return {
        ok: false,
        code: 'CHECKLIST_INCOMPLETE',
        message: 'Cần hoàn tất đủ 4 mục checklist kiểm tra phiếu trước khi chuyển tìm nguồn.',
      };
    }
  }
  if (context && to === 'SENT_TO_CN' && !isCnTeamCode(context.targetCnTeamCode)) {
    return {
      ok: false,
      code: 'CN_TEAM_REQUIRED',
      message: 'Cần chọn đúng đội tìm nguồn Trung Quốc (CN01–CN09) trước khi gửi phiếu.',
    };
  }
  return { ok: true, from, to };
}

// Customer-facing 5-step progress view (hides internal VN<->CN handoff states).
export const CUSTOMER_RFQ_STEPS = [
  'SUBMITTED',
  'RECEIVED',
  'SOURCING',
  'PROPOSALS_READY',
  'DEAL_OPENED',
] as const;

export type CustomerRfqStepCode = (typeof CUSTOMER_RFQ_STEPS)[number];

export function intakeStatusToCustomerStep(
  intakeStatus: SourcingIntakeStatusCode | null | undefined,
): { stepIndex: number; stepCode: CustomerRfqStepCode } {
  switch (intakeStatus) {
    case 'IN_REVIEW':
    case 'WAITING_CUSTOMER_INFO':
      return { stepIndex: 1, stepCode: 'RECEIVED' };
    case 'READY_FOR_CN':
    case 'SENT_TO_CN':
    case 'CN_ACCEPTED':
    case 'CN_QUOTED':
      return { stepIndex: 2, stepCode: 'SOURCING' };
    case 'PROPOSALS_PUBLISHED':
      return { stepIndex: 3, stepCode: 'PROPOSALS_READY' };
    case 'DEAL_ROOM_OPENED':
      return { stepIndex: 4, stepCode: 'DEAL_OPENED' };
    case 'NEW':
    default:
      return { stepIndex: 0, stepCode: 'SUBMITTED' };
  }
}
