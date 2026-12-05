// P4.41 — allocation and store-to-store transfer state machines.
//
// Allocation (admin/ops hands campaign goods to a store):
//   allocated -> in_transit -> received, with cancelled before receipt.
//
// Transfer (store A sends to store B):
//   created -> in_transit -> received | discrepancy, with cancelled before
//   dispatch. A short receipt ends in DISCREPANCY and keeps the missing units
//   in the discrepancy bucket so the total stock is still accounted for.
//
// The API only exposes create + receive for a transfer, so create dispatches in
// the same request (CREATED is written first inside the transaction, then the
// transition to IN_TRANSIT is applied).

export const ALLOCATION_STATUSES = ['ALLOCATED', 'IN_TRANSIT', 'RECEIVED', 'CANCELLED'] as const;

export type AllocationStatusCode = (typeof ALLOCATION_STATUSES)[number];

export const ALLOCATION_TRANSITIONS: Record<AllocationStatusCode, readonly AllocationStatusCode[]> =
  {
    ALLOCATED: ['IN_TRANSIT', 'CANCELLED'],
    IN_TRANSIT: ['RECEIVED', 'CANCELLED'],
    RECEIVED: [],
    CANCELLED: [],
  };

export const INVENTORY_ACTOR_ROLES = ['retailer', 'sales', 'admin', 'system'] as const;

export type InventoryActorRole = (typeof INVENTORY_ACTOR_ROLES)[number];

export const ALLOCATION_TRANSITION_ACTORS: Record<
  AllocationStatusCode,
  Partial<Record<AllocationStatusCode, readonly InventoryActorRole[]>>
> = {
  ALLOCATED: {
    IN_TRANSIT: ['retailer', 'sales', 'admin'],
    CANCELLED: ['sales', 'admin'],
  },
  IN_TRANSIT: {
    RECEIVED: ['retailer', 'sales', 'admin'],
    CANCELLED: ['sales', 'admin'],
  },
  RECEIVED: {},
  CANCELLED: {},
};

export interface AllocationStateSnapshot {
  status: AllocationStatusCode;
}

export type AllocationTransitionResult =
  | { ok: true; from: AllocationStatusCode; to: AllocationStatusCode }
  | { ok: false; code: 'INVALID_TRANSITION' | 'FORBIDDEN'; message: string };

export function allocationTransition(
  allocation: AllocationStateSnapshot,
  to: AllocationStatusCode,
  actor: { role: InventoryActorRole },
): AllocationTransitionResult {
  const from = allocation.status;
  const allowed = ALLOCATION_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    return {
      ok: false,
      code: 'INVALID_TRANSITION',
      message: `Không thể chuyển trạng thái phân bổ từ ${from} sang ${to}.`,
    };
  }
  const roles = ALLOCATION_TRANSITION_ACTORS[from]?.[to] ?? [];
  if (!roles.includes(actor.role)) {
    return {
      ok: false,
      code: 'FORBIDDEN',
      message: `Vai trò ${actor.role} không được thực hiện bước này.`,
    };
  }
  return { ok: true, from, to };
}

export const TRANSFER_STATUSES = [
  'CREATED',
  'IN_TRANSIT',
  'RECEIVED',
  'DISCREPANCY',
  'CANCELLED',
] as const;

export type TransferStatusCode = (typeof TRANSFER_STATUSES)[number];

export const TRANSFER_TRANSITIONS: Record<TransferStatusCode, readonly TransferStatusCode[]> = {
  CREATED: ['IN_TRANSIT', 'CANCELLED'],
  IN_TRANSIT: ['RECEIVED', 'DISCREPANCY', 'CANCELLED'],
  RECEIVED: [],
  DISCREPANCY: [],
  CANCELLED: [],
};

export const TRANSFER_TRANSITION_ACTORS: Record<
  TransferStatusCode,
  Partial<Record<TransferStatusCode, readonly InventoryActorRole[]>>
> = {
  CREATED: {
    IN_TRANSIT: ['retailer', 'sales', 'admin'],
    CANCELLED: ['retailer', 'sales', 'admin'],
  },
  IN_TRANSIT: {
    RECEIVED: ['retailer', 'sales', 'admin'],
    DISCREPANCY: ['retailer', 'sales', 'admin'],
    CANCELLED: ['sales', 'admin'],
  },
  RECEIVED: {},
  DISCREPANCY: {},
  CANCELLED: {},
};

export interface TransferStateSnapshot {
  status: TransferStatusCode;
}

export type TransferTransitionResult =
  | { ok: true; from: TransferStatusCode; to: TransferStatusCode }
  | { ok: false; code: 'INVALID_TRANSITION' | 'FORBIDDEN'; message: string };

export function transferTransition(
  transfer: TransferStateSnapshot,
  to: TransferStatusCode,
  actor: { role: InventoryActorRole },
): TransferTransitionResult {
  const from = transfer.status;
  const allowed = TRANSFER_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    return {
      ok: false,
      code: 'INVALID_TRANSITION',
      message: `Không thể chuyển trạng thái chuyển hàng từ ${from} sang ${to}.`,
    };
  }
  const roles = TRANSFER_TRANSITION_ACTORS[from]?.[to] ?? [];
  if (!roles.includes(actor.role)) {
    return {
      ok: false,
      code: 'FORBIDDEN',
      message: `Vai trò ${actor.role} không được thực hiện bước này.`,
    };
  }
  return { ok: true, from, to };
}

export interface TransferOutcome {
  status: Extract<TransferStatusCode, 'RECEIVED' | 'DISCREPANCY'>;
  receivedQuantity: number;
  discrepancyQuantity: number;
}

// A receipt with fewer units than sent is a discrepancy; everything else is a
// clean receipt. Over-receipt is rejected by the caller (never add stock).
export function transferOutcome(sentQuantity: number, receivedQuantity: number): TransferOutcome {
  if (!Number.isInteger(sentQuantity) || sentQuantity < 0) {
    throw new Error('Số lượng gửi không hợp lệ.');
  }
  if (!Number.isInteger(receivedQuantity) || receivedQuantity < 0) {
    throw new Error('Số lượng thực nhận không hợp lệ.');
  }
  if (receivedQuantity > sentQuantity) {
    throw new Error('Số lượng thực nhận không được vượt số lượng gửi.');
  }
  const discrepancyQuantity = sentQuantity - receivedQuantity;
  return {
    status: discrepancyQuantity > 0 ? 'DISCREPANCY' : 'RECEIVED',
    receivedQuantity,
    discrepancyQuantity,
  };
}

// Still holding stock in the transit bucket (dispatch happened, receipt not yet).
export function holdsTransitStock(status: unknown): boolean {
  return String(status) === 'IN_TRANSIT';
}
