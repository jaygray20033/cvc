import type { OrderDisplayStage, OrderStatusCode } from '@cvc/shared';

import { apiRequest } from '@/lib/api-client';
import { runtimeConfig } from '@/runtime-config';

// ---------------------------------------------------------------------------
// Sourcing Requests & Quotes (F20, F21)
// ---------------------------------------------------------------------------

export type SourcingRequestStatus =
  'OPEN' | 'QUOTED' | 'SELECTED' | 'CONVERTED' | 'EXPIRED' | 'CLOSED' | 'CANCELLED';

export interface StructuredSpecItem {
  key: string;
  label: string;
  value: string;
  unit?: string;
}

export type SourcingReplyChannelValue = 'PHONE' | 'ZALO' | 'EMAIL' | 'WEB_CHAT';
export type SourcingTargetCurrencyValue = 'VND' | 'CNY' | 'USD';
export type CustomerEntityTypeValue = 'INDIVIDUAL' | 'BUSINESS';

export interface SourcingRequestItem {
  id: string;
  requestNo: string;
  title: string;
  productName?: string | null;
  content: string | null;
  quantity: number | null;
  quantityUndetermined?: boolean;
  quantityUnit?: string | null;
  market: string | null;
  categoryId: string | null;
  category?: { id: string; name: string; slug?: string } | null;
  categoryUnknownByCustomer?: boolean;
  categoryBreadcrumbSnapshot?: string | null;
  structuredSpecs?: StructuredSpecItem[];
  additionalRequirements?: string | null;
  specFilesProvided?: boolean;
  mediaFileIds?: string[];
  referenceLinks?: string[];
  sourceStore?: { slug: string; name: string; verifiedBadge: boolean } | null;
  isTargeted?: boolean;
  referenceProductId?: string | null;
  targetPrice: string | number | null;
  targetUnitPrice?: string | number | null;
  currency: 'VND' | 'CNY' | string;
  targetCurrency?: SourcingTargetCurrencyValue | string;
  contactFullName?: string | null;
  customerEntityType?: CustomerEntityTypeValue | string;
  companyName?: string | null;
  preferredReplyChannels?: SourcingReplyChannelValue[] | string[];
  contactPhone?: string | null;
  contactZalo?: string | null;
  contactEmail?: string | null;
  status: SourcingRequestStatus;
  expiresAt: string | null;
  progressStep?: number;
  quoteCount?: number;
  attachments?: Array<{
    id: string;
    fileObjectId: string | null;
    kind?: string;
    s3Key?: string | null;
    sortIndex: number;
  }>;
  order?: { id: string; orderNo: string; status: string } | null;
  dealRoomId?: string | null;
  files?: Array<{ id: string; fileObjectId: string; s3Key?: string | null }>;
  events?: Array<{
    id: string;
    action?: string;
    type?: string;
    note?: string | null;
    message?: string | null;
    createdAt: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface PublishedSourcingOption {
  boardVersion?: number;
  publishedAt?: string | null;
  optionCode?: string;
  deliveryConditions?: string | null;
  paymentTerms?: string | null;
  mediaFileIds?: string[] | null;
  status: string;
  id: string;
  optionLabel: string;
  displayUnitPriceCny: string | null;
  displayUnitPriceVnd: string;
  moq: number;
  incoterms: string;
  leadTimeDays: number | null;
  warrantyTerms: string | null;
  cvcAdvisorNotes: string | null;
  specComparisonRows?: Array<{
    key: string;
    label: string;
    requested: string;
    offered: string;
    unit: string;
    matches: boolean;
  }> | null;
  anonymizedSupplierSummary: {
    name?: string | null;
    companyAddress?: string | null;
    productNameVi?: string | null;
    categoryVi?: string | null;
    unit?: string | null;
    estimatedRate?: string | null;
    province?: string | null;
    establishedYear?: number | null;
    factoryScale?: string | null;
    certificationsSummary?: string | null;
    legalVerified?: boolean;
  };
}

export interface SourcingQuoteItem {
  id: string;
  supplierLabel?: string;
  unitPrice: string | number;
  currency: 'VND' | 'CNY' | string;
  moq: number;
  leadTimeDays: number;
  validUntil: string | null;
  expired?: boolean;
  deliveryTerms: string | null;
  note: string | null;
  status: 'PENDING' | 'SELECTED' | 'REJECTED' | 'WITHDRAWN' | string;
  createdAt: string;
}

export interface QuoteComparisonResponse {
  requestId?: string;
  status?: string;
  selectedQuoteId?: string | null;
  items?: SourcingQuoteItem[];
  quotes?: SourcingQuoteItem[];
}

// ---------------------------------------------------------------------------
// Orders & 8-Stage Stepper (F19, F22, F23)
// ---------------------------------------------------------------------------

export interface OrderStepperStage {
  index: number;
  key: string;
  label: string;
  state: 'done' | 'current' | 'pending';
}

export interface OrderSummaryItem {
  id: string;
  orderNo: string;
  status: OrderStatusCode;
  stageIndex: number;
  displayStage: OrderDisplayStage | null;
  stepper: OrderStepperStage[];
  totalAmount: string | number;
  depositAmount: string | number;
  currency: 'VND' | 'CNY' | string;
  buyerName: string | null;
  supplierName: string;
  sampleCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SampleStopRecord {
  id: string;
  type: string;
  description: string;
  location: string | null;
  occurredAt: string;
  enteredById?: string | null;
}

export interface SampleRecord {
  id: string;
  orderId: string;
  status:
    | 'REQUESTED'
    | 'UPLOADED'
    | 'SENT'
    | 'IN_TRANSIT'
    | 'DELIVERED'
    | 'REVISION_REQUESTED'
    | 'APPROVED'
    | string;
  round?: number;
  maxRounds?: number;
  note: string | null;
  feeAmount: string | number | null;
  feeCurrency: string | null;
  fileObjectId: string | null;
  carrier: string | null;
  trackingNo: string | null;
  trackingUrl: string | null;
  shippedAt: string | null;
  receivedAt: string | null;
  approvedAt: string | null;
  stops: SampleStopRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface ShipmentStopRecord {
  id: string;
  type: string;
  description: string;
  location: string | null;
  occurredAt: string;
  enteredBy?: { id: string; email?: string; name?: string | null } | null;
  enteredById?: string | null;
}

export interface ShipmentRecord {
  id: string;
  orderId: string;
  carrier: string;
  trackingNo: string;
  trackingUrl: string | null;
  status: 'PREPARING' | 'IN_TRANSIT' | 'DELIVERED' | 'RETURNED' | string;
  shippedAt: string | null;
  expectedAt: string | null;
  deliveredAt: string | null;
  proofFileObjectId: string | null;
  stops?: ShipmentStopRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface OrderDetailRecord {
  id: string;
  orderNo: string;
  status: OrderStatusCode;
  stageIndex: number;
  displayStage: OrderDisplayStage | null;
  stepper: OrderStepperStage[];
  allowedTransitions: OrderStatusCode[];
  viewerRole: string;
  totalAmount: string | number;
  depositAmount: string | number;
  currency: 'VND' | 'CNY' | string;
  note: string | null;
  buyer: { id: string; name: string | null };
  supplier: { id: string; name: string };
  dealRoomId: string | null;
  lockedTerms: { id: string; version: number; lockedAt: string } | null;
  stageLogs: Array<{
    id: string;
    stageIndex: number;
    fromStatus: string | null;
    toStatus: string;
    occurredAt: string;
    note: string | null;
  }>;
  events: Array<{
    id: string;
    type: string;
    message: string;
    createdAt: string;
  }>;
  samples: SampleRecord[];
  shipments: ShipmentRecord[];
  claims: Array<{
    id: string;
    claimNo: string;
    type: string;
    status: string;
    createdAt: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Deal Room: Chat, Translations, Offers, Terms (F22)
// ---------------------------------------------------------------------------

export interface DealRoomMemberItem {
  name?: string | null;
  id: string;
  userId: string;
  role: string;
  displayName?: string | null;
  email?: string | null;
}

export interface MessageTranslationItem {
  lang: string;
  text: string;
  source: 'manual' | 'auto' | string;
  provider?: string;
  authorName?: string | null;
  label?: string | null;
}

export interface DealRoomMessageItem {
  contactWarning?: { flaggedAt: string };
  id: string;
  roomId: string;
  sender?: { id: string; name: string | null } | null;
  senderId?: string | null;
  senderName?: string | null;
  senderRole?: string | null;
  isSystem?: boolean;
  type?: string;
  body: string;
  attachments?: Array<{
    id: string;
    fileObjectId: string | null;
    mime?: string | null;
    sizeBytes?: number | null;
  }>;
  reads?: Array<{ userId: string; readAt: string }>;
  readCount?: number;
  readByOthers?: number;
  readByMe?: boolean;
  translations?: MessageTranslationItem[];
  createdAt: string;
}

export interface DealOfferItem {
  id: string;
  roomId: string;
  createdById: string;
  createdByRole?: string;
  unitPrice: string | number;
  currency: string;
  quantity: number;
  conditions: string | null;
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'COUNTERED' | 'WITHDRAWN' | string;
  validUntil: string | null;
  createdAt: string;
}

export interface DealTermsResponse {
  orderId?: string;
  contract?: {
    id: string;
    status: string;
    documentVersion: number;
    versions: { version: number; content: string }[];
  } | null;
  payments?: Array<{ id: string; kind: string; status: string; amount: string; currency: string }>;
  orderStatus?: string;
  currency?: string;
  snapshot?: DealTermsResponse['lockedTerms'];
  confirmedSides?: string[];
  locked: boolean;
  lockedTerms?: {
    id: string;
    version: number;
    terms: Record<string, unknown>;
    currency: string;
    lockedAt: string;
  } | null;
  draft?: {
    id: string;
    version: number;
    terms: Record<string, unknown>;
    currency: string;
    updatedAt: string;
  } | null;
  confirmations?: Array<{
    side: string;
    userId: string;
    version: number;
    confirmedAt: string;
  }>;
  translationConfig?: {
    autoTranslateEnabled: boolean;
    provider?: string;
  };
}

// ---------------------------------------------------------------------------
// Contracts (F25) & Customer Legal Snapshot
// ---------------------------------------------------------------------------

export interface OrderCustomerInfoResponse {
  locked: boolean;
  snapshot: {
    orgType: 'PERSONAL' | 'BUSINESS_HOUSEHOLD' | 'COMPANY';
    legalName: string;
    taxId: string | null;
    businessRegNo: string | null;
    cccdMasked: string | null;
    address: string;
    representativeName: string | null;
  } | null;
  suggested?: {
    orgType?: 'PERSONAL' | 'BUSINESS_HOUSEHOLD' | 'COMPANY';
    legalName?: string | null;
    taxId?: string | null;
    businessRegNo?: string | null;
    cccdMasked?: string | null;
    address?: string | null;
    representativeName?: string | null;
  } | null;
}

export interface ContractPartyItem {
  id: string;
  userId: string | null;
  role: string;
  displayName: string;
  partyType: string;
  signOrder: number;
  signStatus: 'PENDING' | 'SIGNED' | 'DECLINED' | string;
  confirmedAt?: string | null;
}

export interface ContractRecord {
  id: string;
  contractNo?: string;
  providerContractCode?: string | null;
  type: 'SOURCING' | 'PARTICIPATION' | 'RETAIL' | string;
  ownerType: string;
  ownerId: string;
  provider: 'manual' | 'vcontract' | string;
  status:
    | 'DRAFT'
    | 'PENDING_SIGNATURE'
    | 'PARTIALLY_SIGNED'
    | 'SIGNED'
    | 'REJECTED'
    | 'DECLINED'
    | 'EXPIRED'
    | 'CANCELLED'
    | string;
  title?: string;
  renderedContent?: string | null;
  valueAmount?: string | number;
  currency?: string;
  documentVersion?: number;
  hasDocument?: boolean;
  hasSignedFile?: boolean;
  signedFileObjectId?: string | null;
  parties: ContractPartyItem[];
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Manual Payments, VietQR & Proofs (F26)
// ---------------------------------------------------------------------------

export interface PaymentProofRecord {
  id: string;
  amount: string | number;
  transferredAt: string;
  senderBank: string;
  senderName: string | null;
  transactionRef: string;
  note: string | null;
  files?: Array<{
    id: string;
    fileObjectId: string;
    sortOrder: number;
  }>;
  fileObjectId?: string | null;
  createdAt: string;
}

export interface PaymentRecord {
  id: string;
  paymentNo: string;
  kind?: 'DEPOSIT' | 'FINAL' | 'SAMPLE_FEE' | string;
  purposeType?: string;
  orderId?: string | null;
  amount: string | number;
  receivedAmount?: string | number | null;
  shortfallAmount?: string | number | null;
  currency: 'VND' | 'CNY' | string;
  referenceCode: string;
  status:
    | 'AWAITING_PROOF'
    | 'PROOF_SUBMITTED'
    | 'APPROVED'
    | 'PARTIAL'
    | 'REJECTED'
    | 'EXPIRED'
    | 'CONFIRMED'
    | string;
  dueAt: string | null;
  rejectionReason?: string | null;
  reviewNote?: string | null;
  requiresProof?: boolean;
  canMarkPaid?: boolean;
  warning?: string;
  receivingAccount?: {
    id: string;
    bankCode?: string;
    bankName: string;
    accountNo: string;
    holderName: string;
  } | null;
  proofs?: PaymentProofRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface PaymentVietQrJson {
  payload: string;
  svg?: string;
  bankBin?: string;
  bankName?: string;
  accountNo?: string;
  holderName?: string;
  amount?: string | number;
  referenceCode?: string;
}

// ---------------------------------------------------------------------------
// Claims (F28)
// ---------------------------------------------------------------------------

export interface ClaimProposalRecord {
  id: string;
  kind: 'REFUND' | 'PARTIAL_REFUND' | 'RETURN' | 'REPLACE' | 'COMPENSATE' | string;
  amount: string | number | null;
  currency: string;
  note: string | null;
  createdAt: string;
}

export interface ClaimRecord {
  id: string;
  claimNo: string;
  orderId: string;
  order?: {
    id: string;
    orderNo: string;
    status: string;
    currency: string;
    totalAmount: string | number;
  };
  type: 'MISSING' | 'QUALITY' | 'DAMAGED' | 'WRONG_ITEM' | 'OTHER' | string;
  status:
    | 'OPEN'
    | 'PROPOSED'
    | 'RESOLUTION_CHOSEN'
    | 'TOPUP_PENDING'
    | 'TOPUP_CONFIRMED'
    | 'RETURN_SENT'
    | 'RETURN_RECEIVED'
    | 'REFUND_EXECUTED'
    | 'REFUND_CONFIRMED'
    | 'CLOSED'
    | 'REJECTED'
    | 'WITHDRAWN'
    | string;
  reason: string;
  orderedQuantity?: number;
  missingQuantity?: number | null;
  amount: string | number;
  currency: string;
  resolutionKind?: 'TOPUP' | 'REFUND' | 'RETURN_REFUND' | string | null;
  topupStage?: number | null;
  topupStageLabel?: string | null;
  proposals?: ClaimProposalRecord[];
  returns?: Array<{
    id: string;
    carrier: string;
    trackingNo: string;
    status?: string;
    receivedAt?: string | null;
    createdAt: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Notifications, Support, Reports, Funding (F19, F29)
// ---------------------------------------------------------------------------

export interface NotificationItem {
  id: string;
  event?: string;
  title: string;
  body: string;
  readAt: string | null;
  data?: Record<string, unknown> | null;
  createdAt: string;
}

export interface FundingApplicationRecord {
  id: string;
  applicationNo: string;
  businessName: string;
  businessType: string | null;
  taxCode: string | null;
  contactName: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  amountRequested: string | number;
  currency: 'CNY' | 'VND' | string;
  purpose: string;
  status: 'SUBMITTED' | 'REVIEWING' | 'NEED_MORE_DOCS' | 'FORWARDED' | 'DECIDED' | string;
  decision: 'APPROVED' | 'DECLINED' | null;
  decisionNote: string | null;
  reviewNote: string | null;
  disclaimer: string;
  disclaimerVersion: string;
  disclaimerAcknowledgedAt: string;
  documents?: Array<{
    id: string;
    kind: string;
    name: string | null;
    fileObjectId: string | null;
    createdAt: string;
  }>;
  events?: Array<{
    id: string;
    action: string;
    fromStatus: string | null;
    toStatus: string | null;
    note: string | null;
    createdAt: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface BuyerReportResponse {
  type?: string;
  period?: { from: string; to: string };
  summary?: Record<string, unknown>;
  ordersByStatus?: Record<string, number>;
  totals?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface ReportExportRecord {
  id: string;
  reportType: string;
  format: 'xlsx' | 'pdf' | 'csv' | string;
  status: 'QUEUED' | 'RUNNING' | 'READY' | 'FAILED' | string;
  fileName: string;
  error?: string | null;
  createdAt: string;
  readyAt?: string | null;
}

export interface SupportTicketItem {
  id: string;
  ticketNo: string;
  subject: string;
  category: string;
  status: 'OPEN' | 'PENDING' | 'RESOLVED' | string;
  priority: string;
  lastMessageAt: string;
  createdAt: string;
  messages?: Array<{
    id: string;
    fromStaff: boolean;
    body: string;
    createdAt: string;
  }>;
}

function buildQs(params: Record<string, string | number | boolean | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && String(v).trim() !== '') {
      sp.set(k, String(v));
    }
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export const buyerApi = {
  // ---- RFQs & Quotes (F20, F21) ----
  listRfqs(
    query?: { status?: SourcingRequestStatus; page?: number; limit?: number },
    signal?: AbortSignal,
  ) {
    return apiRequest<{
      items: SourcingRequestItem[];
      page: number;
      limit: number;
      total: number;
    }>(`/api/v1/sourcing-requests${buildQs(query ?? {})}`, { signal });
  },

  getRfq(id: string, signal?: AbortSignal) {
    return apiRequest<SourcingRequestItem>(`/api/v1/sourcing-requests/${encodeURIComponent(id)}`, {
      signal,
    });
  },

  createRfq(input: {
    title?: string;
    productName?: string;
    content?: string;
    quantity?: number;
    quantityUndetermined?: boolean;
    quantityUnit?: string;
    market?: string;
    categoryId?: string;
    categoryUnknownByCustomer?: boolean;
    categoryBreadcrumbSnapshot?: string;
    referenceProductId?: string;
    sourceStoreId?: string;
    sourceStoreSlug?: string;
    startExperience?: boolean;
    targetPrice?: number;
    targetUnitPrice?: number;
    currency?: 'VND' | 'CNY';
    targetCurrency?: SourcingTargetCurrencyValue;
    expiresAt?: string;
    specFilesProvided?: boolean;
    specFileObjectIds?: string[];
    structuredSpecs?: StructuredSpecItem[];
    additionalRequirements?: string;
    mediaFileIds?: string[];
    referenceLinks?: string[];
    contactFullName?: string;
    customerEntityType?: CustomerEntityTypeValue;
    companyName?: string;
    preferredReplyChannels?: SourcingReplyChannelValue[];
    contactPhone?: string;
    contactZalo?: string;
    contactEmail?: string;
    contactName?: string;
    fileObjectIds?: string[];
  }) {
    return apiRequest<SourcingRequestItem>('/api/v1/sourcing-requests', {
      method: 'POST',
      body: input,
    });
  },

  selectProposal(requestId: string, proposalId: string, boardVersion?: number) {
    return apiRequest<{ orderId: string; dealRoomId: string }>(
      `/api/v1/sourcing-requests/${encodeURIComponent(requestId)}/proposals/${encodeURIComponent(proposalId)}/select`,
      { method: 'POST', body: { boardVersion } },
    );
  },

  listProposals(rfqId: string, signal?: AbortSignal) {
    return apiRequest<PublishedSourcingOption[]>(
      `/api/v1/sourcing-requests/${encodeURIComponent(rfqId)}/proposals`,
      { signal },
    );
  },

  listQuotes(rfqId: string, signal?: AbortSignal) {
    return apiRequest<QuoteComparisonResponse>(
      `/api/v1/sourcing-requests/${encodeURIComponent(rfqId)}/quotes`,
      { signal },
    );
  },

  selectQuote(rfqId: string, input: { quoteId: string; note?: string }) {
    return apiRequest<{
      order?: { id: string; orderNo: string };
      orderId?: string;
      dealRoomId?: string;
    }>(`/api/v1/sourcing-requests/${encodeURIComponent(rfqId)}/select-quote`, {
      method: 'POST',
      body: input,
    });
  },

  cancelRfq(rfqId: string) {
    return apiRequest<SourcingRequestItem>(
      `/api/v1/sourcing-requests/${encodeURIComponent(rfqId)}/cancel`,
      { method: 'POST', body: {} },
    );
  },

  // ---- Orders & Customer Info (F19, F22, F23, F25) ----
  listOrders(
    query?: { status?: OrderStatusCode; page?: number; limit?: number },
    signal?: AbortSignal,
  ) {
    return apiRequest<{
      items: OrderSummaryItem[];
      page: number;
      limit: number;
      total: number;
    }>(`/api/v1/orders${buildQs(query ?? {})}`, { signal });
  },

  getOrder(orderId: string, signal?: AbortSignal) {
    return apiRequest<OrderDetailRecord>(`/api/v1/orders/${encodeURIComponent(orderId)}`, {
      signal,
    });
  },

  transitionOrder(orderId: string, input: { to: OrderStatusCode; reason?: string }) {
    return apiRequest<OrderDetailRecord>(
      `/api/v1/orders/${encodeURIComponent(orderId)}/transition`,
      { method: 'POST', body: input },
    );
  },

  getOrderCustomerInfo(orderId: string, signal?: AbortSignal) {
    return apiRequest<OrderCustomerInfoResponse>(
      `/api/v1/orders/${encodeURIComponent(orderId)}/customer-info`,
      { signal },
    );
  },

  upsertOrderCustomerInfo(
    orderId: string,
    input: {
      orgType: 'PERSONAL' | 'BUSINESS_HOUSEHOLD' | 'COMPANY';
      legalName: string;
      taxId?: string | null;
      businessRegNo?: string | null;
      cccdNumber?: string | null;
      address: string;
      representativeName?: string | null;
    },
  ) {
    return apiRequest<OrderCustomerInfoResponse>(
      `/api/v1/orders/${encodeURIComponent(orderId)}/customer-info`,
      { method: 'PUT', body: input },
    );
  },

  // ---- Deal Room (F22) ----
  listRoomMembers(roomId: string, signal?: AbortSignal) {
    return apiRequest<
      { members?: DealRoomMemberItem[]; items?: DealRoomMemberItem[] } | DealRoomMemberItem[]
    >(`/api/v1/deal-rooms/${encodeURIComponent(roomId)}/members`, { signal });
  },

  listRoomMessages(
    roomId: string,
    query?: { cursor?: string; limit?: number },
    signal?: AbortSignal,
  ) {
    return apiRequest<{
      messages?: DealRoomMessageItem[];
      items?: DealRoomMessageItem[];
      nextCursor?: string | null;
      translationConfig?: { autoTranslateEnabled: boolean; provider?: string };
    }>(`/api/v1/deal-rooms/${encodeURIComponent(roomId)}/messages${buildQs(query ?? {})}`, {
      signal,
    });
  },

  sendRoomMessage(roomId: string, input: { body: string; attachmentIds?: string[] }) {
    return apiRequest<DealRoomMessageItem>(
      `/api/v1/deal-rooms/${encodeURIComponent(roomId)}/messages`,
      { method: 'POST', body: input },
    );
  },

  markRoomRead(roomId: string, messageIds: string[]) {
    return apiRequest<{ ok?: boolean }>(`/api/v1/deal-rooms/${encodeURIComponent(roomId)}/read`, {
      method: 'POST',
      body: { messageIds },
    });
  },

  getRoomAttachmentDownload(roomId: string, attachmentId: string) {
    return apiRequest<{ url: string; expiresIn?: number }>(
      `/api/v1/deal-rooms/${encodeURIComponent(roomId)}/attachments/${encodeURIComponent(attachmentId)}/download`,
    );
  },

  saveManualTranslation(messageId: string, lang: string, text: string) {
    return apiRequest<MessageTranslationItem>(
      `/api/v1/messages/${encodeURIComponent(messageId)}/translations/${encodeURIComponent(lang)}`,
      { method: 'PUT', body: { text } },
    );
  },

  autoTranslateMessage(messageId: string, lang: string) {
    return apiRequest<MessageTranslationItem>(
      `/api/v1/messages/${encodeURIComponent(messageId)}/translate?lang=${encodeURIComponent(lang)}`,
      { method: 'POST', body: {} },
    );
  },

  listRoomOffers(roomId: string, signal?: AbortSignal) {
    return apiRequest<{ offers?: DealOfferItem[]; items?: DealOfferItem[] } | DealOfferItem[]>(
      `/api/v1/deal-rooms/${encodeURIComponent(roomId)}/offers`,
      { signal },
    );
  },

  createRoomOffer(
    roomId: string,
    input: {
      unitPrice: number;
      quantity: number;
      currency?: string;
      conditions?: string;
      validUntil?: string;
    },
  ) {
    return apiRequest<DealOfferItem>(`/api/v1/deal-rooms/${encodeURIComponent(roomId)}/offers`, {
      method: 'POST',
      body: input,
    });
  },

  acceptOffer(offerId: string) {
    return apiRequest<DealOfferItem>(`/api/v1/offers/${encodeURIComponent(offerId)}/accept`, {
      method: 'POST',
      body: {},
    });
  },

  rejectOffer(offerId: string) {
    return apiRequest<DealOfferItem>(`/api/v1/offers/${encodeURIComponent(offerId)}/reject`, {
      method: 'POST',
      body: {},
    });
  },

  counterOffer(
    offerId: string,
    input: {
      unitPrice: number;
      quantity: number;
      currency?: string;
      conditions?: string;
      validUntil?: string;
    },
  ) {
    return apiRequest<DealOfferItem>(`/api/v1/offers/${encodeURIComponent(offerId)}/counter`, {
      method: 'POST',
      body: input,
    });
  },

  getRoomTerms(roomId: string, signal?: AbortSignal) {
    return apiRequest<DealTermsResponse>(`/api/v1/deal-rooms/${encodeURIComponent(roomId)}/terms`, {
      signal,
    });
  },

  saveRoomTerms(
    roomId: string,
    input: {
      terms: Record<string, string | number | boolean | null | { name: string; value: string }[]>;
      currency?: string;
    },
  ) {
    return apiRequest<DealTermsResponse>(`/api/v1/deal-rooms/${encodeURIComponent(roomId)}/terms`, {
      method: 'PUT',
      body: input,
    });
  },

  lockRoomTerms(roomId: string) {
    return apiRequest<DealTermsResponse>(
      `/api/v1/deal-rooms/${encodeURIComponent(roomId)}/terms/lock`,
      { method: 'POST', body: {} },
    );
  },

  // ---- Samples (F24) ----
  listOrderSamples(orderId: string, signal?: AbortSignal) {
    return apiRequest<{ items?: SampleRecord[] } | SampleRecord[]>(
      `/api/v1/orders/${encodeURIComponent(orderId)}/samples`,
      { signal },
    );
  },

  requestSample(
    orderId: string,
    input: { note?: string; feeAmount?: number; feeCurrency?: string },
  ) {
    return apiRequest<SampleRecord>(`/api/v1/orders/${encodeURIComponent(orderId)}/samples`, {
      method: 'POST',
      body: input,
    });
  },

  receiveSample(sampleId: string, input?: { note?: string }) {
    return apiRequest<SampleRecord>(`/api/v1/samples/${encodeURIComponent(sampleId)}/receive`, {
      method: 'POST',
      body: input ?? {},
    });
  },

  reviseSample(sampleId: string, input: { note: string; evidenceFileObjectId?: string }) {
    return apiRequest<SampleRecord>(`/api/v1/samples/${encodeURIComponent(sampleId)}/revise`, {
      method: 'POST',
      body: input,
    });
  },

  approveSample(sampleId: string, input?: { note?: string }) {
    return apiRequest<SampleRecord>(`/api/v1/samples/${encodeURIComponent(sampleId)}/approve`, {
      method: 'POST',
      body: input ?? {},
    });
  },

  // ---- Contracts (F25) ----
  listContracts(
    query?: { ownerType?: string; ownerId?: string; page?: number; limit?: number },
    signal?: AbortSignal,
  ) {
    return apiRequest<{ items: ContractRecord[]; total?: number }>(
      `/api/v1/contracts${buildQs(query ?? {})}`,
      { signal },
    );
  },

  getContract(contractId: string, signal?: AbortSignal) {
    return apiRequest<ContractRecord>(`/api/v1/contracts/${encodeURIComponent(contractId)}`, {
      signal,
    });
  },

  getContractSignUrl(contractId: string, partyId?: string) {
    const qs = partyId ? `?partyId=${encodeURIComponent(partyId)}` : '';
    return apiRequest<{
      driver: 'manual' | 'vcontract' | string;
      url?: string;
      instruction?: string;
    }>(`/api/v1/contracts/${encodeURIComponent(contractId)}/sign-url${qs}`);
  },

  getContractDocumentUrl(contractId: string) {
    return apiRequest<{ url: string; expiresIn?: number }>(
      `/api/v1/contracts/${encodeURIComponent(contractId)}/document`,
    );
  },

  getContractSignedFileUrl(contractId: string) {
    return apiRequest<{ url: string; expiresIn?: number }>(
      `/api/v1/contracts/${encodeURIComponent(contractId)}/signed-file`,
    );
  },

  uploadPartySignedContract(contractId: string, input: { fileId: string; note?: string }) {
    return apiRequest<ContractRecord>(
      `/api/v1/contracts/${encodeURIComponent(contractId)}/signed-file`,
      { method: 'POST', body: input },
    );
  },

  // ---- Manual Payments & VietQR (F26) ----
  listOrderPayments(orderId: string, signal?: AbortSignal) {
    return apiRequest<{ items?: PaymentRecord[] } | PaymentRecord[]>(
      `/api/v1/orders/${encodeURIComponent(orderId)}/payments`,
      { signal },
    );
  },

  createOrderPayment(
    orderId: string,
    input: { kind: 'DEPOSIT' | 'FINAL' | 'SAMPLE_FEE'; note?: string },
  ) {
    return apiRequest<PaymentRecord>(`/api/v1/orders/${encodeURIComponent(orderId)}/payments`, {
      method: 'POST',
      idempotent: true,
      body: input,
    });
  },

  getPayment(paymentId: string, signal?: AbortSignal) {
    return apiRequest<PaymentRecord>(`/api/v1/payments/${encodeURIComponent(paymentId)}`, {
      signal,
    });
  },

  getPaymentQrJson(paymentId: string, signal?: AbortSignal) {
    return apiRequest<{ vietQr?: PaymentVietQrJson } & PaymentVietQrJson>(
      `/api/v1/payments/${encodeURIComponent(paymentId)}/qr?format=json`,
      { signal },
    );
  },

  submitPaymentProof(
    paymentId: string,
    input: {
      fileObjectIds: string[];
      amount: number;
      transferredAt: string;
      senderBank: string;
      senderName?: string;
      transactionRef: string;
      note?: string;
    },
  ) {
    return apiRequest<{ payment?: PaymentRecord } & PaymentRecord>(
      `/api/v1/payments/${encodeURIComponent(paymentId)}/proofs`,
      { method: 'POST', idempotent: true, body: input },
    );
  },

  getPaymentProofDownload(paymentId: string, fileId: string) {
    return apiRequest<{ url: string; expiresIn?: number }>(
      `/api/v1/payments/${encodeURIComponent(paymentId)}/proof-files/${encodeURIComponent(fileId)}/download`,
    );
  },

  // ---- Shipments & Receipt Confirmation (F27) ----
  listOrderShipments(orderId: string, signal?: AbortSignal) {
    return apiRequest<{
      items?: ShipmentRecord[];
      shippingStops?: Array<{ code: string; label: string }>;
      staleThresholdDays?: number;
    }>(`/api/v1/orders/${encodeURIComponent(orderId)}/shipments`, { signal });
  },

  getShipmentPresets(signal?: AbortSignal) {
    return apiRequest<{
      carriers?: Array<{ code: string; name: string }>;
      shippingStops?: Array<{ code: string; label: string }>;
      sampleStops?: Array<{ code: string; label: string }>;
    }>('/api/v1/shipments/presets', { signal });
  },

  getShipmentProofDownload(shipmentId: string) {
    return apiRequest<{ url: string; expiresIn?: number }>(
      `/api/v1/shipments/${encodeURIComponent(shipmentId)}/proof`,
    );
  },

  confirmOrderReceipt(orderId: string, input?: { note?: string }) {
    return apiRequest<OrderDetailRecord>(
      `/api/v1/orders/${encodeURIComponent(orderId)}/confirm-receipt`,
      { method: 'POST', body: input ?? {} },
    );
  },

  // ---- Claims (F28) ----
  listMyClaims(
    query?: { status?: string; orderId?: string; page?: number; limit?: number },
    signal?: AbortSignal,
  ) {
    return apiRequest<{ items: ClaimRecord[]; total: number; page: number; limit: number }>(
      `/api/v1/claims${buildQs(query ?? {})}`,
      { signal },
    );
  },

  listOrderClaims(orderId: string, signal?: AbortSignal) {
    return apiRequest<{ items: ClaimRecord[] }>(
      `/api/v1/orders/${encodeURIComponent(orderId)}/claims`,
      { signal },
    );
  },

  getClaim(claimId: string, signal?: AbortSignal) {
    return apiRequest<ClaimRecord>(`/api/v1/claims/${encodeURIComponent(claimId)}`, { signal });
  },

  createOrderClaim(
    orderId: string,
    input: {
      type: 'MISSING' | 'QUALITY' | 'DAMAGED' | 'WRONG_ITEM' | 'OTHER';
      missingQuantity?: number;
      notes: string;
      evidenceFileObjectIds: string[];
    },
  ) {
    return apiRequest<ClaimRecord>(`/api/v1/orders/${encodeURIComponent(orderId)}/claims`, {
      method: 'POST',
      body: input,
    });
  },

  chooseClaimResolution(
    claimId: string,
    input: { choice: 'TOPUP' | 'REFUND' | 'RETURN_REFUND'; note?: string },
  ) {
    return apiRequest<ClaimRecord>(
      `/api/v1/claims/${encodeURIComponent(claimId)}/choose-resolution`,
      { method: 'POST', body: input },
    );
  },

  confirmClaimTopup(claimId: string, input?: { note?: string }) {
    return apiRequest<ClaimRecord>(`/api/v1/claims/${encodeURIComponent(claimId)}/topup/confirm`, {
      method: 'POST',
      body: input ?? {},
    });
  },

  sendClaimReturn(
    claimId: string,
    input: {
      carrier: string;
      trackingNo: string;
      proofFileObjectId?: string;
      consent: true;
      note?: string;
    },
  ) {
    return apiRequest<ClaimRecord>(`/api/v1/claims/${encodeURIComponent(claimId)}/return/ship`, {
      method: 'POST',
      body: input,
    });
  },

  confirmClaimRefund(claimId: string, input: { received: true; match?: boolean; note?: string }) {
    return apiRequest<ClaimRecord>(`/api/v1/claims/${encodeURIComponent(claimId)}/confirm-refund`, {
      method: 'POST',
      idempotent: true,
      body: input,
    });
  },

  withdrawClaim(claimId: string, reason: string) {
    return apiRequest<ClaimRecord>(`/api/v1/claims/${encodeURIComponent(claimId)}/withdraw`, {
      method: 'POST',
      body: { reason },
    });
  },

  // ---- Notifications & Support (F19) ----
  listNotifications(query?: { page?: number; limit?: number }, signal?: AbortSignal) {
    return apiRequest<{
      items: NotificationItem[];
      unreadCount?: number;
      total?: number;
    }>(`/api/v1/notifications${buildQs(query ?? {})}`, { signal });
  },

  markNotificationRead(id: string) {
    return apiRequest<{ ok?: boolean }>(`/api/v1/notifications/${encodeURIComponent(id)}/read`, {
      method: 'POST',
      body: {},
    });
  },

  markAllNotificationsRead() {
    return apiRequest<{ ok?: boolean }>('/api/v1/notifications/read-all', {
      method: 'POST',
      body: {},
    });
  },

  listSupportTickets(
    query?: { status?: string; page?: number; limit?: number },
    signal?: AbortSignal,
  ) {
    return apiRequest<{ items: SupportTicketItem[]; total: number }>(
      `/api/v1/support/tickets${buildQs(query ?? {})}`,
      { signal },
    );
  },

  getSupportTicket(id: string, signal?: AbortSignal) {
    return apiRequest<SupportTicketItem>(`/api/v1/support/tickets/${encodeURIComponent(id)}`, {
      signal,
    });
  },

  createSupportTicket(input: {
    subject: string;
    category?: 'ORDER' | 'PAYMENT' | 'ACCOUNT' | 'SHIPPING' | 'OTHER';
    priority?: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
    message: string;
  }) {
    return apiRequest<SupportTicketItem>('/api/v1/support/tickets', {
      method: 'POST',
      body: input,
    });
  },

  replySupportTicket(id: string, body: string) {
    return apiRequest<SupportTicketItem>(
      `/api/v1/support/tickets/${encodeURIComponent(id)}/messages`,
      { method: 'POST', body: { body } },
    );
  },

  // ---- Buyer Reports & Funding (F29) ----
  getBuyerReport(query?: { from?: string; to?: string; refresh?: boolean }, signal?: AbortSignal) {
    return apiRequest<BuyerReportResponse>(`/api/v1/reports/buyer${buildQs(query ?? {})}`, {
      signal,
    });
  },

  listReportExports(signal?: AbortSignal) {
    return apiRequest<{ items?: ReportExportRecord[] } | ReportExportRecord[]>(
      '/api/v1/reports/exports',
      { signal },
    );
  },

  createBuyerReportExport(input: { format: 'xlsx' | 'pdf'; from?: string; to?: string }) {
    return apiRequest<ReportExportRecord>('/api/v1/reports/buyer/export', {
      method: 'POST',
      body: input,
    });
  },

  getReportExportDownloadHref(exportId: string): string {
    const base = runtimeConfig.apiUrl.replace(/\/+$/, '');
    return `${base}/api/v1/reports/exports/${encodeURIComponent(exportId)}/download`;
  },

  listFundingApplications(
    query?: { status?: string; page?: number; limit?: number },
    signal?: AbortSignal,
  ) {
    return apiRequest<{
      items: FundingApplicationRecord[];
      total: number;
      page: number;
      limit: number;
    }>(`/api/v1/funding/applications${buildQs(query ?? {})}`, { signal });
  },

  getFundingApplication(id: string, signal?: AbortSignal) {
    return apiRequest<FundingApplicationRecord>(
      `/api/v1/funding/applications/${encodeURIComponent(id)}`,
      { signal },
    );
  },

  createFundingApplication(input: {
    businessName: string;
    businessType?: string;
    taxCode?: string;
    contactName?: string;
    contactPhone?: string;
    contactEmail?: string;
    amountRequested: number;
    currency: 'CNY' | 'VND';
    purpose: string;
    documents?: Array<{
      fileObjectId: string;
      kind: 'BUSINESS_LICENSE' | 'FINANCIAL_STATEMENT' | 'BANK_STATEMENT' | 'OTHER';
      name?: string;
    }>;
    acceptDisclaimer: true;
  }) {
    return apiRequest<FundingApplicationRecord>('/api/v1/funding/applications', {
      method: 'POST',
      body: input,
    });
  },

  addFundingDocuments(
    id: string,
    documents: Array<{
      fileObjectId: string;
      kind: 'BUSINESS_LICENSE' | 'FINANCIAL_STATEMENT' | 'BANK_STATEMENT' | 'OTHER';
      name?: string;
    }>,
  ) {
    return apiRequest<FundingApplicationRecord>(
      `/api/v1/funding/applications/${encodeURIComponent(id)}/documents`,
      { method: 'POST', body: { documents } },
    );
  },
};
