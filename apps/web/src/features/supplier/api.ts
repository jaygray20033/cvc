import type { CompanyProfileGroup } from '@cvc/shared';

import type {
  OrderDetailRecord,
  OrderSummaryItem,
  SampleRecord,
  ShipmentRecord,
} from '@/features/buyer/api';
import type { PreparedContractDetail } from '@/features/participant/api';
import type { SignUrlResponse } from '@/features/retailer/api';
import { apiRequest } from '@/lib/api-client';

// ---------------------------------------------------------------------------
// F43 — Supplier Own Products
// ---------------------------------------------------------------------------

export interface SupplierProductImage {
  id: string;
  fileObjectId: string | null;
  s3Key: string | null;
  alt: string | null;
  sortIndex: number;
}

export interface SupplierProductSpec {
  key: string;
  value: string;
  sortIndex: number;
}

export interface SupplierOwnProduct {
  id: string;
  sku: string;
  name: string;
  spec: string | null;
  moq: number;
  leadTimeDays: number | null;
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED' | string;
  visible: boolean;
  storeVisible: boolean;
  approved: boolean;
  approvedAt: string | null;
  publishedAt: string | null;
  category: { id: string; name: string; slug: string } | null;
  specs: SupplierProductSpec[];
  images: SupplierProductImage[];
  supplierSku: string | null;
  costPrice: number | string;
  currency: 'CNY' | 'VND';
}

// ---------------------------------------------------------------------------
// G10 — Supplier Storefront ("Gian hàng của tôi")
// ---------------------------------------------------------------------------

export interface SupplierStoreMediaItem {
  id: string;
  type: 'GALLERY' | 'CERTIFICATE' | 'VIDEO';
  fileObjectId: string | null;
  s3Key: string | null;
  videoUrl: string | null;
  caption: string | null;
  sortOrder: number;
}

export interface SupplierStorefrontView {
  id: string;
  supplierId: string;
  slug: string;
  name: string;
  tagline: string | null;
  description: string | null;
  logoFileId: string | null;
  logoS3Key: string | null;
  bannerFileId: string | null;
  bannerS3Key: string | null;
  province: string | null;
  country: string;
  establishedYear: number | null;
  factoryScale: string | null;
  moqSummary: string | null;
  leadTimeSummary: string | null;
  industrySummary?: string | null;
  certificatesSummary?: string | null;
  status: 'DRAFT' | 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
  draftStatus?: string;
  hasPendingDraft?: boolean;
  publishedAt?: string | null;
  submittedAt: string | null;
  approvedAt: string | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  verifiedBadge: boolean;
  termsVersion?: string | null;
  termsAcceptedAt?: string | null;
  currentTermsVersion?: string;
  isSponsored?: boolean;
  sponsoredLabel?: string | null;
  viewCount: number;
  rfqCount: number;
  updatedAt: string;
  media: SupplierStoreMediaItem[];
  products: SupplierOwnProduct[];
  // H2 — dynamic company profile.
  capabilities?: string[];
  profileGroups?: CompanyProfileGroup[];
  videoUrl?: string | null;
  tour360Url?: string | null;
  profileAttachments?: Record<string, { s3Key: string; mime: string }>;
}

// ---------------------------------------------------------------------------
// F44 — Supplier RFQs & Quotes
// ---------------------------------------------------------------------------

