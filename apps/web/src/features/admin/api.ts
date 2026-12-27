import type { AdminGroup, CompanyProfileGroup, Role } from '@cvc/shared';

import type { HubReportPayload, ReportExportItem } from '@/features/participant/api';
import type { AdminCampaignItem, InspectionVisitView, QcReportItem } from '@/features/staff/api';
import { apiRequest } from '@/lib/api-client';

// ---------------------------------------------------------------------------
// F49 — Admin Dashboard
// ---------------------------------------------------------------------------

export interface AdminDashboardResponse {
  period: { from: string; to: string };
  currency: 'VND' | 'CNY';
  kpis: {
    feeRevenue: string;
    activeCampaigns: number;
    pendingRfqs: number;
    overdueOrders: number;
    moneyIn: string;
    moneyOut: string;
    moneyHeld: string;
  };
  alerts: Array<{
    key:
      | 'ledgerMismatch'
      | 'overdueProofs'
      | 'deadLetterJobs'
      | 'pendingKyc'
      | 'overdueOrders'
      | 'inventoryDiscrepancy'
      | string;
    severity: 'critical' | 'warning' | 'info';
    count: number;
    targetPath: string;
  }>;
  series: Array<{
    bucket: string;
    feeRevenue: number;
    moneyIn: number;
    moneyOut: number;
    ordersCount: number;
  }>;
}

// ---------------------------------------------------------------------------
// F50 — Admin Users & KYC
// ---------------------------------------------------------------------------

