import type {
  CampaignAnalysis,
  CampaignStageCode,
  CampaignUnitEconomics,
  ReturnMoney,
} from '@cvc/shared';

import { apiDownloadBlob, apiRequest } from '@/lib/api-client';

export interface CampaignCardItem {
  id: string;
  name: string;
  status: string;
  stage: CampaignStageCode;
  capacity: number;
  committed: number;
  remaining: number;
  registrationOpen: boolean;
  isFull?: boolean;
  isExpired?: boolean;
  progressPercent?: number;
  deadline: string | null;
  costPrice?: number;
  retailPrice: string | number;
  minUnits?: number;
  minEntryAmount?: number;
  coverS3Key?: string | null;
  currency: string;
  lineCount: number;
  participantCount: number;
}

export interface CampaignLinePublic {
  productId: string;
  sku: string;
  name: string;
  spec: Record<string, unknown> | string | null;
  imageS3Key?: string | null;
  plannedQty: number;
  unitPrice: string | number;
  currency: string;
}

export interface CampaignRiskPublic {
  kind: 'DEMAND' | 'SUPPLY' | 'LOGISTICS' | 'FX' | 'OTHER' | string;
  level: 'LOW' | 'MEDIUM' | 'HIGH' | string;
  note: string | null;
  mitigation: string | null;
}

export interface CampaignSurveyPublic {
  id: string;
  title: string | null;
  payload: Record<string, unknown> | null;
  createdAt: string;
}

export interface CampaignDetailPublic {
  id: string;
  name: string;
  status: string;
  stage: CampaignStageCode;
  capacity: number;
  committed: number;
  remaining: number;
  registrationOpen: boolean;
  deadline: string | null;
  coverS3Key?: string | null;
  returnAfterDays?: number;
  returnBonusRate?: number;
  depositRate?: number;
  participantShareRate?: number;
  retailerShareRate?: number;
  cvcFeeRate?: number;
  lines: CampaignLinePublic[];
  unitEconomics: CampaignUnitEconomics;
  economics: CampaignAnalysis;
  risks: CampaignRiskPublic[];
  surveys?: CampaignSurveyPublic[];
  participantCount: number;
}

export interface CampaignTimelineStep {
  stage: CampaignStageCode;
  label: string;
  index: number;
  state: 'done' | 'current' | 'upcoming' | string;
  reachedAt?: string | null;
  logs?: Array<{
    id: string;
    note: string | null;
    occurredAt: string;
    files?: Array<{
      id: string;
      mime: string;
      sizeBytes: number;
    }>;
  }>;
}

export interface CampaignTimelineResponse {
  campaignId: string;
  name: string;
  status: string;
  stage: CampaignStageCode;
  stageLabel?: string;
  cancelled?: boolean;
  progress: { index: number; total: number; label: string };
  steps?: CampaignTimelineStep[];
  timeline?: CampaignTimelineStep[];
  logs?: Array<{
    id: string;
    stage: CampaignStageCode;
    note: string | null;
    occurredAt: string;
    files?: Array<{
      id: string;
      mime: string;
      sizeBytes: number;
    }>;
  }>;
}

export interface CampaignQuoteResponse {
  campaignId: string;
  currency: 'VND';
  unitPrice: number;
  amount: number;
  requestedUnits: number;
  units: number;
  amountPayable: number;
  leftover: number;
  remaining: number;
  minUnits: number;
  maxUnits: number | null;
  canJoin: boolean;
}

export interface JoinCampaignResponse {
  campaignId: string;
  participationId: string;
  status: string;
  currency: 'VND';
  unitPrice: number;
  amount: number;
  requestedUnits: number;
  units: number;
  amountPayable: number;
  leftover: number;
  remainingAfter: number;
  registrationClosed: boolean;
}

export interface ParticipationPaymentProof {
  id: string;
  fileObjectId?: string;
  amount: string | number;
  transferredAt: string;
  senderBank: string;
  transactionRef: string;
  note: string | null;
  createdAt: string;
}