export interface SupplierQuoteRecord {
  id: string;
  requestId: string;
  unitPrice: number | string;
  currency: 'CNY' | 'VND';
  moq: number;
  leadTimeDays: number;
  validUntil: string | null;
  deliveryTerms: string | null;
  note: string | null;
  status: 'SUBMITTED' | 'SELECTED' | 'REJECTED' | 'EXPIRED' | 'WITHDRAWN' | string;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierRfqItem {
  id: string;
  requestNo: string;
  title: string;
  content: string | null;
  quantity: number | null;
  market: string | null;
  category: { id: string; name: string } | null;
  targetPrice: number | string | null;
  currency: 'CNY' | 'VND';
  expiresAt: string | null;
  status: 'OPEN' | 'QUOTED' | 'SELECTED' | 'CONVERTED' | 'EXPIRED' | 'CLOSED' | string;
  invited: boolean;
  myQuote: SupplierQuoteRecord | null;
  attachments: Array<{
    id: string;
    fileObjectId: string | null;
    s3Key: string | null;
    sortIndex: number;
  }>;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// F45 — Supplier Production Reports & Shipping Presets
// ---------------------------------------------------------------------------

export interface ProductionReportRecord {
  id: string;
  orderId: string;
  orderNo: string;
  ready: boolean;
  note: string | null;
  reportedById: string | null;
  viewerRole: string;
  media: Array<{
    id: string;
    fileObjectId: string | null;
    kind: 'PHOTO' | 'VIDEO' | string;
  }>;
  createdAt: string;
}

export interface ShippingPresetsResponse {
  carriers: Array<{ code: string; name: string; trackingUrlTemplate?: string | null }>;
  shippingStops: Array<{ code: string; label: string }>;
  sampleStops?: Array<{ code: string; label: string }>;
}

// ---------------------------------------------------------------------------
// F46 — Supplier Legal Profile, Receiving Bank Account & Payouts
// ---------------------------------------------------------------------------

export interface SupplierBankAccountView {
  id: string | null;
  bankName: string;
  holderName: string;
  accountNoLast4: string;
  accountNoMasked: string;
  currency: 'CNY' | 'VND';
  verificationStatus: 'NONE' | 'PENDING' | 'VERIFIED' | 'REJECTED' | string;
  verifiedAt: string | null;
}

export interface SupplierProfileView {
  id: string;
  name: string;
  province: string | null;
  country: string;
  address: string | null;
  contactName: string | null;
  contactPhone: string | null;
  taxId: string | null;
  businessRegNo: string | null;
  representativeName: string | null;
  status: string;
  bankAccount: SupplierBankAccountView | null;
}

export interface SupplierPayoutItem {
  id: string;
  payoutNo: string;
  status: string;
  amount: string | number;
  currency: 'CNY' | 'VND';
  referenceCode: string | null;
  transactionRef: string | null;
  paidAt: string | null;
  confirmedAt: string | null;
  order?: { id: string; orderNo: string; status?: string } | null;
  bankAccount?: {
    id: string;
    bankName: string;
    holderName: string;
    accountNoMasked: string;
  } | null;
  createdAt: string;
}

function buildQuery(params: Record<string, string | number | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') {
      sp.set(k, String(v));
    }
  }
  const str = sp.toString();
  return str ? `?${str}` : '';
}