export interface AdminUserItem {
  id: string;
  email: string;
  status: 'PENDING_VERIFICATION' | 'ACTIVE' | 'DISABLED' | string;
  emailVerifiedAt: string | null;
  displayName: string | null;
  orgType: string | null;
  roles: string[];
  adminGroups: string[];
  kycStatus: string;
  kycSubmissionId: string | null;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface AdminUserLoginHistory {
  userId: string;
  email: string;
  sessions: Array<{
    id: string;
    activeRole: string;
    ip: string | null;
    userAgent: string | null;
    createdAt: string;
    lastUsedAt: string;
    expiresAt: string;
    revokedAt: string | null;
  }>;
  auditEvents: Array<{
    id: string;
    action: string;
    actorId: string | null;
    createdAt: string;
    after: unknown;
  }>;
}

export interface AdminKycQueueItem {
  id: string;
  status: string;
  duplicateFlag: boolean;
  reviewNote: string | null;
  reviewedById: string | null;
  reviewedAt: string | null;
  createdAt: string;
  user: { id: string; email: string };
  documents: Array<{
    id: string;
    type: string;
    mime: string;
    sizeBytes: number;
    uploadStatus: string;
  }>;
}

export interface AdminKycDetail extends AdminKycQueueItem {
  cccdNumber: string | null;
  reviewChecklist: Record<string, boolean> | null;
  user: {
    id: string;
    email: string;
    profile?: {
      displayName: string | null;
      orgType?: string | null;
      taxId?: string | null;
      address?: string | null;
    } | null;
    bankAccounts?: Array<{
      id: string;
      bankName: string;
      holderName: string;
      accountNoLast4: string;
      verificationStatus: string;
    }>;
  };
  events: Array<{
    id: string;
    type: string;
    actorId: string | null;
    createdAt: string;
  }>;
}

// ---------------------------------------------------------------------------
// F51 & G11 — Admin Catalog, Suppliers, Storefronts & Banners
// ---------------------------------------------------------------------------

export interface AdminCategoryItem {
  id: string;
  name: string;
  slug: string;
  sortIndex: number;
  productCount: number;
}

export interface ManagedCategory extends AdminCategoryItem {
  nameZh: string | null;
  parentId: string | null;
  cnTeamCode: string | null;
  hidden: boolean;
  updatedAt: string;
}
export type CategoryFields = Pick<
  ManagedCategory,
  'name' | 'nameZh' | 'parentId' | 'cnTeamCode' | 'slug'
>;

export interface AdminProductItem {
  id: string;
  sku: string;
  name: string;
  spec: string | null;
  moq: number;
  leadTimeDays: number | null;
  priceRef: number | string | null;
  currency: 'VND' | 'CNY';
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED' | string;
  category: { id: string; name: string; slug: string } | null;
  images: Array<{
    id: string;
    fileObjectId: string | null;
    s3Key?: string | null;
    sourceUrl?: string | null;
    licenseType?: string | null;
    licenseHolder?: string | null;
  }>;
  supplierSubmission?: {
    supplierId: string;
    supplierName: string;
    costPrice: number | string;
    currency: 'CNY' | 'VND';
    approved: boolean;
    approvedAt: string | null;
  } | null;
}

export interface AdminSupplierRow {
  id: string;
  name: string;
  province: string | null;
  country: string;
  contactName: string | null;
  contactPhone: string | null;
  status: string;
  bankName: string | null;
  bankHolderName: string | null;
  bankAccountNoMasked: string | null;
  bankCurrency: 'CNY' | 'VND';
  bankVerificationStatus: string;
  productCount: number;
  accounts: Array<{
    id: string;
    userId: string;
    email: string;
    status: 'ACTIVE' | 'SUSPENDED' | string;
  }>;
}

export interface AdminStoreQueueItem {
  id: string;
  supplierId: string;
  supplierName: string;
  slug: string;
  name: string;
  tagline: string | null;
  province: string | null;
  country: string;
  status: 'DRAFT' | 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED' | 'SUSPENDED' | string;
  draftStatus?: string;
  hasPendingDraft?: boolean;
  publishedAt?: string | null;
  verifiedBadge: boolean;
  isSponsored?: boolean;
  sponsoredLabel?: string | null;
  sponsoredOrder?: number;
  openReportCount?: number;
  submittedAt: string | null;
  rejectionReason: string | null;
  reviewSla: { slaHours: number; slaDueAt: string; isOverdue: boolean };
}

export interface AdminStoreDetail extends Omit<AdminStoreQueueItem, 'supplierName' | 'reviewSla'> {
  logoFileId?: string | null;
  bannerFileId?: string | null;
  description: string | null;
  establishedYear: number | null;
  factoryScale: string | null;
  moqSummary: string | null;
  leadTimeSummary: string | null;
  industrySummary?: string | null;
  certificatesSummary?: string | null;
  draftData: Record<string, unknown> | null;
  diff?: Array<{ field: string; liveValue: unknown; draftValue: unknown }>;
  // H2 — dynamic company profile (live values).
  capabilities?: string[];
  profileGroups?: CompanyProfileGroup[];
  videoUrl?: string | null;
  tour360Url?: string | null;
  profileAttachments?: Record<string, { s3Key: string; mime: string }>;
  media: Array<{
    id: string;
    type: string;
    s3Key: string | null;
    videoUrl: string | null;
    caption: string | null;
    fileObjectId?: string | null;
    approvalStatus?: string;
  }>;
}

export interface AdminStoreReportItem {
  id: string;
  storeId: string;
  reason: string;
  details: string | null;
  status: 'OPEN' | 'RESOLVED' | 'DISMISSED' | string;
  resolutionNote: string | null;
  createdAt: string;
  store?: {
    id: string;
    slug: string;
    name: string;
    status: string;
    verifiedBadge: boolean;
  };
}

export interface AdminBannerItem {
  id: string;
  partnerType: 'SUPPLIER' | 'SHIPPING' | string;
  name: string;
  position: string;
  linkUrl: string | null;
  sortIndex: number;
  isActive: boolean;
  startsAt: string | null;
  endsAt: string | null;
  consentReference?: string | null;
  consentConfirmedAt?: string | null;
}

export type AdminImportEntity = 'products' | 'suppliers' | 'stores';

export interface AdminImportTemplateResponse {
  entity: AdminImportEntity;
  fileName: string;
  csvText: string;
  columns: Array<{
    name: string;
    required: boolean;
    example: string;
    description: string;
  }>;
}

export interface AdminImportErrorItem {
  rowNo: number;
  field: string;
  message: string;
}

export interface AdminImportDryRunResponse {
  dryRun: true;
  entity: AdminImportEntity;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  preview: Array<Record<string, unknown>>;
  errors: AdminImportErrorItem[];
}

export interface AdminImportCommitResponse {
  dryRun: false;
  entity: AdminImportEntity;
  totalRows: number;
  created: number;
  updated: number;
  skipped: number;
  errors: AdminImportErrorItem[];
}

// ---------------------------------------------------------------------------
// F53 — Admin Finance, Proofs, Payouts, Reconciliation & Read-Only Ledger
// ---------------------------------------------------------------------------

export interface AdminPaymentQueueItem {
  id: string;
  paymentNo: string;
  referenceCode: string;
  purposeType: string | null;
  purposeId: string | null;
  amount: string | number;
  requestedAmount?: string | number | null;
  approvedAmount?: string | number | null;
  currency: 'VND' | 'CNY';
  status: string;
  requiresSecondApproval?: boolean;
  approvalCount?: number;
  firstApprovedById?: string | null;
  firstApprovedAt?: string | null;
  secondApprovedById?: string | null;
  secondApprovedAt?: string | null;
  confirmedById?: string | null;
  confirmedAt?: string | null;
  reviewSla?: {
    slaHours: number;
    isOverdue: boolean;
  };
  createdAt: string;
}

export interface AdminPaymentDetail extends AdminPaymentQueueItem {
  payer?: { id: string; email: string; displayName?: string | null };
  dualApproval?: {
    threshold: number;
    required: boolean;
    approvalCount: number;
    awaitingSecondApproval: boolean;
    firstApprovedById: string | null;
    firstApprovedAt: string | null;
    secondApprovedById: string | null;
    secondApprovedAt: string | null;
    canCurrentAdminApprove: boolean;
  };
  proofs: Array<{
    id: string;
    declaredAmount: string | number;
    senderBank: string | null;
    senderName?: string | null;
    transactionRef: string | null;
    transferredAt: string | null;
    files?: Array<{
      id: string;
      zoomUrl?: string | null;
      thumbnailUrl?: string | null;
    }>;
  }>;
}

export interface AdminDisbursementItem {
  id: string;
  payoutNo?: string;
  withdrawalNo?: string;
  amount: string | number;
  currency: 'VND' | 'CNY';
  status: string;
  referenceCode?: string | null;
  transactionRef?: string | null;
  firstApprovedById?: string | null;
  firstApprovedAt?: string | null;
  secondApprovedById?: string | null;
  secondApprovedAt?: string | null;
  approvedById?: string | null;
  approvedAt?: string | null;
  paidAt?: string | null;
  sla?: { isOverdue: boolean; slaHours: number };
  createdAt: string;
}

export interface AdminReconAlertsResponse {
  statementUploadStatus?: { isStale?: boolean; hoursSinceLastUpload?: number | null };
  suspectedFakeProofs: Array<{
    paymentId: string;
    paymentNo?: string;
    referenceCode?: string;
    amount: string | number;
    alertCode?: string;
  }>;
  openDiscrepancies?: Array<{
    id: string;
    status: string;
    varianceAmount?: string | number;
    note?: string | null;
  }>;
}

export interface AdminLedgerTransactionItem {
  id: string;
  txNo?: string;
  type: string;
  currency: 'VND' | 'CNY';
  refType: string | null;
  refId: string | null;
  memo?: string | null;
  createdAt: string;
  entries?: Array<{
    id: string;
    accountCode?: string;
    account?: { code: string; name: string };
    side: 'DEBIT' | 'CREDIT';
    amount: string | number;
  }>;
}

export interface AdminConservationStatus {
  withdrawalsBlocked: boolean;
  latest: {
    id: string;
    status: 'OK' | 'MISMATCH' | string;
    ledgerBalanced: boolean;
    walletMismatches: number;
    checkedAt: string;
  } | null;
}

// ---------------------------------------------------------------------------
// F54 — Admin Operations (Claims, Inventory, Allocations, QC, Returns)
// ---------------------------------------------------------------------------

export interface AdminClaimQueueItem {
  id: string;
  claimNo: string;
  type: string;
  status: string;
  reason: string;
  amount: number | string | null;
  currency: 'VND' | 'CNY';
  order: {
    id: string;
    orderNo: string;
    status: string;
    totalAmount: number | string;
    currency: 'VND' | 'CNY';
  };
  createdAt: string;
}

export interface AdminClaimDetail extends AdminClaimQueueItem {
  canPropose?: boolean;
  canReject?: boolean;
  canResolve?: boolean;
  canExecuteRefund?: boolean;
  canAdvanceTopup?: boolean;
  canReceiveReturn?: boolean;
  topupStage?: number;
  lockedTerms: { id: string; terms: Record<string, unknown>; lockedAt: string } | null;
  contract: { id: string; status: string; fileHash: string | null } | null;
  proposals: Array<{
    id: string;
    kind: string;
    amount: number | string | null;
    note: string | null;
  }>;
}

export interface AdminStockAdjustmentItem {
  id: string;
  storeId: string | null;
  lotId: string | null;
  product?: { id: string; sku: string; name: string } | null;
  quantity: number;
  countedQuantity: number | null;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | string;
  createdAt: string;
}

export interface AdminRestockItem {
  id: string;
  store?: { id: string; name: string } | null;
  product?: { id: string; sku: string; name: string } | null;
  quantity: number;
  reason: string | null;
  status: string;
  createdAt: string;
}

export interface AdminReturnQueueItem {
  campaignName?: string;
  inspectionNote?: string;
  lines?: { name: string; productId: string; quantity: number }[];
  id: string;
  returnNo?: string;
  status: string;
  reason?: string | null;
  refundAmount?: number | string;
  currency?: 'VND' | 'CNY';
  createdAt: string;
}

// ---------------------------------------------------------------------------
// F55 — Admin Settings, Templates, Audit Log & Jobs
// ---------------------------------------------------------------------------

export interface AdminSystemSettingItem {
  key: string;
  value: unknown;
  version: number;
  description: string;
  overridden: boolean;
}

export interface AdminSettingHistoryRow {
  id: string;
  actorId: string | null;
  actorRole: string | null;
  before: unknown;
  after: unknown;
  createdAt: string;
}

export interface AdminAuditLogRow {
  id: string;
  actorId: string | null;
  actorRole: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  before: unknown;
  after: unknown;
  hash?: string | null;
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

export const adminApi = {
  // F49 Dashboard
  getDashboard: (params: { from?: string; to?: string } = {}, signal?: AbortSignal) =>
    apiRequest<AdminDashboardResponse>(`/api/v1/admin/dashboard${buildQuery(params)}`, { signal }),

  // F50 Users & KYC
  listUsers: (
    params: { role?: string; status?: string; q?: string; page?: number } = {},
    signal?: AbortSignal,
  ) =>
    apiRequest<{ items: AdminUserItem[]; total: number; page: number; limit: number }>(
      `/api/v1/admin/users${buildQuery({ ...params, limit: 40 })}`,
      { signal },
    ),

  updateUserStatus: (id: string, body: { status: 'ACTIVE' | 'DISABLED'; reason: string }) =>
    apiRequest(`/api/v1/admin/users/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body,
    }),

  updateUserRoles: (
    id: string,
    body: { roles: Role[]; adminGroups?: AdminGroup[]; reason?: string },
  ) =>
    apiRequest(`/api/v1/admin/users/${encodeURIComponent(id)}/roles`, {
      method: 'PUT',
      body,
    }),

  getUserLoginHistory: (id: string, signal?: AbortSignal) =>
    apiRequest<AdminUserLoginHistory>(
      `/api/v1/admin/users/${encodeURIComponent(id)}/login-history`,
      { signal },
    ),

  listKycQueue: (status = 'PENDING', signal?: AbortSignal) =>
    apiRequest<AdminKycQueueItem[]>(`/api/v1/admin/kyc${buildQuery({ status })}`, { signal }),

  getKycDetail: (id: string, signal?: AbortSignal) =>
    apiRequest<AdminKycDetail>(`/api/v1/admin/kyc/${encodeURIComponent(id)}`, { signal }),

  getKycDocumentZoomUrl: (docId: string) =>
    apiRequest<{ url: string; expiresIn: number }>(
      `/api/v1/admin/kyc/documents/${encodeURIComponent(docId)}/download`,
    ),

  approveKyc: (
    id: string,
    checklist: {
      imageClear: boolean;
      infoMatch: boolean;
      faceMatch: boolean;
      docValid: boolean;
      bankNameMatch: boolean;
    },
  ) =>
    apiRequest(`/api/v1/admin/kyc/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      body: { checklist },
    }),