export interface ParticipationPaymentView {
  id: string;
  paymentNo: string;
  kind?: string;
  amount: string | number;
  requestedAmount?: string | number | null;
  approvedAmount?: string | number | null;
  currency: string;
  referenceCode: string | null;
  status: string;
  statusLabel?: string;
  dueAt: string | null;
  note?: string | null;
  warning?: string;
  receivingAccount: {
    id: string;
    bankName: string;
    bankBin?: string | null;
    accountNo: string;
    holderName: string;
  } | null;
  vietQr?: {
    payload: string;
    bankBin?: string | null;
  } | null;
  proofs: ParticipationPaymentProof[];
  createdAt: string;
}

export interface ParticipationDetailResponse {
  id: string;
  campaignId: string;
  campaignName?: string;
  userId: string;
  unitsBought: number;
  amountPaid: string | number;
  amountPayable: string | number;
  currency: string;
  status: string;
  signedAt: string | null;
  payDueAt: string | null;
  paidAt: string | null;
  expiredAt: string | null;
  campaign?: {
    id: string;
    name: string;
    stage: CampaignStageCode;
    status: string;
    deadline: string | null;
    costPrice: string | number;
    returnAfterDays: number;
    returnBonusRate: string | number;
  };
  contract: {
    id: string;
    providerRef: string | null;
    status: string;
    templateVersion: number;
  } | null;
  isOwner: boolean;
  payments: ParticipationPaymentView[];
}

export interface ParticipationContractPreview {
  participationId: string;
  templateId: string;
  templateVersion: number;
  contractNo: string | null;
  contractStatus: string | null;
  amountPayable: number;
  paymentDueDays: number;
  content: string;
}

export interface PreparedContractDetail {
  id: string;
  ownerType: string;
  ownerId: string;
  status: string;
  provider: string;
  providerRef: string | null;
  hasDocument: boolean;
  hasSignedFile: boolean;
  parties: Array<{
    id: string;
    role: string;
    displayName: string;
    signOrder: number;
    signStatus: string;
    confirmedAt: string | null;
  }>;
}

export interface ParticipantOverviewRow {
  participationId: string;
  campaignId: string;
  campaignName: string;
  participant: { id: string; name: string };
  status: string;
  currency: string;
  goods: {
    entitled: number;
    picked: number;
    consigned: number;
    sold: number;
    unsold: number;
    unpicked: number;
    returned: number;
    onHand: number;
  };
  money: {
    paid: number;
    collected: number;
    profitShare: number;
    refunded: number;
    due: number;
    outstanding: number;
  };
  reconciliation: {
    status: 'MATCHED' | 'VARIANCE' | string;
    issues: string[];
  };
}

export interface ParticipantSingleOverview {
  participationId: string;
  campaignId: string;
  campaignName: string;
  status: string;
  currency: string;
  joinedAt: string;
  signedAt: string | null;
  paidAt: string | null;
  params: {
    costPrice: number;
    retailPrice: number;
    participantShareRate: number;
    retailerShareRate: number;
    cvcFeeRate: number;
    returnAfterDays: number;
    returnBonusRate: number;
    participantSharePerUnit: number;
  };
  goods: {
    bought: number;
    entitled: number;
    picked: number;
    consigned: number;
    sold: number;
    unsold: number;
    unpicked: number;
    returned: number;
    onHand: number;
    byProduct: Array<{ productId: string; sku: string; name: string; units: number }>;
    byStore: Array<{ storeId: string; storeName: string; units: number }>;
  };
  money: {
    paid: number;
    collected: number;
    soldCost: number;
    grossProfit: number;
    profitShare: number;
    returnedValue: number;
    returnedBonus: number;
    returnedShipping: number;
    refunded: number;
    settled: number;
    due: number;
    outstanding: number;
    capitalAtRisk: number;
    holdingValue: number;
  };
  returns: Array<{
    id: string;
    status: string;
    quantity: number;
    refundAmount: number;
    shippingFee: number;
    refundedAt: string | null;
  }>;
  reconciliation: {
    status: 'MATCHED' | 'VARIANCE' | string;
    issues: string[];
    sale: {
      rows: number;
      units: number;
      unitsFromListings: number;
      varianceUnits: number;
      amount: number;
      varianceAmount: number;
    };
    ledger: {
      accountCode: string;
      transactions: number;
      debits: number;
      credits: number;
      balance: number;
      expectedBalance: number;
    };
    payout: {
      records: number;
      completed: number;
      refunded: number;
    };
  };
}

