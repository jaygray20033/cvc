import type { OrderSummaryItem, ShipmentRecord } from '@/features/buyer/api';
import type { HubReportPayload, ReportExportItem } from '@/features/participant/api';
import type { RetailStoreDirectoryItem } from '@/features/retailer/api';
import type { ShippingPresetsResponse } from '@/features/supplier/api';
import { apiRequest } from '@/lib/api-client';

// ---------------------------------------------------------------------------
// F47 — Sales Pipeline, CRM, Campaigns & Logistics Types
// ---------------------------------------------------------------------------

export interface StaffAssigneeOption {
  id: string;
  email: string;
  displayName: string | null;
  roles: string[];
}

export interface StaffSupplierOption {
  id: string;
  name: string;
  province: string | null;
  country: string;
  status: string;
  bankVerificationStatus?: string;
}

export interface StaffRfqQuoteView {
  id: string;
  supplier: { id: string; name: string };
  unitPrice: number | string;
  currency: 'CNY' | 'VND';
  moq: number;
  leadTimeDays: number;
  validUntil: string | null;
  deliveryTerms: string | null;
  note: string | null;
  status: string;
  createdAt: string;
}

export interface StaffSourcingRequest {
  id: string;
  requestNo: string;
  title: string;
  content: string | null;
  quantity: number | null;
  market: string | null;
  category: { id: string; name: string } | null;
  intakeStatus?: string | null;
  workflow: string;
  dealRoomId: string | null;
  targetPrice: number | string | null;
  currency: 'VND' | 'CNY';
  expiresAt: string | null;
  status: string;
  quoteCount: number;
  buyer: { id: string; email: string };
  assignedTo: { id: string; email: string } | null;
  slaDueAt: string | null;
  internalNotes: Array<{ id: string; body: string; authorId: string; createdAt: string }>;
  quotes?: StaffRfqQuoteView[];
  invitations?: Array<{ id: string; supplier: { id: string; name: string }; createdAt: string }>;
  createdAt: string;
  updatedAt: string;
}

export interface StaffOrderItem extends OrderSummaryItem {
  dealRoomId?: string | null;
  assignedToId?: string | null;
  isOverdue?: boolean;
}

export interface SourcingBuyer {
  buyerId: string;
  name: string;
  requestCount: number;
  latestRequestNo: string;
  latestProduct: string;
  updatedAt: string;
}

interface ServicePage<T> {
  policy: { purpose: 'SERVICE'; marketingAllowed: false; retentionMonths: 12 };
  page: number;
  limit: number;
  total: number;
  items: T[];
}

type ServicePrice = { amount: string; currency: 'CNY' | 'VND' | 'USD' };
export interface BuyerDemand {
  support: { createdAt: string; joinedAt: string | null; endedAt: string | null }[];
  requestNo: string;
  updatedAt: string;
  product: string;
  status: string;
  category: string | null;
  market: string | null;
  quantity: number | null;
  unit: string;
  target: (ServicePrice & { unitPrice: boolean }) | null;
  offers: (ServicePrice & {
    label: string | null;
    status: string;
    selected: boolean;
    sentAt: string;
  })[];
  orders: { orderNo: string; status: string }[];
}
export interface ServiceHistory extends ServicePage<BuyerDemand> {
  activityPage: number;
  activityTotal: number;
  activities: {
    occurredAt: string;
    subject: string;
    content: string | null;
    type: string;
    requestNo: string | null;
  }[];
}

export interface StaffCrmContact {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  type: string;
  stage: string;
  stageLabel?: string;
  nextFollowUpAt: string | null;
  reminderNote: string | null;
  notes: string | null;
  assignedTo?: { id: string; email: string } | null;
  store?: { id: string; name: string; province: string | null } | null;
  createdAt: string;
}

export interface StaffCrmPipelineResponse {
  totals: {
    contacts: number;
    active: number;
    won: number;
    lost: number;
    winRate: number;
  };
  kpis: {
    activitiesLast7Days: number;
    newContactsLast30Days: number;
    overdueFollowUps: number;
    upcomingFollowUps: number;
  };
  stages: Array<{
    stage: string;
    label: string;
    count: number;
  }>;
}