  rejectKyc: (id: string, reason: string) =>
    apiRequest(`/api/v1/admin/kyc/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      body: { reason },
    }),

  requestMoreKyc: (id: string, reason: string) =>
    apiRequest(`/api/v1/admin/kyc/${encodeURIComponent(id)}/request-more`, {
      method: 'POST',
      body: { reason },
    }),

  // F51 & G11 Catalog, Suppliers, Storefronts & Banners
  listProducts: (
    params: { status?: string; supplierPending?: boolean; q?: string } = {},
    signal?: AbortSignal,
  ) =>
    apiRequest<{ items: AdminProductItem[]; total: number }>(
      `/api/v1/admin/products${buildQuery({
        status: params.status,
        supplierPending: params.supplierPending ? 'true' : undefined,
        q: params.q,
        limit: 50,
      })}`,
      { signal },
    ),

  createProduct: (body: {
    sku: string;
    name: string;
    categoryId: string;
    moq: number;
    leadTimeDays?: number;
    spec?: string;
    // H1.4 — product detail page content.
    description?: string;
    options?: Array<{ label: string; values: string[] }>;
    packagingInfo?: string;
    deliveryInfo?: string;
    certificationInfo?: string;
    videoUrl?: string;
  }) =>
    apiRequest<AdminProductItem>('/api/v1/admin/products', {
      method: 'POST',
      body,
    }),

  setProductVisibility: (id: string, visible: boolean) =>
    apiRequest(`/api/v1/admin/products/${encodeURIComponent(id)}/visibility`, {
      method: 'PATCH',
      body: { visible },
    }),

  addProductImages: (
    productId: string,
    body: {
      fileObjectIds: string[];
      sourceUrl?: string;
      licenseType?: string;
      licenseHolder?: string;
    },
  ) =>
    apiRequest<{ added: number }>(
      `/api/v1/admin/products/${encodeURIComponent(productId)}/images`,
      {
        method: 'POST',
        body,
      },
    ),

  getImportTemplate: (entity: AdminImportEntity, signal?: AbortSignal) =>
    apiRequest<AdminImportTemplateResponse>(
      `/api/v1/admin/imports/${encodeURIComponent(entity)}/template`,
      { signal },
    ),

  bulkImport: (
    entity: AdminImportEntity,
    body: {
      fileName: string;
      contentBase64?: string;
      csvText?: string;
      dryRun?: boolean;
      onError?: 'abort' | 'skip';
    },
  ) =>
    apiRequest<AdminImportDryRunResponse | AdminImportCommitResponse>(
      `/api/v1/admin/imports/${encodeURIComponent(entity)}`,
      {
        method: 'POST',
        body,
      },
    ),

  listCategories: (signal?: AbortSignal) =>
    apiRequest<{ items: AdminCategoryItem[] }>('/api/v1/admin/categories', { signal }),

  manageCategories: (signal?: AbortSignal) =>
    apiRequest<{
      items: ManagedCategory[];
      teams: { code: string; nameVi: string; nameZh: string; nameEn: string; isActive: boolean }[];
    }>('/api/v1/admin/categories/manage', { signal }),
  updateCategory: (
    id: string,
    body: Partial<CategoryFields> & { hidden?: boolean; updatedAt: string },
  ) => apiRequest('/api/v1/admin/categories/' + encodeURIComponent(id), { method: 'PUT', body }),
  createCategory: (body: CategoryFields) =>
    apiRequest('/api/v1/admin/categories', { method: 'POST', body }),

  deleteCategory: (id: string) =>
    apiRequest(`/api/v1/admin/categories/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listSuppliers: (signal?: AbortSignal) =>
    apiRequest<{ items: AdminSupplierRow[]; total: number }>('/api/v1/admin/suppliers?limit=50', {
      signal,
    }),

  createSupplier: (body: {
    name: string;
    province?: string;
    country?: string;
    businessRegNo?: string;
  }) => apiRequest('/api/v1/admin/suppliers', { method: 'POST', body }),

  createSupplierAccount: (body: { supplierId: string; email: string; isPrimary?: boolean }) =>
    apiRequest('/api/v1/admin/supplier-accounts', { method: 'POST', body }),

  toggleSupplierAccount: (accountId: string, status: 'ACTIVE' | 'SUSPENDED') =>
    apiRequest(`/api/v1/admin/supplier-accounts/${encodeURIComponent(accountId)}/status`, {
      method: 'PATCH',
      body: { status },
    }),

  verifySupplierBank: (
    supplierId: string,
    body: { decision: 'VERIFIED' | 'REJECTED'; note?: string },
  ) =>
    apiRequest(`/api/v1/admin/suppliers/${encodeURIComponent(supplierId)}/verify-bank`, {
      method: 'POST',
      body,
    }),

  listSupplierStores: (status?: string, signal?: AbortSignal) =>
    apiRequest<{ items: AdminStoreQueueItem[]; total: number }>(
      `/api/v1/admin/supplier-stores${buildQuery({ status, limit: 50 })}`,
      { signal },
    ),

  getSupplierStoreDetail: (id: string, signal?: AbortSignal) =>
    apiRequest<AdminStoreDetail>(`/api/v1/admin/supplier-stores/${encodeURIComponent(id)}`, {
      signal,
    }),

  reviewSupplierStore: (
    id: string,
    body: {
      decision: 'APPROVE' | 'REJECT' | 'REQUEST_CHANGES' | 'SUSPEND' | 'RESTORE';
      reason?: string;
      verifiedBadge?: boolean;
      checklist?: {
        noDirectContact: boolean;
        noWatermarkOrCopy: boolean;
        authenticInfo: boolean;
        validCertificates: boolean;
      };
    },
  ) =>
    apiRequest(`/api/v1/admin/supplier-stores/${encodeURIComponent(id)}/review`, {
      method: 'POST',
      body,
    }),

  updateStoreSponsor: (
    id: string,
    body: {
      isSponsored: boolean;
      sponsoredLabel?: string | null;
      sponsoredOrder?: number;
      sponsoredStartsAt?: string | null;
      sponsoredEndsAt?: string | null;
    },
  ) =>
    apiRequest(`/api/v1/admin/stores/${encodeURIComponent(id)}/sponsor`, {
      method: 'PATCH',
      body,
    }),

  listStoreReports: (status?: string, signal?: AbortSignal) =>
    apiRequest<{ items: AdminStoreReportItem[]; total: number }>(
      `/api/v1/admin/store-reports${buildQuery({ status })}`,
      { signal },
    ),

  resolveStoreReport: (
    id: string,
    body: {
      decision: 'RESOLVED' | 'DISMISSED';
      resolutionNote?: string;
      suspendStore?: boolean;
    },
  ) =>
    apiRequest(`/api/v1/admin/store-reports/${encodeURIComponent(id)}/resolve`, {
      method: 'POST',
      body,
    }),

  listBanners: (signal?: AbortSignal) =>
    apiRequest<{ items: AdminBannerItem[] } | AdminBannerItem[]>('/api/v1/admin/partner-banners', {
      signal,
    }),

  createBanner: (body: {
    partnerType: 'SUPPLIER' | 'SHIPPING';
    name: string;
    position: 'HOME_TOP' | 'HOME_MID' | 'CATEGORY_SIDEBAR' | 'SEARCH_SIDEBAR';
    linkUrl?: string;
    sortIndex?: number;
    startsAt?: string;
    endsAt?: string;
    consentReference?: string;
  }) => apiRequest('/api/v1/admin/partner-banners', { method: 'POST', body }),

  deleteBanner: (id: string) =>
    apiRequest(`/api/v1/admin/partner-banners/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // F52 Campaigns
  listCampaigns: (params: { status?: string } = {}, signal?: AbortSignal) =>
    apiRequest<{ items: AdminCampaignItem[]; total: number }>(
      `/api/v1/admin/campaigns${buildQuery({ ...params, limit: 50 })}`,
      { signal },
    ),

  closeCampaign: (id: string, body: { decision: 'AUTO' | 'PRODUCE' | 'CANCEL'; note?: string }) =>
    apiRequest(`/api/v1/admin/campaigns/${encodeURIComponent(id)}/close`, {
      method: 'POST',
      idempotent: true,
      body,
    }),

  advanceCampaignStage: (
    id: string,
    body: { to: string; note?: string; reportFileIds?: string[] },
  ) =>
    apiRequest(`/api/v1/admin/campaigns/${encodeURIComponent(id)}/advance`, {
      method: 'POST',
      body,
    }),

  cancelCampaign: (id: string, body: { reason: string; note?: string }) =>
    apiRequest(`/api/v1/admin/campaigns/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      idempotent: true,
      body,
    }),