export interface ActiveStoreOption {
  id: string;
  code: string;
  name: string;
  address: string | null;
  province: string | null;
}

export interface MyParticipationGoodsView {
  participationId: string;
  campaignId: string;
  campaignName: string;
  stage: CampaignStageCode;
  status: string;
  splitReady: boolean;
  canPickup: boolean;
  blockedReason: string | null;
  hasPickup: boolean;
  entitlement: Array<{
    productId: string;
    sku?: string;
    name?: string;
    entitled: number;
    handedOut: number;
    remaining: number;
  }>;
  totals: {
    entitled: number;
    handedOut: number;
    remaining: number;
  };
  allocations: Array<{
    id: string;
    kind: 'PICKUP' | 'RESALE' | string;
    status: string;
    allocatedAt: string;
    receivedAt: string | null;
    store: { id: string; name: string };
    lines: Array<{ productId: string; quantity: number }>;
  }>;
  listings: Array<{
    id: string;
    productId: string;
    storeId: string;
    salePrice: number;
    quantityRemaining: number;
    isActive: boolean;
    store: { name: string };
  }>;
}

export interface WalletSummaryResponse {
  userId: string;
  currency: string;
  status: string;
  balance: string;
  held: string;
  available: string;
  ledgerBalance: string;
  reconciled: boolean;
}

export interface WalletTransactionItem {
  id: string;
  createdAt: string;
  side: 'DEBIT' | 'CREDIT';
  direction: 'IN' | 'OUT';
  amount: string;
  note: string | null;
  transaction: {
    id: string;
    type: string;
    status: string;
    refType: string | null;
    refId: string | null;
    note: string | null;
    postedAt: string | null;
  };
}

export interface UserBankAccountItem {
  id: string;
  bankName: string;
  holderName: string;
  accountNoMasked?: string;
  accountNoLast4?: string;
  isDefault?: boolean;
  verifiedAt?: string | null;
}