export interface AdminCampaignItem {
  id: string;
  name: string;
  status: 'DRAFT' | 'ACTIVE' | 'CLOSED' | 'CANCELLED' | string;
  stage: string;
  capacity: number;
  committed?: number;
  paidAmount?: string;
  deadline: string | null;
  supplierId: string | null;
  supplier?: { id: string; name: string } | null;
  createdById?: string | null;
  participantCount: number;
  economics: {
    costPrice: number | string;
    retailPrice: number | string;
    currency: 'VND' | 'CNY';
    participantShareRate: number | string;
    retailerShareRate: number | string;
    cvcFeeRate: number | string;
    logisticsCost: number | string;
    storageCost: number | string;
    otherCost: number | string;
    depositRate: number | string;
    returnAfterDays: number;
    returnBonusRate: number | string;
  };
  lines: Array<{
    id: string;
    productId: string;
    sku: string;
    name: string;
    plannedQty: number;
    unitPrice: number | string | null;
    currency: 'VND' | 'CNY';
  }>;
  stageLogs?: Array<{
    id: string;
    fromStage: string | null;
    toStage: string;
    note: string | null;
    createdAt: string;
  }>;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// F48 — Field Inspector Visits & QC Reports Types
// ---------------------------------------------------------------------------

export interface InspectableLotItem {
  lotId: string;
  lotNo: string | null;
  expiryAt: string | null;
  storeId: string | null;
  product: { id: string; sku: string; name: string };
  campaign: { id: string; name: string } | null;
}

export interface InspectionVisitCountRow {
  id: string;
  lotId: string;
  lotNo: string | null;
  product: { id: string; sku: string; name: string };
  systemQuantity: number;
  countedQuantity: number;
  difference: number;
  note: string | null;
}

export interface InspectionVisitView {
  id: string;
  storeId: string | null;
  store: { id: string | null; name: string; code: string | null };
  status: 'PENDING' | 'COUNTED' | 'DISCREPANCY' | 'INVESTIGATION' | string;
  note: string | null;
  inspectedAt: string;
  inspector: { id: string; email: string };
  totals: {
    system: number;
    counted: number;
    difference: number;
    absoluteDifference: number;
    warningItems: number;
    requiresInvestigation: boolean;
  };
  counts: InspectionVisitCountRow[];
  photos: Array<{
    id: string;
    fileObjectId: string;
    caption: string | null;
    downloadUrl: string;
  }>;
  storeLots?: InspectableLotItem[];
  createdAt: string;
}

export interface QcChecklistTemplate {
  id: string;
  name: string;
  categoryId: string | null;
  description: string | null;
  items: Array<{ key: string; label: string; required?: boolean }>;
  isActive: boolean;
}

export interface QcReportItem {
  id: string;
  orderId: string | null;
  lotId: string | null;
  campaignId: string | null;
  passed: boolean;
  checkedBy: { id: string; email: string } | null;
  checkedAt: string;
  items: Array<{ key: string; label?: string; passed: boolean; required?: boolean; note?: string }>;
  defects: Array<{ code?: string; description: string; severity?: string; quantity?: number }>;
  note: string | null;
  decision: {
    decision: string;
    note: string;
    remedyDueAt?: string | null;
  } | null;
  createdAt: string;
}

function buildQuery(params: Record<string, string | number | boolean | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') {
      sp.set(k, String(v));
    }
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export const staffApi = {
  // ---- F47: Sourcing Pipeline & Concierge ----
  listSourcingRequests: (
    params: { status?: string; assignedOnly?: boolean; page?: number; limit?: number } = {},
    signal?: AbortSignal,
  ) =>
    apiRequest<{ items: StaffSourcingRequest[]; total: number; page: number; limit: number }>(
      `/api/v1/admin/sourcing-requests${buildQuery({
        status: params.status,
        assignedOnly: params.assignedOnly ? 'true' : undefined,
        page: params.page,
        limit: params.limit,
      })}`,
      { signal },
    ),

  getSourcingRequestDetail: (id: string, signal?: AbortSignal) =>
    apiRequest<StaffSourcingRequest>(`/api/v1/admin/sourcing-requests/${encodeURIComponent(id)}`, {
      signal,
    }),

  listAssignableStaff: (signal?: AbortSignal) =>
    apiRequest<{ items: StaffAssigneeOption[] }>('/api/v1/admin/sourcing-requests/staff', {
      signal,
    }),

  listActiveSuppliers: (signal?: AbortSignal) =>
    apiRequest<{ items: StaffSupplierOption[] }>(
      '/api/v1/admin/suppliers?status=ACTIVE&limit=100',
      {
        signal,
      },
    ),

  assignSourcingRequest: (id: string, body: { assigneeId: string; note?: string }) =>
    apiRequest<StaffSourcingRequest>(
      `/api/v1/admin/sourcing-requests/${encodeURIComponent(id)}/assign`,
      { method: 'POST', body },
    ),

  addInternalNote: (id: string, bodyText: string) =>
    apiRequest<{ id: string; body: string; authorId: string; createdAt: string }>(
      `/api/v1/admin/sourcing-requests/${encodeURIComponent(id)}/notes`,
      { method: 'POST', body: { body: bodyText } },
    ),

  inviteSuppliers: (id: string, supplierIds: string[]) =>
    apiRequest<{ requestId: string; invitedSupplierIds: string[] }>(
      `/api/v1/admin/sourcing-requests/${encodeURIComponent(id)}/invite`,
      { method: 'POST', body: { supplierIds } },
    ),

  openConciergeDealRoom: (body: { requestId: string; quoteId?: string; supplierId?: string }) =>
    apiRequest<{
      requestId: string;
      dealRoomId: string;
      order: { id: string; orderNo: string; status: string };
    }>('/api/v1/admin/concierge/rooms', {
      method: 'POST',
      body,
    }),

  listOrders: (
    params: { status?: string; assignedToMe?: boolean; overdueOnly?: boolean; limit?: number } = {},
    signal?: AbortSignal,
  ) =>
    apiRequest<{ items: StaffOrderItem[]; total: number }>(
      `/api/v1/orders${buildQuery({
        status: params.status,
        assignedToMe: params.assignedToMe ? 'true' : undefined,
        overdueOnly: params.overdueOnly ? 'true' : undefined,
        limit: params.limit ?? 40,
      })}`,
      { signal },
    ),

  // ---- F47: CRM Network ----
  sourcingBuyers: (q: string, page: number, signal?: AbortSignal) =>
    apiRequest<ServicePage<SourcingBuyer>>(
      '/api/v1/admin/crm/sourcing-buyers' + buildQuery({ q, page }),
      { signal },
    ),
  sourcingHistory: (id: string, page: number, activityPage: number, signal?: AbortSignal) =>
    apiRequest<ServiceHistory>(
      '/api/v1/admin/crm/sourcing-buyers/' +
        encodeURIComponent(id) +
        buildQuery({ page, activityPage }),
      { signal },
    ),
  getCrmPipeline: (signal?: AbortSignal) =>
    apiRequest<StaffCrmPipelineResponse>('/api/v1/admin/crm/pipeline', { signal }),

  listCrmContacts: (params: { stage?: string; q?: string } = {}, signal?: AbortSignal) =>
    apiRequest<{ items: StaffCrmContact[]; total: number }>(
      `/api/v1/admin/crm/contacts${buildQuery({ ...params, limit: 50 })}`,
      { signal },
    ),

  createCrmContact: (body: {
    name: string;
    phone?: string;
    email?: string;
    type?: string;
    stage?: string;
    nextFollowUpAt?: string;
    notes?: string;
  }) =>
    apiRequest<StaffCrmContact>('/api/v1/admin/crm/contacts', {
      method: 'POST',
      body,
    }),

  logCrmActivity: (
    contactId: string,
    body: {
      type: 'CALL' | 'VISIT' | 'NOTE' | 'EMAIL';
      subject: string;
      content?: string;
      stage?: string;
    },
  ) =>
    apiRequest(`/api/v1/admin/crm/contacts/${encodeURIComponent(contactId)}/activities`, {
      method: 'POST',
      body,
    }),

  // ---- F47 & F52: Campaigns ----
  listAdminCampaigns: (params: { status?: string; q?: string } = {}, signal?: AbortSignal) =>
    apiRequest<{ items: AdminCampaignItem[]; total: number }>(
      `/api/v1/admin/campaigns${buildQuery({ ...params, limit: 50 })}`,
      { signal },
    ),

  previewCampaignEconomics: (body: {
    costPrice: number;
    retailPrice: number;
    logisticsCost?: number;
    storageCost?: number;
    otherCost?: number;
    participantShareRate: number;
    retailerShareRate: number;
    cvcFeeRate: number;
    capacity?: number;
  }) =>
    apiRequest<{
      unit: {
        costPrice: number;
        totalCost: number;
        retailPrice: number;
        expectedProfit: number;
        participantShare: number;
        retailerShare: number;
        cvcShare: number;
      };
      disclaimer: string;
    }>('/api/v1/admin/campaigns/preview-economics', {
      method: 'POST',
      body,
    }),

  createCampaign: (body: {
    name: string;
    capacity: number;
    costPrice: number;
    retailPrice: number;
    logisticsCost?: number;
    storageCost?: number;
    otherCost?: number;
    participantShareRate: number;
    retailerShareRate: number;
    cvcFeeRate: number;
    lines?: Array<{ productId: string; plannedQty: number }>;
  }) =>
    apiRequest<AdminCampaignItem>('/api/v1/admin/campaigns', {
      method: 'POST',
      body,
    }),

  publishCampaign: (id: string) =>
    apiRequest<AdminCampaignItem>(`/api/v1/admin/campaigns/${encodeURIComponent(id)}/publish`, {
      method: 'POST',
      body: {},
    }),

  listCatalogProductsForPicker: (signal?: AbortSignal) =>
    apiRequest<{ items: Array<{ id: string; sku: string; name: string; status: string }> }>(
      '/api/v1/admin/products?limit=50',
      { signal },
    ),

  // ---- F47: Logistics & Milestones ----
  getShippingPresets: (signal?: AbortSignal) =>
    apiRequest<ShippingPresetsResponse>('/api/v1/shipments/presets', { signal }),

  listOrderShipments: (orderId: string, signal?: AbortSignal) =>
    apiRequest<{ orderId: string; items: ShipmentRecord[] }>(
      `/api/v1/orders/${encodeURIComponent(orderId)}/shipments`,
      { signal },
    ),

  createOrderShipment: (
    orderId: string,
    body: { carrier: string; trackingNo: string; trackingUrl?: string },
  ) =>
    apiRequest<ShipmentRecord>(`/api/v1/orders/${encodeURIComponent(orderId)}/shipments`, {
      method: 'POST',
      body,
    }),

  addShipmentStop: (
    shipmentId: string,
    body: { type: string; description: string; location?: string },
  ) =>
    apiRequest(`/api/v1/shipments/${encodeURIComponent(shipmentId)}/stops`, {
      method: 'POST',
      body,
    }),

  // ---- F47: Personal Sales Report ----
  getSalesReport: (params: { from?: string; to?: string } = {}, signal?: AbortSignal) =>
    apiRequest<HubReportPayload>(`/api/v1/reports/sales${buildQuery(params)}`, { signal }),

  exportSalesReport: (body: { format: 'xlsx' | 'pdf'; from?: string; to?: string }) =>
    apiRequest<ReportExportItem>('/api/v1/reports/sales/export', {
      method: 'POST',
      body,
    }),

  // ---- F48: Field Inspector Visits & QC ----
  listStoresDirectory: (signal?: AbortSignal) =>
    apiRequest<{ items: RetailStoreDirectoryItem[] }>('/api/v1/retail/stores/directory', {
      signal,
    }),

  listVisits: (params: { storeId?: string; status?: string } = {}, signal?: AbortSignal) =>
    apiRequest<{ items: InspectionVisitView[]; total: number }>(
      `/api/v1/inspector/visits${buildQuery({ ...params, limit: 40 })}`,
      { signal },
    ),

  getVisitDetail: (id: string, signal?: AbortSignal) =>
    apiRequest<InspectionVisitView>(`/api/v1/inspector/visits/${encodeURIComponent(id)}`, {
      signal,
    }),

  createVisit: (body: { storeId?: string; note?: string }) =>
    apiRequest<InspectionVisitView>('/api/v1/inspector/visits', {
      method: 'POST',
      body,
    }),

  listInspectableLots: (
    params: { storeId?: string; campaignId?: string } = {},
    signal?: AbortSignal,
  ) =>
    apiRequest<{ items: InspectableLotItem[] }>(
      `/api/v1/inspector/visits/lots${buildQuery(params)}`,
      { signal },
    ),

  submitVisitCounts: (
    visitId: string,
    counts: Array<{ lotId: string; countedQuantity: number; note?: string }>,
  ) =>
    apiRequest<InspectionVisitView>(
      `/api/v1/inspector/visits/${encodeURIComponent(visitId)}/counts`,
      {
        method: 'POST',
        body: { counts },
      },
    ),

  attachVisitPhoto: (visitId: string, body: { fileObjectId: string; caption?: string }) =>
    apiRequest(`/api/v1/inspector/visits/${encodeURIComponent(visitId)}/photos`, {
      method: 'POST',
      body,
    }),

  listQcChecklists: (signal?: AbortSignal) =>
    apiRequest<QcChecklistTemplate[]>('/api/v1/inspector/qc-reports/checklists', { signal }),

  listQcReports: (signal?: AbortSignal) =>
    apiRequest<{ items: QcReportItem[]; total: number }>('/api/v1/inspector/qc-reports?limit=40', {
      signal,
    }),

  createQcReport: (body: {
    orderId?: string;
    campaignId?: string;
    lotId?: string;
    templateId?: string;
    passed: boolean;
    items?: Array<{
      key: string;
      label?: string;
      passed: boolean;
      required?: boolean;
      note?: string;
    }>;
    defects?: Array<{
      description: string;
      severity?: 'LOW' | 'MEDIUM' | 'HIGH';
      quantity?: number;
    }>;
    note?: string;
  }) =>
    apiRequest<QcReportItem>('/api/v1/inspector/qc-reports', {
      method: 'POST',
      body,
    }),
};