  // F53 Finance & Read-Only Ledger
  listPayments: (params: { status?: string; overdueOnly?: boolean } = {}, signal?: AbortSignal) =>
    apiRequest<{
      items: AdminPaymentQueueItem[];
      summary?: { overdueCount: number; awaitingSecondApprovalCount: number };
      total: number;
    }>(
      `/api/v1/admin/payments${buildQuery({
        status: params.status,
        overdueOnly: params.overdueOnly ? 'true' : undefined,
        limit: 40,
      })}`,
      { signal },
    ),

  getPaymentDetail: (id: string, signal?: AbortSignal) =>
    apiRequest<AdminPaymentDetail>(`/api/v1/admin/payments/${encodeURIComponent(id)}`, { signal }),

  approvePayment: (
    id: string,
    body: {
      receivedAmount: number;
      checklist: {
        correctReceivingAccount: boolean;
        correctAmount: boolean;
        correctReference: boolean;
        validTransferTime: boolean;
        uniqueProofImage: boolean;
        settledInBankStatement: boolean;
      };
      note?: string;
    },
  ) =>
    apiRequest(`/api/v1/admin/payments/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      idempotent: true,
      body,
    }),

  rejectPayment: (id: string, reason: string) =>
    apiRequest(`/api/v1/admin/payments/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      idempotent: true,
      body: { reason },
    }),