export interface WithdrawalRecord {
  id: string;
  withdrawalNo: string;
  userId: string;
  status: string;
  amount: string | number;
  currency: string;
  referenceCode: string;
  bankAccount: {
    bankName: string;
    holderName: string;
    accountNoMasked: string;
  } | null;
  approvedAt: string | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  paidAt: string | null;
  transactionRef: string | null;
  confirmedAt: string | null;
  proof: {
    fileObjectId: string;
    available: boolean;
  } | null;
  note: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WithdrawalsListResponse {
  items: WithdrawalRecord[];
  total: number;
  page: number;
  limit: number;
  limits?: {
    minAmount: string;
    dailyLimit: string;
    usedToday: string;
    remainingToday: string;
    currency: string;
  };
}

export interface ReturnEligibilityProductRow {
  productId: string;
  sku: string;
  name: string;
  unitPrice: number;
  entitled: number;
  pickedUp: number;
  unsoldConsigned: number;
  alreadyClaimed: number;
  eligible: number;
}

export interface ReturnRequestSummary {
  id: string;
  campaignId: string;
  campaignName: string;
  participationId: string | null;
  status: string;
  quantity: number;
  reason: string | null;
  goodsValue: number;
  bonusAmount: number;
  shippingFee: number;
  refundAmount: number;
  currency: string;
  receivedAt: string | null;
  eligibleAt: string | null;
  inspectionNote: string | null;
  inspectedAt: string | null;
  decidedAt: string | null;
  refundedAt: string | null;
  cancelReason: string | null;
  payoutId: string | null;
  createdAt: string;
  lines?: Array<{
    productId: string;
    sku: string;
    name: string;
    quantity: number;
    unitPrice: number;
    amount: number;
  }>;
}

export interface ReturnEligibilityResponse {
  participationId: string;
  campaignId: string;
  campaignName: string;
  returnAfterDays: number;
  returnBonusRate: number;
  receivedAt: string | null;
  eligibleAt: string | null;
  windowOpen: boolean;
  daysUntilEligible: number;
  blockedReason: string | null;
  products: ReturnEligibilityProductRow[];
  totals: {
    entitled: number;
    eligible: number;
  };
  estimate: ReturnMoney | null;
  requests: ReturnRequestSummary[];
}

export interface ParticipantSettlementResponse {
  participationId: string;
  campaignId: string;
  campaignName: string;
  ownerName: string;
  currency: string;
  periodStart: string | null;
  periodEnd: string | null;
  totals: {
    currency: string;
    paid: number;
    collected: number;
    soldCost: number;
    soldShare: number;
    grossProfit: number;
    profitShare: number;
    returnedValue: number;
    returnedBonus: number;
    returnedShipping: number;
    refunded: number;
    paidOut: number;
    settled: number;
    due: number;
    outstanding: number;
  };
  reconciliation: {
    status: 'MATCHED' | 'VARIANCE' | string;
    issues: string[];
  };
  lines: Array<{
    at: string | null;
    type: string;
    refId: string;
    label: string;
    units: number;
    amount: number;
    direction: 'in' | 'out' | 'move';
  }>;
  csv?: string;
}

export interface MarketIntelligenceResponse {
  report: 'intelligence';
  disclaimer: string;
  generatedAt: string;
  period: { from: string; to: string; days: number };
  filters: { sku: string | null };
  hasData: boolean;
  emptyState: { code: string; message: string } | null;
  totals: {
    unitsSold: number;
    revenue: string;
    sales: number;
    skuCount: number;
    storeCount: number;
    regionCount: number;
    dailyVelocity: number;
    trend: 'UP' | 'DOWN' | 'FLAT' | null;
  } | null;
  bySku: Array<{
    productId: string;
    sku: string;
    name: string;
    unitsSold: number;
    revenue: string;
    sales: number;
    dailyVelocity: number;
    storeCount: number;
    regionCount: number;
  }>;
  byRegion: Array<{
    region: string;
    unitsSold: number;
    revenue: string;
    sales: number;
    dailyVelocity: number;
    storeCount: number;
  }>;
  byStore: Array<{
    storeId: string;
    storeName: string;
    region: string;
    unitsSold: number;
    revenue: string;
    sales: number;
    dailyVelocity: number;
  }>;
}

export interface HubReportPayload {
  report: string;
  title: string;
  period: { from: string; to: string };
  generatedAt: string;
  currency: string;
  summary: Array<{ key: string; label: string; value: string | number | null }>;
  sections: Array<{
    key: string;
    title: string;
    columns: Array<{ key: string; label: string }>;
    rows: Array<Record<string, string | number | null>>;
  }>;
}

export interface ReportExportItem {
  id: string;
  reportType: string;
  format: 'xlsx' | 'pdf' | string;
  status: string;
  fileName: string;
  downloadUrl: string | null;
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

export const participantApi = {
  // F30 — Campaigns list
  listCampaigns(
    params?: {
      page?: number;
      limit?: number;
      status?: 'ACTIVE' | 'CLOSED' | 'OPEN' | 'FULL' | 'EXPIRED';
      sort?: 'deadline_asc' | 'created_desc' | 'progress_desc' | 'min_entry_asc';
    },
    signal?: AbortSignal,
  ) {
    const qs = buildQuery({
      page: params?.page,
      limit: params?.limit,
      status: params?.status,
      sort: params?.sort,
    });
    return apiRequest<{ items: CampaignCardItem[]; page: number; limit: number; total: number }>(
      `/api/v1/campaigns${qs}`,
      { skipAuth: true, signal },
    );
  },

  // F31 — Campaign detail & timeline
  getCampaign(campaignId: string, signal?: AbortSignal) {
    return apiRequest<CampaignDetailPublic>(`/api/v1/campaigns/${encodeURIComponent(campaignId)}`, {
      skipAuth: true,
      signal,
    });
  },

  getCampaignTimeline(campaignId: string, signal?: AbortSignal) {
    return apiRequest<CampaignTimelineResponse>(
      `/api/v1/campaigns/${encodeURIComponent(campaignId)}/timeline`,
      { skipAuth: true, signal },
    );
  },

  downloadCampaignReportFile(campaignId: string, fileId: string, signal?: AbortSignal) {
    return apiRequest<{ url: string; expiresIn?: number }>(
      `/api/v1/campaigns/${encodeURIComponent(campaignId)}/reports/${encodeURIComponent(fileId)}/download`,
      { signal },
    );
  },

  // F32 — Quote, Join, Sign, Pay, Upload Proof
  quoteCampaign(campaignId: string, amount: string | number, signal?: AbortSignal) {
    return apiRequest<CampaignQuoteResponse>(
      `/api/v1/campaigns/${encodeURIComponent(campaignId)}/quote`,
      {
        method: 'POST',
        body: { amount },
        skipAuth: true,
        signal,
      },
    );
  },

  joinCampaign(
    campaignId: string,
    payload: { amount: string | number; note?: string },
    idempotencyKey?: string,
  ) {
    return apiRequest<JoinCampaignResponse>(
      `/api/v1/campaigns/${encodeURIComponent(campaignId)}/participations`,
      {
        method: 'POST',
        body: payload,
        idempotent: idempotencyKey ?? true,
      },
    );
  },

  listMyParticipations(params?: { status?: string; campaignId?: string }, signal?: AbortSignal) {
    const qs = buildQuery({ status: params?.status, campaignId: params?.campaignId });
    return apiRequest<{
      items: Array<{
        id: string;
        campaignId: string;
        unitsBought: number;
        amountPaid: string | number;
        amountPayable: string;
        currency: string;
        status: string;
      }>;
      total: number;
    }>(`/api/v1/participations${qs}`, { signal });
  },

  getParticipation(participationId: string, signal?: AbortSignal) {
    return apiRequest<ParticipationDetailResponse>(
      `/api/v1/participations/${encodeURIComponent(participationId)}`,
      { signal },
    );
  },

  getParticipationContractPreview(participationId: string, signal?: AbortSignal) {
    return apiRequest<ParticipationContractPreview>(
      `/api/v1/participations/${encodeURIComponent(participationId)}/contract`,
      { signal },
    );
  },

  signParticipationSimulated(
    participationId: string,
    method: 'OTP' | 'E_SIGN' | 'WET_INK' | 'MANUAL' = 'MANUAL',
  ) {
    return apiRequest<{
      participationId: string;
      status: string;
      contractId: string;
      contractNo: string;
      payDueAt: string;
    }>(`/api/v1/participations/${encodeURIComponent(participationId)}/sign`, {
      method: 'POST',
      body: { method },
      idempotent: true,
    });
  },

  prepareParticipationContract(participationId: string) {
    return apiRequest<PreparedContractDetail>(
      `/api/v1/contracts/owner/participation/${encodeURIComponent(participationId)}`,
      { method: 'POST' },
    );
  },

  getContractSignUrl(contractId: string) {
    return apiRequest<{ driver: string; url?: string; instruction?: string }>(
      `/api/v1/contracts/${encodeURIComponent(contractId)}/sign-url`,
    );
  },

  getContractDocumentUrl(contractId: string) {
    return apiRequest<{ url: string }>(
      `/api/v1/contracts/${encodeURIComponent(contractId)}/document`,
    );
  },

  uploadSignedContractPdf(contractId: string, fileId: string) {
    return apiRequest<PreparedContractDetail>(
      `/api/v1/contracts/${encodeURIComponent(contractId)}/signed-file`,
      {
        method: 'POST',
        body: { fileId },
      },
    );
  },

  requestParticipationPayment(participationId: string, note?: string) {
    return apiRequest<{
      participationId: string;
      payment: ParticipationPaymentView;
      reused: boolean;
    }>(`/api/v1/participations/${encodeURIComponent(participationId)}/pay`, {
      method: 'POST',
      body: { note },
      idempotent: true,
    });
  },

  getPaymentQr(paymentId: string, signal?: AbortSignal) {
    return apiRequest<{ vietQr?: { payload: string }; payload?: string }>(
      `/api/v1/payments/${encodeURIComponent(paymentId)}/qr?format=json`,
      { signal },
    );
  },

  submitParticipationProof(
    participationId: string,
    payload: {
      fileObjectId: string;
      amount: number;
      transferredAt: string;
      senderBank: string;
      transactionRef: string;
      note?: string;
    },
  ) {
    return apiRequest<{ participationId: string; payment: ParticipationPaymentView }>(
      `/api/v1/participations/${encodeURIComponent(participationId)}/proof`,
      {
        method: 'POST',
        body: payload,
        idempotent: true,
      },
    );
  },

  cancelParticipation(participationId: string, reason?: string) {
    return apiRequest<{ participationId: string; status: string }>(
      `/api/v1/participations/${encodeURIComponent(participationId)}/cancel`,
      {
        method: 'POST',
        body: { reason },
        idempotent: true,
      },
    );
  },

  // F33 — My Container & Overviews
  listMyContainerOverviews(
    params?: { page?: number; limit?: number; status?: string },
    signal?: AbortSignal,
  ) {
    const qs = buildQuery({
      page: params?.page,
      limit: params?.limit,
      status: params?.status,
    });
    return apiRequest<{
      items: ParticipantOverviewRow[];
      total: number;
      page: number;
      limit: number;
    }>(`/api/v1/me/participations${qs}`, { signal });
  },

  getParticipationOverview(participationId: string, signal?: AbortSignal) {
    return apiRequest<ParticipantSingleOverview>(
      `/api/v1/me/participations/${encodeURIComponent(participationId)}/overview`,
      { signal },
    );
  },

  // F34 — Goods Pickup & Consignment
  listActiveStores(signal?: AbortSignal) {
    return apiRequest<{ items: ActiveStoreOption[] }>('/api/v1/me/participations/stores', {
      signal,
    });
  },

  getMyGoods(participationId: string, signal?: AbortSignal) {
    return apiRequest<MyParticipationGoodsView>(
      `/api/v1/me/participations/${encodeURIComponent(participationId)}/goods`,
      { signal },
    );
  },

  pickupGoods(
    participationId: string,
    payload: { storeId: string; scheduledAt?: string; note?: string },
  ) {
    return apiRequest<{
      allocationId: string;
      storeId: string;
      storeName: string;
      items: number;
      status: string;
    }>(`/api/v1/me/participations/${encodeURIComponent(participationId)}/pickup`, {
      method: 'POST',
      body: payload,
      idempotent: true,
    });
  },

  sendGoodsToResale(
    participationId: string,
    payload: {
      storeId: string;
      title?: string;
      items?: Array<{ productId: string; quantity: number }>;
    },
  ) {
    return apiRequest<{
      allocationId: string;
      storeId: string;
      storeName: string;
      items: number;
    }>(`/api/v1/me/participations/${encodeURIComponent(participationId)}/send-to-resale`, {
      method: 'POST',
      body: payload,
      idempotent: true,
    });
  },

  // F35 — Wallet & Withdrawals
  getWallet(signal?: AbortSignal) {
    return apiRequest<WalletSummaryResponse>('/api/v1/me/wallet', { signal });
  },

  listWalletTransactions(
    params?: { page?: number; limit?: number; from?: string; to?: string },
    signal?: AbortSignal,
  ) {
    const qs = buildQuery({
      page: params?.page,
      limit: params?.limit,
      from: params?.from,
      to: params?.to,
    });
    return apiRequest<{
      items: WalletTransactionItem[];
      total: number;
      page: number;
      limit: number;
    }>(`/api/v1/me/wallet/transactions${qs}`, { signal });
  },

  downloadWalletStatement(params: { format: 'csv' | 'pdf'; from?: string; to?: string }) {
    const qs = buildQuery({ format: params.format, from: params.from, to: params.to });
    return apiDownloadBlob(`/api/v1/me/wallet/statement${qs}`);
  },

  listMyBankAccounts(signal?: AbortSignal) {
    return apiRequest<UserBankAccountItem[] | { items: UserBankAccountItem[] }>(
      '/api/v1/me/bank-accounts',
      { signal },
    );
  },

  listWithdrawals(
    params?: { page?: number; limit?: number; status?: string },
    signal?: AbortSignal,
  ) {
    const qs = buildQuery({
      page: params?.page,
      limit: params?.limit,
      status: params?.status,
    });
    return apiRequest<WithdrawalsListResponse>(`/api/v1/me/withdrawals${qs}`, { signal });
  },

  createWithdrawal(payload: { amount: number; bankAccountId: string; note?: string }) {
    return apiRequest<WithdrawalRecord>('/api/v1/me/withdrawals', {
      method: 'POST',
      body: payload,
      idempotent: true,
    });
  },

  getWithdrawalProofUrl(withdrawalId: string) {
    return apiRequest<{ url: string; expiresIn: number }>(
      `/api/v1/me/withdrawals/${encodeURIComponent(withdrawalId)}/proof`,
    );
  },

  confirmWithdrawalReceived(withdrawalId: string, note?: string) {
    return apiRequest<WithdrawalRecord>(
      `/api/v1/me/withdrawals/${encodeURIComponent(withdrawalId)}/confirm-received`,
      {
        method: 'POST',
        body: { note },
      },
    );
  },

  cancelWithdrawal(withdrawalId: string, reason?: string) {
    return apiRequest<WithdrawalRecord>(
      `/api/v1/me/withdrawals/${encodeURIComponent(withdrawalId)}/cancel`,
      {
        method: 'POST',
        body: { reason },
      },
    );
  },

  // F36 — 45-Day Returns
  getReturnEligibility(participationId: string, signal?: AbortSignal) {
    return apiRequest<ReturnEligibilityResponse>(
      `/api/v1/me/participations/${encodeURIComponent(participationId)}/return-eligibility`,
      { signal },
    );
  },

  createReturnRequest(
    participationId: string,
    payload: {
      items?: Array<{ productId: string; quantity: number }>;
      reason?: string;
    },
  ) {
    return apiRequest<ReturnRequestSummary>(
      `/api/v1/me/participations/${encodeURIComponent(participationId)}/returns`,
      {
        method: 'POST',
        body: payload,
        idempotent: true,
      },
    );
  },

  listMyReturns(params?: { status?: string; page?: number; limit?: number }, signal?: AbortSignal) {
    const qs = buildQuery({
      status: params?.status,
      page: params?.page,
      limit: params?.limit,
    });
    return apiRequest<{ items: ReturnRequestSummary[]; total: number }>(`/api/v1/me/returns${qs}`, {
      signal,
    });
  },

  getReturnProofUrl(returnId: string) {
    return apiRequest<{ url: string; expiresIn: number }>(
      `/api/v1/me/returns/${encodeURIComponent(returnId)}/proof`,
    );
  },

  cancelReturnRequest(returnId: string, reason?: string) {
    return apiRequest<ReturnRequestSummary>(
      `/api/v1/me/returns/${encodeURIComponent(returnId)}/cancel`,
      {
        method: 'POST',
        body: { reason },
        idempotent: true,
      },
    );
  },

  // F37 — Settlements & Market Intelligence
  getParticipationSettlement(
    participationId: string,
    params?: { format?: 'json' | 'csv'; from?: string; to?: string },
    signal?: AbortSignal,
  ) {
    const qs = buildQuery({
      format: params?.format ?? 'json',
      from: params?.from,
      to: params?.to,
    });
    return apiRequest<ParticipantSettlementResponse>(
      `/api/v1/me/participations/${encodeURIComponent(participationId)}/settlement${qs}`,
      { signal },
    );
  },

  getMarketIntelligence(
    params?: { sku?: string; from?: string; to?: string },
    signal?: AbortSignal,
  ) {
    const qs = buildQuery({ sku: params?.sku, from: params?.from, to: params?.to });
    return apiRequest<MarketIntelligenceResponse>(`/api/v1/reports/intelligence${qs}`, {
      signal,
    });
  },

  // Participant Role Reports (`buyer` key in ReportHubService)
  getParticipantReport(params?: { from?: string; to?: string }, signal?: AbortSignal) {
    const qs = buildQuery({ from: params?.from, to: params?.to });
    return apiRequest<HubReportPayload>(`/api/v1/reports/buyer${qs}`, { signal });
  },

  listReportExports(signal?: AbortSignal) {
    return apiRequest<ReportExportItem[] | { items: ReportExportItem[] }>(
      '/api/v1/reports/exports',
      { signal },
    );
  },

  createParticipantReportExport(payload: { format: 'xlsx' | 'pdf'; from?: string; to?: string }) {
    return apiRequest<ReportExportItem>('/api/v1/reports/buyer/export', {
      method: 'POST',
      body: payload,
    });
  },
};
