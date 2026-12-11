import type { ParticipationPaymentView, PreparedContractDetail } from '@/features/participant/api';
import { apiRequest } from '@/lib/api-client';

export interface SignUrlResponse {
  driver: string;
  url?: string | null;
  instruction?: string | null;
}

// ---------------------------------------------------------------------------
// Retailer Stores (F39, F40, F41)
// ---------------------------------------------------------------------------

export interface RetailStoreItem {
  id: string;
  ownerId: string | null;
  name: string;
  code: string | null;
  province: string | null;
  district: string | null;
  address: string | null;
  phone: string | null;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface RetailStoreDirectoryItem {
  id: string;
  name: string;
  code: string | null;
  province: string | null;
  district: string | null;
  ownerId: string | null;
}

// ---------------------------------------------------------------------------
// Retail Catalog & Listings (F38)
// ---------------------------------------------------------------------------

export interface RetailListingEconomics {
  retailerEarningPerUnit: number;
  retailerEarningTotal: number;
  expectedProfitPerUnit: number | null;
  cvcSharePerUnit: number | null;
  participantSharePerUnit: number | null;
  retailerShareRate: number | null;
  participantShareRate: number | null;
  cvcFeeRate: number | null;
  costPrice?: number | null;
  logisticsCost?: number | null;
  storageCost?: number | null;
  otherCost?: number | null;
  totalCost?: number | null;
}

export interface RetailCooperationTerms {
  kycRequired: boolean;
  minQuantity: number;
  maxQuantity: number | null;
  maxQuantityAvailable: number;
  depositRequired: boolean | null;
  depositRate: number | null;
  depositAmountPerUnit: number | null;
  returnAfterDays: number | null;
  returnBonusRate: number | null;
  note: string;
}

export interface RetailListingItem {
  id: string;
  title: string | null;
  imageS3Key?: string | null;
  product: {
    id: string;
    sku: string;
    name: string;
    spec: string | null;
    category: { id: string; name: string; slug: string } | null;
  };
  store: {
    id: string;
    name: string;
    code: string | null;
    province?: string | null;
    district?: string | null;
  } | null;
  campaign: {
    id: string;
    name: string;
    stage: string;
  } | null;
  salePrice: number;
  currency: 'VND' | 'CNY';
  quantityRemaining: number;
  isActive: boolean;
  economicsLocked: boolean;
  retailerEarning: number | null;
  economics: RetailListingEconomics | null;
  cooperationTerms: RetailCooperationTerms;
  canRegister: boolean;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Retail Registrations, Agreement & Deposit (F39)
// ---------------------------------------------------------------------------

export interface RetailRegistrationSummary {
  id: string;
  registrationNo: string;
  listingId: string;
  userId: string;
  storeId: string;
  quantity: number;
  status: 'REGISTERED' | 'PENDING_SIGN' | 'PENDING_DEPOSIT' | 'ACTIVE' | 'REJECTED' | 'CANCELLED';
  salePrice: number;
  retailerShareAmount: number;
  totalRetailerEarning?: number;
  currency: 'VND' | 'CNY';
  depositRequired: boolean;
  depositRate: number;
  depositAmount: number;
  rejectionReason: string | null;
  cancelReason: string | null;
  note: string | null;
  signedAt: string | null;
  depositPaidAt: string | null;
  activatedAt: string | null;
  listing: {
    id: string;
    title: string | null;
    quantityRemaining?: number;
    product: {
      id: string;
      sku: string;
      name: string;
      spec?: string | null;
      category?: { id: string; name: string; slug: string } | null;
    };
    campaign?: {
      id: string;
      name: string;
      stage: string;
    } | null;
  };
  store: {
    id: string;
    name: string;
    code: string | null;
  };
  createdAt: string;
  updatedAt?: string;
}

export interface RetailRegistrationDetail extends RetailRegistrationSummary {
  contract: {
    id: string;
    providerRef: string | null;
    status: string;
    templateVersion: number;
    createdAt: string;
  } | null;
  payments: ParticipationPaymentView[];
}

export interface RetailRegistrationContractPreview {
  registrationId: string;
  templateId: string;
  templateVersion: number;
  contractNo: string | null;
  contractStatus: string | null;
  depositRequired: boolean;
  depositAmount: string | number;
  content: string;
}

export interface RetailDepositResponse {
  registrationId: string;
  depositRequired: boolean;
  depositAmount: string | number;
  reused: boolean;
  payment: ParticipationPaymentView;
}

// ---------------------------------------------------------------------------
// POS Sales, Scan, CSV Import & Reversal (F40)
// ---------------------------------------------------------------------------

export interface RetailSaleLineView {
  id?: string;
  productId: string;
  sku?: string;
  productName?: string;
  product?: { id: string; sku: string; name: string };
  quantity: number;
  unitPrice: number | string;
  currency?: 'VND' | 'CNY';
}

export interface RetailSaleItem {
  id: string;
  saleNo: string | null;
  storeId: string;
  store?: { id: string; name: string; code: string | null } | null;
  campaignId: string | null;
  soldAt: string;
  totalAmount: number | string;
  currency: 'VND' | 'CNY';
  source: 'MANUAL' | 'IMPORT' | 'SCAN' | 'POS_SYNC' | string;
  status: 'COMPLETED' | 'REVERSED' | string;
  kind: 'SALE' | 'REVERSAL' | string;
  clientRef: string | null;
  reversalOfId?: string | null;
  reversalReason?: string | null;
  note: string | null;
  lines: RetailSaleLineView[];
}

export interface SaleCsvImportRowError {
  row: number;
  sku?: string;
  code?: string;
  message: string;
}

export interface SaleCsvImportResponse {
  dryRun: boolean;
  importId?: string | null;
  fileName: string;
  totalRows: number;
  validRows?: number;
  successRows?: number;
  failedRows: number;
  status?: string;
  errors: SaleCsvImportRowError[];
  preview?: Array<{
    row: number;
    sku: string;
    productName?: string;
    quantity: number;
    unitPrice: number;
    soldAt?: string | null;
    clientRef?: string | null;
  }>;
}

export interface PosSyncResultRow {
  externalId: string;
  status: 'CREATED' | 'SKIPPED' | 'FAILED';
  saleId?: string;
  saleNo?: string | null;
  code?: string;
  message?: string;
}

export interface PosSyncResponse {
  created: number;
  skipped: number;
  failed: number;
  results: PosSyncResultRow[];
}

// ---------------------------------------------------------------------------
// Store Inventory, Inbound Allocations, Transfers & Restock (F41)
// ---------------------------------------------------------------------------

export interface StoreInventoryBalanceItem {
  storeId: string;
  store: { id: string; name: string; code: string | null };
  lotId: string;
  lotNo: string | null;
  expiryAt: string | null;
  campaign: { id: string; name: string } | null;
  product: { id: string; sku: string; name: string };
  quantity: number;
  movementTotal: number;
  reconciled: boolean;
  lowStock: boolean;
}

export interface StoreInventoryResponse {
  items: StoreInventoryBalanceItem[];
  total: number;
  page: number;
  limit: number;
  lowStockThreshold: number;
  summary: {
    balances: number;
    totalUnits: number;
    lowStockCount: number;
  };
}

export interface RetailAllocationItem {
  id: string;
  campaignId: string;
  campaign: { id: string; name: string } | null;
  storeId: string;
  store: { id: string; name: string; code: string | null };
  kind: 'PICKUP' | 'RESALE' | string;
  status: 'ALLOCATED' | 'IN_TRANSIT' | 'RECEIVED' | 'CANCELLED' | string;
  allocatedAt: string;
  receivedAt: string | null;
  note: string | null;
  lines: Array<{
    productId: string;
    sku: string;
    productName: string;
    quantity: number;
  }>;
  totalQuantity: number;
}

export interface RetailTransferItem {
  id: string;
  fromStore: { id: string; name: string; code: string | null };
  toStore: { id: string; name: string; code: string | null };
  campaignId: string | null;
  campaign: { id: string; name: string } | null;
  productId: string | null;
  product: { id: string; sku: string; name: string } | null;
  lotId: string | null;
  lot: { id: string; lotNo: string | null } | null;
  quantity: number;
  receivedQuantity: number | null;
  discrepancyQuantity: number | null;
  discrepancyReason: string | null;
  status: 'CREATED' | 'IN_TRANSIT' | 'RECEIVED' | 'DISCREPANCY' | 'CANCELLED' | string;
  sentAt: string;
  receivedAt: string | null;
  note: string | null;
  receipts: Array<{
    id: string;
    fileObjectId: string | null;
    note: string | null;
    createdAt: string;
  }>;
}

export interface RestockRequestItem {
  id: string;
  storeId: string;
  store?: { id: string; name: string; code: string | null } | null;
  productId: string;
  product?: { id: string; sku: string; name: string } | null;
  quantity: number;
  reason: string | null;
  status: 'OPEN' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | string;
  rejectionReason: string | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Period Settlements & Store Returns (F42)
// ---------------------------------------------------------------------------

export interface RetailSettlementItem {
  id: string;
  settlementNo: string;
  ownerType: string;
  ownerId: string;
  storeId: string | null;
  store: { id: string; name: string; code: string | null } | null;
  periodStart: string;
  periodEnd: string;
  periodType: 'WEEKLY' | 'MONTHLY' | string;
  saleCount: number;
  salesRevenue: number;
  retailerEarning: number;
  returnAmount: number;
  amountDue: number;
  debtAmount: number;
  currency: 'VND' | 'CNY';
  status:
    | 'DRAFT'
    | 'CONFIRMED_BY_RETAILER'
    | 'PENDING'
    | 'APPROVED'
    | 'DISPUTED'
    | 'PAID'
    | 'CANCELLED'
    | string;
  confirmedAt: string | null;
  approvedAt: string | null;
  paidAt: string | null;
  disputedAt: string | null;
  disputeReason: string | null;
  disputeEvidence: string[];
  paymentTransactionRef: string | null;
  note: string | null;
  createdAt: string;
}

export interface RetailReturnItem {
  id: string;
  returnNo: string;
  storeId: string;
  saleId: string | null;
  reason: string;
  photos: string[];
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | string;
  resolution: 'RESTOCK' | 'SCRAP' | 'EXCHANGE' | null;
  refundAmount: number | string;
  currency: 'VND' | 'CNY';
  decisionNote: string | null;
  createdAt: string;
  lines: Array<{
    id?: string;
    productId: string;
    sku?: string;
    productName?: string;
    quantity: number;
    unitPrice: number | string;
    amount: number | string;
  }>;
}

function buildQuery(params: Record<string, string | number | boolean | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') {
      sp.set(k, String(v));
    }
  }
  const str = sp.toString();
  return str ? `?${str}` : '';
}

export const retailerApi = {
  // Stores
  listMyStores: (signal?: AbortSignal) =>
    apiRequest<{ items: RetailStoreItem[] }>('/api/v1/retail/stores', { signal }),

  listStoreDirectory: (signal?: AbortSignal) =>
    apiRequest<{ items: RetailStoreDirectoryItem[] }>('/api/v1/retail/stores/directory', {
      signal,
    }),

  createStore: (body: {
    name: string;
    code?: string;
    province?: string;
    district?: string;
    address?: string;
    phone?: string;
  }) =>
    apiRequest<RetailStoreItem>('/api/v1/retail/stores', {
      method: 'POST',
      body,
    }),

  // Catalog (F38)
  listListings: (
    params: { q?: string; category?: string; page?: number; limit?: number } = {},
    signal?: AbortSignal,
  ) =>
    apiRequest<{ items: RetailListingItem[]; total: number; page: number; limit: number }>(
      `/api/v1/retail/listings${buildQuery(params)}`,
      { signal },
    ),

  getListingDetail: (id: string, signal?: AbortSignal) =>
    apiRequest<RetailListingItem>(`/api/v1/retail/listings/${encodeURIComponent(id)}`, { signal }),

  // Registrations & Agreement & Deposit (F39)
  listMyRegistrations: (
    params: { status?: string; listingId?: string; page?: number; limit?: number } = {},
    signal?: AbortSignal,
  ) =>
    apiRequest<{
      items: RetailRegistrationSummary[];
      total: number;
      page: number;
      limit: number;
    }>(`/api/v1/retail/registrations${buildQuery(params)}`, { signal }),

  getRegistrationDetail: (id: string, signal?: AbortSignal) =>
    apiRequest<RetailRegistrationDetail>(`/api/v1/retail/registrations/${encodeURIComponent(id)}`, {
      signal,
    }),

  createRegistration: (
    body: { listingId: string; storeId: string; quantity: number; note?: string },
    idempotencyKey?: string,
  ) =>
    apiRequest<RetailRegistrationSummary>('/api/v1/retail/registrations', {
      method: 'POST',
      idempotent: idempotencyKey ?? true,
      body,
    }),

  getRegistrationContractPreview: (id: string, signal?: AbortSignal) =>
    apiRequest<RetailRegistrationContractPreview>(
      `/api/v1/retail/registrations/${encodeURIComponent(id)}/contract`,
      { signal },
    ),

  prepareRegistrationContract: (id: string) =>
    apiRequest<PreparedContractDetail>(
      `/api/v1/contracts/owner/retail-registration/${encodeURIComponent(id)}`,
      { method: 'POST', body: {} },
    ),

  getContractSignUrl: (contractId: string, signal?: AbortSignal) =>
    apiRequest<SignUrlResponse>(`/api/v1/contracts/${encodeURIComponent(contractId)}/sign-url`, {
      signal,
    }),

  getContractDocumentUrl: (contractId: string, signal?: AbortSignal) =>
    apiRequest<{ url: string; expiresIn: number }>(
      `/api/v1/contracts/${encodeURIComponent(contractId)}/document`,
      { signal },
    ),

  uploadSignedContractPdf: (contractId: string, body: { fileId: string; note?: string }) =>
    apiRequest<PreparedContractDetail>(
      `/api/v1/contracts/${encodeURIComponent(contractId)}/signed-file`,
      {
        method: 'POST',
        body,
      },
    ),

  simulateSignRegistration: (id: string, note?: string) =>
    apiRequest<{ registrationId: string; status: string; contractId: string }>(
      `/api/v1/retail/registrations/${encodeURIComponent(id)}/sign`,
      {
        method: 'POST',
        body: { method: 'MANUAL', ...(note ? { note } : {}) },
      },
    ),

  initOrSubmitDeposit: (
    id: string,
    body: {
      fileObjectId?: string;
      amount?: number;
      transferredAt?: string;
      senderBank?: string;
      transactionRef?: string;
      note?: string;
    },
    idempotencyKey?: string,
  ) =>
    apiRequest<RetailDepositResponse>(
      `/api/v1/retail/registrations/${encodeURIComponent(id)}/deposit`,
      {
        method: 'POST',
        idempotent: idempotencyKey ?? true,
        body,
      },
    ),

  cancelRegistration: (id: string, reason?: string) =>
    apiRequest<RetailRegistrationDetail>(
      `/api/v1/retail/registrations/${encodeURIComponent(id)}/cancel`,
      {
        method: 'POST',
        body: reason ? { reason } : {},
      },
    ),

  // POS & Sales (F40)
  listSales: (
    params: {
      storeId?: string;
      status?: string;
      source?: string;
      page?: number;
      limit?: number;
    } = {},
    signal?: AbortSignal,
  ) =>
    apiRequest<{ items: RetailSaleItem[]; total: number; page: number; limit: number }>(
      `/api/v1/retail/sales${buildQuery(params)}`,
      { signal },
    ),

  recordSale: (
    body: {
      storeId: string;
      clientRef?: string;
      note?: string;
      lines: Array<{ productId?: string; sku?: string; quantity: number; unitPrice: number }>;
    },
    idempotencyKey?: string,
  ) =>
    apiRequest<RetailSaleItem>('/api/v1/retail/sales', {
      method: 'POST',
      idempotent: idempotencyKey ?? true,
      body,
    }),

  scanSale: (
    body: {
      storeId: string;
      code: string;
      quantity: number;
      unitPrice?: number;
      clientRef?: string;
      note?: string;
    },
    idempotencyKey?: string,
  ) =>
    apiRequest<RetailSaleItem>('/api/v1/retail/sales/scan', {
      method: 'POST',
      idempotent: idempotencyKey ?? true,
      body,
    }),

  importSalesCsv: (
    body: {
      storeId: string;
      fileName: string;
      content: string;
      onError?: 'abort' | 'skip';
      dryRun: boolean;
    },
    idempotencyKey?: string,
  ) =>
    apiRequest<SaleCsvImportResponse>('/api/v1/retail/sales/import', {
      method: 'POST',
      idempotent: idempotencyKey ?? true,
      body,
    }),

  posSyncBatch: (
    body: {
      storeId: string;
      transactions: Array<{
        externalId: string;
        soldAt?: string;
        note?: string;
        lines: Array<{ productId?: string; sku?: string; quantity: number; unitPrice: number }>;
      }>;
    },
    idempotencyKey?: string,
  ) =>
    apiRequest<PosSyncResponse>('/api/v1/retail/sales/pos-sync', {
      method: 'POST',
      idempotent: idempotencyKey ?? true,
      body,
    }),

  reverseSale: (saleId: string, reason: string, idempotencyKey?: string) =>
    apiRequest<{ original: RetailSaleItem; reversal: RetailSaleItem }>(
      `/api/v1/retail/sales/${encodeURIComponent(saleId)}/reverse`,
      {
        method: 'POST',
        idempotent: idempotencyKey ?? true,
        body: { reason },
      },
    ),

  // Store Inventory, Allocations, Transfers & Restock (F41)
  getStoreInventory: (storeId: string, signal?: AbortSignal) =>
    apiRequest<StoreInventoryResponse>(
      `/api/v1/inventory${buildQuery({ store: storeId, limit: 100 })}`,
      { signal },
    ),

  listAllocations: (
    params: { storeId?: string; status?: string; page?: number; limit?: number } = {},
    signal?: AbortSignal,
  ) =>
    apiRequest<{ items: RetailAllocationItem[]; total: number; page: number; limit: number }>(
      `/api/v1/allocations${buildQuery(params)}`,
      { signal },
    ),

  advanceAllocation: (id: string, note?: string, idempotencyKey?: string) =>
    apiRequest<RetailAllocationItem>(`/api/v1/allocations/${encodeURIComponent(id)}/next`, {
      method: 'POST',
      idempotent: idempotencyKey ?? true,
      body: note ? { note } : {},
    }),

  listTransfers: (
    params: { storeId?: string; status?: string; page?: number; limit?: number } = {},
    signal?: AbortSignal,
  ) =>
    apiRequest<{ items: RetailTransferItem[]; total: number; page: number; limit: number }>(
      `/api/v1/transfers${buildQuery(params)}`,
      { signal },
    ),

  createTransfer: (
    body: {
      fromStoreId: string;
      toStoreId: string;
      productId: string;
      lotId?: string;
      quantity: number;
      note?: string;
    },
    idempotencyKey?: string,
  ) =>
    apiRequest<RetailTransferItem>('/api/v1/transfers', {
      method: 'POST',
      idempotent: idempotencyKey ?? true,
      body,
    }),

  receiveTransfer: (
    id: string,
    body: {
      receivedQuantity: number;
      discrepancyReason?: string;
      note?: string;
      receipts?: Array<{ fileObjectId?: string; note?: string }>;
    },
    idempotencyKey?: string,
  ) =>
    apiRequest<RetailTransferItem>(`/api/v1/transfers/${encodeURIComponent(id)}/receive`, {
      method: 'POST',
      idempotent: idempotencyKey ?? true,
      body,
    }),

  listRestockRequests: (storeId?: string, signal?: AbortSignal) =>
    apiRequest<{ items: RestockRequestItem[]; total: number }>(
      `/api/v1/inventory/restock-requests${buildQuery({ storeId, limit: 50 })}`,
      { signal },
    ),

  createRestockRequest: (
    body: { storeId: string; productId: string; quantity: number; reason?: string },
    idempotencyKey?: string,
  ) =>
    apiRequest<RestockRequestItem>('/api/v1/inventory/restock-requests', {
      method: 'POST',
      idempotent: idempotencyKey ?? true,
      body,
    }),

  // Settlements & Faulty Goods Returns (F42)
  listSettlements: (
    params: { storeId?: string; status?: string; page?: number; limit?: number } = {},
    signal?: AbortSignal,
  ) =>
    apiRequest<{ items: RetailSettlementItem[]; total: number; page: number; limit: number }>(
      `/api/v1/retail/settlements${buildQuery(params)}`,
      { signal },
    ),

  confirmSettlement: (id: string, idempotencyKey?: string) =>
    apiRequest<RetailSettlementItem>(
      `/api/v1/retail/settlements/${encodeURIComponent(id)}/confirm`,
      {
        method: 'POST',
        idempotent: idempotencyKey ?? true,
        body: {},
      },
    ),

  disputeSettlement: (
    id: string,
    body: { reason: string; evidenceFileIds?: string[] },
    idempotencyKey?: string,
  ) =>
    apiRequest<RetailSettlementItem>(
      `/api/v1/retail/settlements/${encodeURIComponent(id)}/dispute`,
      {
        method: 'POST',
        idempotent: idempotencyKey ?? true,
        body,
      },
    ),

  listReturns: (
    params: { storeId?: string; status?: string; page?: number; limit?: number } = {},
    signal?: AbortSignal,
  ) =>
    apiRequest<{ items: RetailReturnItem[]; total: number; page: number; limit: number }>(
      `/api/v1/retail/returns${buildQuery(params)}`,
      { signal },
    ),

  createReturn: (
    body: {
      storeId: string;
      saleId?: string;
      reason: string;
      photos: string[];
      lines: Array<{ productId?: string; sku?: string; quantity: number; unitPrice?: number }>;
    },
    idempotencyKey?: string,
  ) =>
    apiRequest<RetailReturnItem>('/api/v1/retail/returns', {
      method: 'POST',
      idempotent: idempotencyKey ?? true,
      body,
    }),
};