  requestMorePayment: (id: string, reason: string) =>
    apiRequest(`/api/v1/admin/payments/${encodeURIComponent(id)}/request-more`, {
      method: 'POST',
      idempotent: true,
      body: { reason },
    }),

  reversePayment: (id: string, reason: string) =>
    apiRequest(`/api/v1/admin/payments/${encodeURIComponent(id)}/reverse`, {
      method: 'POST',
      idempotent: true,
      body: { reason },
    }),

  listPayouts: (signal?: AbortSignal) =>
    apiRequest<{ items: AdminDisbursementItem[]; total: number }>(
      '/api/v1/admin/payouts?limit=40',
      {
        signal,
      },
    ),

  approvePayout: (id: string, note?: string) =>
    apiRequest(`/api/v1/admin/payouts/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      idempotent: true,
      body: { note },
    }),

  markPayoutPaid: (
    id: string,
    body: { fileObjectId: string; transactionRef: string; note?: string },
  ) =>
    apiRequest(`/api/v1/admin/payouts/${encodeURIComponent(id)}/mark-paid`, {
      method: 'POST',
      idempotent: true,
      body,
    }),

  listWithdrawals: (signal?: AbortSignal) =>
    apiRequest<{ items: AdminDisbursementItem[]; total: number }>(
      '/api/v1/admin/withdrawals?limit=40',
      { signal },
    ),

  approveWithdrawal: (id: string, note?: string) =>
    apiRequest(`/api/v1/admin/withdrawals/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      idempotent: true,
      body: { note },
    }),

  markWithdrawalPaid: (
    id: string,
    body: { fileObjectId: string; transactionRef: string; note?: string },
  ) =>
    apiRequest(`/api/v1/admin/withdrawals/${encodeURIComponent(id)}/mark-paid`, {
      method: 'POST',
      idempotent: true,
      body,
    }),

  getReconciliationAlerts: (signal?: AbortSignal) =>
    apiRequest<AdminReconAlertsResponse>('/api/v1/admin/reconciliation/alerts', { signal }),

  uploadBankStatement: (body: { fileName: string; content: string; encoding: 'utf8' }) =>
    apiRequest<{ id: string }>('/api/v1/admin/bank-statements', {
      method: 'POST',
      body,
    }),

  runReconciliation: (importId: string) =>
    apiRequest('/api/v1/admin/reconciliation/runs', {
      method: 'POST',
      idempotent: true,
      body: { importId },
    }),

  listFxRates: (signal?: AbortSignal) =>
    apiRequest<{
      items: Array<{
        id: string;
        baseCurrency: string;
        quoteCurrency: string;
        rate: string | number;
        status: string;
        createdById: string | null;
        approvedById: string | null;
        createdAt: string;
      }>;
    }>('/api/v1/admin/fx-rates', { signal }),

  createFxRate: (body: {
    baseCurrency: 'CNY';
    quoteCurrency: 'VND';
    rate: number;
    note?: string;
  }) =>
    apiRequest('/api/v1/admin/fx-rates', {
      method: 'POST',
      idempotent: true,
      body,
    }),

  approveFxRate: (id: string) =>
    apiRequest(`/api/v1/admin/fx-rates/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      idempotent: true,
      body: {},
    }),

  listUnbilledInvoices: (signal?: AbortSignal) =>
    apiRequest<{
      items: Array<{
        paymentId: string;
        referenceCode: string;
        amount: string | number;
        currency: string;
      }>;
    }>('/api/v1/admin/invoices/unbilled', { signal }),

  // Read-Only Ledger & Conservation (ZERO edit/delete methods exist by design!)
  listLedgerTransactions: (params: { currency?: string } = {}, signal?: AbortSignal) =>
    apiRequest<{ items: AdminLedgerTransactionItem[]; total: number }>(
      `/api/v1/admin/ledger/transactions${buildQuery({ ...params, limit: 60 })}`,
      { signal },
    ),

  getConservationStatus: (signal?: AbortSignal) =>
    apiRequest<AdminConservationStatus>('/api/v1/admin/ledger/conservation', { signal }),

  runConservationCheck: () =>
    apiRequest<AdminConservationStatus>('/api/v1/admin/ledger/conservation/check', {
      method: 'POST',
      body: {},
    }),

  // F54 Operations
  listClaims: (signal?: AbortSignal) =>
    apiRequest<{ items: AdminClaimQueueItem[]; total: number }>('/api/v1/admin/claims?limit=40', {
      signal,
    }),

  getClaimDetail: (id: string, signal?: AbortSignal) =>
    apiRequest<AdminClaimDetail>(`/api/v1/claims/${encodeURIComponent(id)}`, { signal }),

  proposeClaimResolution: (
    id: string,
    body: {
      kind: 'REFUND' | 'PARTIAL_REFUND' | 'RETURN' | 'REPLACE' | 'COMPENSATE';
      amount?: number;
      note?: string;
    },
  ) =>
    apiRequest(`/api/v1/claims/${encodeURIComponent(id)}/proposals`, {
      method: 'POST',
      body,
    }),

  resolveClaim: (id: string, body: { decision: 'ACCEPT' | 'REJECT'; note?: string }) =>
    apiRequest(`/api/v1/admin/claims/${encodeURIComponent(id)}/resolve`, {
      method: 'POST',
      body,
    }),

  listStockAdjustments: (signal?: AbortSignal) =>
    apiRequest<{ items: AdminStockAdjustmentItem[]; total: number }>(
      '/api/v1/admin/inventory/adjustments?limit=40',
      { signal },
    ),

  approveStockAdjustment: (id: string, note?: string) =>
    apiRequest(`/api/v1/admin/inventory/adjustments/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      idempotent: true,
      body: { note },
    }),

  rejectStockAdjustment: (id: string, reason: string) =>
    apiRequest(`/api/v1/admin/inventory/adjustments/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      idempotent: true,
      body: { reason },
    }),

  listRestockRequests: (signal?: AbortSignal) =>
    apiRequest<{ items: AdminRestockItem[]; total: number }>(
      '/api/v1/admin/inventory/restock-requests?limit=40',
      { signal },
    ),

  approveRestockRequest: (id: string) =>
    apiRequest(`/api/v1/admin/inventory/restock-requests/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      idempotent: true,
      body: {},
    }),

  listDiscrepancyTransfers: (signal?: AbortSignal) =>
    apiRequest<{
      items: Array<{
        id: string;
        fromStore: { name: string };
        toStore: { name: string };
        product: { sku: string; name: string } | null;
        quantity: number;
        receivedQuantity: number | null;
        discrepancyQuantity: number | null;
        discrepancyReason: string | null;
        status: string;
        sentAt: string;
      }>;
    }>('/api/v1/transfers?status=DISCREPANCY&limit=40', { signal }),

  listAdminQcReports: (signal?: AbortSignal) =>
    apiRequest<{ items: QcReportItem[]; total: number }>('/api/v1/admin/qc-reports?limit=40', {
      signal,
    }),

  decideFailedQc: (
    id: string,
    body: {
      decision: 'REMEDY' | 'DISCOUNT' | 'REJECT_LOT' | 'COMPENSATION';
      note: string;
      remedyDueAt?: string;
    },
  ) =>
    apiRequest(`/api/v1/admin/qc-reports/${encodeURIComponent(id)}/decision`, {
      method: 'POST',
      body,
    }),

  listAdminInspections: (signal?: AbortSignal) =>
    apiRequest<{ items: InspectionVisitView[]; total: number }>(
      '/api/v1/admin/inspection-reports?limit=40',
      { signal },
    ),

  listRetailReturns: (signal?: AbortSignal) =>
    apiRequest<{ items: AdminReturnQueueItem[]; total: number }>(
      '/api/v1/admin/retail-returns?limit=40',
      { signal },
    ),

  approveRetailReturn: (id: string, resolution: 'RESTOCK' | 'SCRAP' | 'EXCHANGE') =>
    apiRequest(`/api/v1/admin/retail-returns/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      idempotent: true,
      body: { resolution },
    }),

  listCampaignReturns: (signal?: AbortSignal) =>
    apiRequest<{ items: AdminReturnQueueItem[] }>('/api/v1/admin/returns?limit=40', { signal }),

  approveCampaignReturn: (id: string, note: string) =>
    apiRequest(`/api/v1/admin/returns/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      idempotent: true,
      body: { note },
    }),

  // F55 Settings, Templates, Audit & Jobs
  listSystemSettings: (signal?: AbortSignal) =>
    apiRequest<AdminSystemSettingItem[]>('/api/v1/admin/system-settings', { signal }),

  updateSystemSetting: (key: string, value: unknown) =>
    apiRequest(`/api/v1/admin/system-settings/${encodeURIComponent(key)}`, {
      method: 'PUT',
      body: { value },
    }),

  getSettingHistory: (key: string, signal?: AbortSignal) =>
    apiRequest<AdminSettingHistoryRow[]>(
      `/api/v1/admin/system-settings/${encodeURIComponent(key)}/history`,
      { signal },
    ),

  listNotificationTemplates: (signal?: AbortSignal) =>
    apiRequest<{
      items: Array<{
        eventKey: string;
        channels: string[];
        mandatory: boolean;
        sampleTitle: string;
        sampleBody: string;
      }>;
    }>('/api/v1/admin/notification-templates', { signal }),

  listContractTemplates: (signal?: AbortSignal) =>
    apiRequest<
      | {
          items?: Array<{
            id: string;
            type: string;
            version: number;
            title: string;
            isActive: boolean;
          }>;
        }
      | Array<{ id: string; type: string; version: number; title: string; isActive: boolean }>
    >('/api/v1/admin/contracts/templates', { signal }),

  listAuditLogs: (
    params: {
      actorId?: string;
      action?: string;
      entityType?: string;
      from?: string;
      to?: string;
    } = {},
    signal?: AbortSignal,
  ) =>
    apiRequest<{ items: AdminAuditLogRow[]; total: number }>(
      `/api/v1/admin/audit-logs${buildQuery({ ...params, limit: 100 })}`,
      { signal },
    ),

  verifyAuditHashChain: () =>
    apiRequest<{ valid: boolean; checkedCount?: number }>('/api/v1/admin/audit-logs/verify'),

  getBackgroundJobsSummary: (signal?: AbortSignal) =>
    apiRequest<{
      items: Array<{ queue: string; counts: Record<string, number> }>;
      deadLetter: { queue: string; counts: Record<string, number> };
    }>('/api/v1/admin/jobs', { signal }),

  listDeadLetterJobs: (signal?: AbortSignal) =>
    apiRequest<{
      items: Array<{
        id: string;
        name: string;
        queue: string;
        originalJobId: string;
        error: string;
        failedAt: string;
      }>;
    }>('/api/v1/admin/jobs/dead-letter', { signal }),

  retryFailedJob: (queue: string, jobId: string) =>
    apiRequest(
      `/api/v1/admin/jobs/${encodeURIComponent(queue)}/${encodeURIComponent(jobId)}/retry`,
      { method: 'POST', body: {} },
    ),

  listFailedEmails: (signal?: AbortSignal) =>
    apiRequest<{
      items: Array<{
        id: string;
        to: string;
        subject: string;
        category: string;
        lastError: string | null;
        createdAt: string;
      }>;
    }>('/api/v1/admin/emails/failed', { signal }),

  retryFailedEmail: (id: string) =>
    apiRequest(`/api/v1/admin/emails/${encodeURIComponent(id)}/retry`, {
      method: 'POST',
      body: {},
    }),

  // F56 Admin Reports
  getAdminReport: (
    type: 'admin-overview' | 'admin-finance' | 'admin-operations' | 'admin-sales',
    params: { from?: string; to?: string } = {},
    signal?: AbortSignal,
  ) => apiRequest<HubReportPayload>(`/api/v1/reports/${type}${buildQuery(params)}`, { signal }),

  exportAdminReport: (
    type: 'admin-overview' | 'admin-finance' | 'admin-operations' | 'admin-sales',
    body: { format: 'xlsx' | 'pdf'; from?: string; to?: string },
  ) =>
    apiRequest<ReportExportItem>(`/api/v1/reports/${type}/export`, {
      method: 'POST',
      body,
    }),
};