export const supplierApi = {
  // F43 — Own Products
  listProducts: (params: { page?: number; limit?: number } = {}, signal?: AbortSignal) =>
    apiRequest<{ items: SupplierOwnProduct[]; total: number; page: number; limit: number }>(
      `/api/v1/supplier/products${buildQuery(params)}`,
      { signal },
    ),

  createProduct: (body: {
    name: string;
    categoryId: string;
    spec?: string;
    moq: number;
    leadTimeDays?: number;
    costPrice: number;
    currency?: 'CNY' | 'VND';
    supplierSku?: string;
    sku?: string;
  }) =>
    apiRequest<SupplierOwnProduct>('/api/v1/supplier/products', {
      method: 'POST',
      body,
    }),

  updateProduct: (
    id: string,
    body: Partial<{
      name: string;
      categoryId: string;
      spec: string;
      moq: number;
      leadTimeDays: number;
      costPrice: number;
      currency: 'CNY' | 'VND';
      supplierSku: string;
    }>,
  ) =>
    apiRequest<SupplierOwnProduct>(`/api/v1/supplier/products/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body,
    }),

  setProductVisibility: (id: string, body: { visible?: boolean; storeVisible?: boolean }) =>
    apiRequest<{ id: string; visible: boolean; storeVisible: boolean }>(
      `/api/v1/supplier/products/${encodeURIComponent(id)}/visibility`,
      {
        method: 'PATCH',
        body,
      },
    ),

  addProductImages: (id: string, fileObjectIds: string[]) =>
    apiRequest<SupplierOwnProduct>(`/api/v1/supplier/products/${encodeURIComponent(id)}/images`, {
      method: 'POST',
      body: { fileObjectIds },
    }),

  removeProductImage: (productId: string, imageId: string) =>
    apiRequest<SupplierOwnProduct>(
      `/api/v1/supplier/products/${encodeURIComponent(productId)}/images/${encodeURIComponent(imageId)}`,
      {
        method: 'DELETE',
      },
    ),

  replaceProductSpecs: (id: string, specs: Array<{ key: string; value: string }>) =>
    apiRequest<SupplierOwnProduct>(`/api/v1/supplier/products/${encodeURIComponent(id)}/specs`, {
      method: 'PUT',
      body: { specs },
    }),

  // G10 — Storefront ("Gian hàng của tôi")
  getStorefront: (signal?: AbortSignal) =>
    apiRequest<SupplierStorefrontView>('/api/v1/supplier/store', { signal }),

  updateStorefront: (body: {
    name?: string;
    tagline?: string | null;
    description?: string | null;
    logoFileId?: string | null;
    bannerFileId?: string | null;
    province?: string | null;
    country?: string;
    establishedYear?: number | null;
    factoryScale?: string | null;
    moqSummary?: string | null;
    leadTimeSummary?: string | null;
    industrySummary?: string | null;
    certificatesSummary?: string | null;
    capabilities?: string[];
    profileGroups?: CompanyProfileGroup[];
    videoUrl?: string | null;
    tour360Url?: string | null;
    displayedProductIds?: string[];
    acceptTerms?: boolean;
  }) =>
    apiRequest<SupplierStorefrontView>('/api/v1/supplier/store', {
      method: 'PUT',
      body,
    }),

  acceptStoreTerms: () =>
    apiRequest<{ termsVersion: string; termsAcceptedAt: string }>(
      '/api/v1/supplier/store/accept-terms',
      { method: 'POST', body: {} },
    ),

  addStoreMedia: (body: {
    type: 'GALLERY' | 'CERTIFICATE' | 'VIDEO';
    fileObjectId?: string;
    videoUrl?: string;
    caption?: string;
  }) =>
    apiRequest<SupplierStorefrontView>('/api/v1/supplier/store/media', {
      method: 'POST',
      body,
    }),

  reorderStoreMedia: (items: Array<{ id: string; caption?: string }>) =>
    apiRequest<SupplierStorefrontView>('/api/v1/supplier/store/media/order', {
      method: 'PUT',
      body: { items },
    }),

  removeStoreMedia: (mediaId: string) =>
    apiRequest<SupplierStorefrontView>(
      `/api/v1/supplier/store/media/${encodeURIComponent(mediaId)}`,
      { method: 'DELETE' },
    ),

  submitStorefront: (acceptTerms?: boolean) =>
    apiRequest<SupplierStorefrontView>('/api/v1/supplier/store/submit', {
      method: 'POST',
      body: acceptTerms ? { acceptTerms: true } : {},
    }),

  // F44 — RFQs & Quotes
  listRequests: (
    params: { status?: string; page?: number; limit?: number } = {},
    signal?: AbortSignal,
  ) =>
    apiRequest<{ items: SupplierRfqItem[]; total: number; page: number; limit: number }>(
      `/api/v1/supplier/requests${buildQuery(params)}`,
      { signal },
    ),

  submitQuote: (
    requestId: string,
    body: {
      unitPrice: number;
      currency?: 'CNY' | 'VND';
      moq: number;
      leadTimeDays: number;
      validUntil?: string;
      deliveryTerms?: string;
      note?: string;
    },
  ) =>
    apiRequest<SupplierQuoteRecord>(
      `/api/v1/supplier/requests/${encodeURIComponent(requestId)}/quotes`,
      {
        method: 'POST',
        body,
      },
    ),

  updateQuote: (
    quoteId: string,
    body: Partial<{
      unitPrice: number;
      currency: 'CNY' | 'VND';
      moq: number;
      leadTimeDays: number;
      validUntil: string;
      deliveryTerms: string;
      note: string;
    }>,
  ) =>
    apiRequest<SupplierQuoteRecord>(`/api/v1/supplier/quotes/${encodeURIComponent(quoteId)}`, {
      method: 'PUT',
      body,
    }),

  withdrawQuote: (quoteId: string) =>
    apiRequest<{ id: string; status: string }>(
      `/api/v1/supplier/quotes/${encodeURIComponent(quoteId)}/withdraw`,
      {
        method: 'POST',
        body: {},
      },
    ),

  // F45 — Supplier Orders, Samples, Contracts, Production & Shipments
  listOrders: (
    params: { status?: string; page?: number; limit?: number } = {},
    signal?: AbortSignal,
  ) =>
    apiRequest<{ items: OrderSummaryItem[]; total: number; page: number; limit: number }>(
      `/api/v1/orders${buildQuery(params)}`,
      { signal },
    ),

  getOrderDetail: (orderId: string, signal?: AbortSignal) =>
    apiRequest<OrderDetailRecord>(`/api/v1/orders/${encodeURIComponent(orderId)}`, { signal }),

  uploadSampleMedia: (sampleId: string, body: { fileObjectId?: string; note?: string }) =>
    apiRequest<SampleRecord>(`/api/v1/samples/${encodeURIComponent(sampleId)}/upload`, {
      method: 'POST',
      body,
    }),

  shipSample: (
    sampleId: string,
    body: { carrier: string; trackingNo: string; trackingUrl?: string; shippedAt?: string },
  ) =>
    apiRequest<SampleRecord>(`/api/v1/samples/${encodeURIComponent(sampleId)}/ship`, {
      method: 'POST',
      body,
    }),

  addSampleStop: (
    sampleId: string,
    body: {
      type: 'PICKED_UP' | 'IN_TRANSIT' | 'CUSTOMS' | 'DELIVERED' | 'OTHER';
      description: string;
      location?: string;
    },
  ) =>
    apiRequest<SampleRecord>(`/api/v1/samples/${encodeURIComponent(sampleId)}/stops`, {
      method: 'POST',
      body,
    }),

  listOrderContracts: (orderId: string, signal?: AbortSignal) =>
    apiRequest<{ items: PreparedContractDetail[]; total: number }>(
      `/api/v1/contracts${buildQuery({ ownerType: 'sourcing_order', ownerId: orderId })}`,
      { signal },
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

  listProductionReports: (orderId: string, signal?: AbortSignal) =>
    apiRequest<{ orderId: string; items: ProductionReportRecord[] }>(
      `/api/v1/orders/${encodeURIComponent(orderId)}/production-reports`,
      { signal },
    ),

  submitProductionReport: (orderId: string, body: { fileObjectIds: string[]; note?: string }) =>
    apiRequest<ProductionReportRecord>(
      `/api/v1/orders/${encodeURIComponent(orderId)}/production-reports`,
      {
        method: 'POST',
        body,
      },
    ),

  markOrderReadyToShip: (orderId: string, body: { fileObjectIds: string[]; note?: string }) =>
    apiRequest<{ report: ProductionReportRecord; orderMovedTo: string }>(
      `/api/v1/orders/${encodeURIComponent(orderId)}/ready`,
      {
        method: 'POST',
        body,
      },
    ),

  getShippingPresets: (signal?: AbortSignal) =>
    apiRequest<ShippingPresetsResponse>('/api/v1/shipments/presets', { signal }),

  createShipment: (
    orderId: string,
    body: {
      carrier: string;
      trackingNo: string;
      trackingUrl?: string;
      expectedAt?: string;
      proofFileObjectId?: string;
    },
  ) =>
    apiRequest<ShipmentRecord>(`/api/v1/orders/${encodeURIComponent(orderId)}/shipments`, {
      method: 'POST',
      body,
    }),

  updateShipment: (
    shipmentId: string,
    body: {
      carrier?: string;
      trackingNo?: string;
      trackingUrl?: string | null;
      expectedAt?: string;
      status?: 'PREPARING' | 'IN_TRANSIT' | 'DELIVERED' | 'RETURNED';
    },
  ) =>
    apiRequest<ShipmentRecord>(`/api/v1/shipments/${encodeURIComponent(shipmentId)}`, {
      method: 'PUT',
      body,
    }),

  addShipmentStop: (
    shipmentId: string,
    body: { type: string; description: string; location?: string },
  ) =>
    apiRequest<ShipmentRecord>(`/api/v1/shipments/${encodeURIComponent(shipmentId)}/stops`, {
      method: 'POST',
      body,
    }),

  // F46 — Legal Profile, Bank Account & Payouts
  getProfile: (signal?: AbortSignal) =>
    apiRequest<SupplierProfileView>('/api/v1/supplier/profile', { signal }),

  updateProfile: (body: {
    name: string;
    province?: string | null;
    country?: string;
    address?: string | null;
    contactName?: string | null;
    contactPhone?: string | null;
    taxId?: string | null;
    businessRegNo?: string | null;
    representativeName?: string | null;
  }) =>
    apiRequest<SupplierProfileView>('/api/v1/supplier/profile', {
      method: 'PUT',
      body,
    }),

  updateBankAccount: (body: {
    bankName: string;
    holderName: string;
    accountNo: string;
    currency: 'CNY' | 'VND';
  }) =>
    apiRequest<SupplierProfileView>('/api/v1/supplier/bank-account', {
      method: 'PUT',
      body,
    }),

  listPayouts: (signal?: AbortSignal) =>
    apiRequest<{ items: SupplierPayoutItem[]; total: number }>('/api/v1/me/payouts?limit=50', {
      signal,
    }),

  getPayoutProofUrl: (payoutId: string, signal?: AbortSignal) =>
    apiRequest<{ url: string; expiresIn: number }>(
      `/api/v1/me/payouts/${encodeURIComponent(payoutId)}/proof`,
      { signal },
    ),

  confirmPayoutReceived: (payoutId: string, note?: string) =>
    apiRequest<SupplierPayoutItem>(
      `/api/v1/me/payouts/${encodeURIComponent(payoutId)}/confirm-received`,
      {
        method: 'POST',
        body: note ? { note } : {},
      },
    ),
};
