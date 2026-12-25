import type {
  CnSourcingTeamDefinition,
  CnTeamCode,
  IntakeChecklistState,
  NormalizedBilingualSpec,
  SourcingIntakeStatusCode,
} from '@cvc/shared';

import { apiRequest } from '@/lib/api-client';

export type VnIntakeSlaFilter =
  'ALL' | 'UNCLAIMED' | 'IN_REVIEW' | 'WAITING_CUSTOMER' | 'WARNING_12H' | 'BREACHED' | 'CN_QUOTED';

export type SourcingContactChannelCode = 'PHONE' | 'ZALO' | 'EMAIL' | 'WEB_CHAT';

export interface VnIntakeStaffOption {
  id: string;
  email: string;
  displayName: string | null;
  sourcingRole: string | null;
  activeSheetCount: number;
}

export interface VnIntakeCategoryOption {
  id: string;
  parentId: string | null;
  name: string;
  slug: string;
  nameZh: string | null;
  nameEn: string | null;
  cnTeamCode: string | null;
}

export interface VnIntakeSlaView {
  completedAt?: string | null;
  slaDueAt: string;
  slaPausedAt?: string | null;
  slaPausedTotalMs?: number;
  isPaused: boolean;
  remainingMs: number;
  isWarning: boolean;
  isBreached: boolean;
}

export interface VnIntakeQueueItem {
  rfqStatus?: string;
  id: string;
  requestId: string;
  requestNo: string;
  status: SourcingIntakeStatusCode;
  productDisplayVi: string;
  productDisplayZh: string | null;
  customerProductOriginal: string;
  categoryUnknownByCustomer: boolean;
  confirmedCategory: {
    id: string;
    name: string;
    nameZh: string | null;
    cnTeamCode: string | null;
  } | null;
  targetCnTeamCode: CnTeamCode | string | null;
  quantity: number | null;
  quantityUndetermined: boolean;
  unit: string;
  customerDisplayName: string | null;
  customerEntityType: 'INDIVIDUAL' | 'BUSINESS' | string;
  preferredReplyChannels: string[];
  claimedBy: {
    id: string;
    email: string;
    displayName: string | null;
  } | null;
  claimedAt: string | null;
  checklistCheckedCount: number;
  checklistComplete: boolean;
  sla: VnIntakeSlaView;
  createdAt: string;
  dispatchedToCnAt: string | null;
}

export interface VnIntakeDashboardResponse {
  viewerContext: {
    userId: string;
    platformRole: string;
    sourcingRole: string | null;
    isLeadOrAdmin: boolean;
  };
  kpis: {
    unclaimedNewCount: number;
    inReviewCount: number;
    waitingCustomerCount: number;
    warningUnder12hCount: number;
    breachedOver48hCount: number;
    cnQuotedReadyCount: number;
  };
  items: VnIntakeQueueItem[];
  total: number;
  page: number;
  limit: number;
}

export interface WarehouseQuoteSuggestionItem {
  productId: string;
  nameVi: string;
  nameZh: string | null;
  defaultUnit: string;
  category: {
    id: string;
    name: string;
    nameZh: string | null;
    cnTeamCode: string | null;
  } | null;
  canonicalSpecs: unknown;
  recentQuotes: Array<{
    quoteId: string;
    quotedAt: string;
    unitPriceCny: string;
    quantity: number;
    unit: string;
    moq: number;
    incoterms: string;
    taxIncluded: boolean;
    leadTimeDays: number | null;
    specMatchStatus: string;
    supplier: {
      id: string;
      legalNameZh: string;
      displayNameVi: string | null;
      province: string | null;
      city: string | null;
      industrialCluster: string | null;
      legalVerificationStatus: string;
    };
  }>;
}

export interface RfqTranslation {
  normalizedProductNameZh?: string;
  normalizedSpecs: NormalizedBilingualSpec[];
  internalNotesForCn: string | null;
  partial: boolean;
}
export interface BilingualHandoffSheetView {
  documentCode: string;
  requestId: string;
  requestNo: string;
  targetCnTeam: {
    code: string;
    nameVi: string;
    nameZh: string;
  } | null;
  productNameVi: string | null;
  productNameZh: string | null;
  category: {
    id: string;
    nameVi: string;
    nameZh: string | null;
  } | null;
  quantity: number | null;
  quantityUndetermined: boolean;
  unit: string | null;
  specifications: NormalizedBilingualSpec[];
  technicalNotesForCn: string | null;
  referenceLinks: string[];
  attachments: Array<{
    id: string;
    fileObjectId: string;
    kind: string;
    declaredMime: string;
    sizeBytes: number;
  }>;
  slaDueAt: string;
  dispatchedToCnAt: string | null;
  customerPiiStripped: boolean;
}

export interface VnIntakeDetailResponse {
  viewerContext: {
    userId: string;
    isLeadOrAdmin: boolean;
    isClaimedByMe: boolean;
    canClaim: boolean;
    canEdit: boolean;
    canReassign: boolean;
  };
  customerOriginal: {
    requestId: string;
    requestNo: string;
    workflow: string;
    rfqStatus: string;
    roomAccessDenied?: boolean;
    dealRoomId?: string | null;
    orderCurrency?: string | null;
    createdAt: string;
    productName: string;
    title: string;
    content: string | null;
    category: {
      id: string;
      name: string;
      slug: string;
      nameZh: string | null;
      cnTeamCode: string | null;
    } | null;
    categoryUnknownByCustomer: boolean;
    categoryBreadcrumbSnapshot: string | null;
    specFilesProvided: boolean;
    structuredSpecs: Array<{ label?: string; name?: string; value?: string; unit?: string }>;
    additionalRequirements: string | null;
    referenceLinks: string[];
    attachments: Array<{
      id: string;
      fileObjectId: string;
      kind: 'SPEC_DOCUMENT' | 'MEDIA' | 'OTHER' | string;
      sortIndex: number;
      approvedForCn?: boolean;
      reviewTaskId?: string | null;
      fileName: string;
      declaredMime: string;
      sizeBytes: number;
    }>;
    quantity: number | null;
    quantityUndetermined: boolean;
    quantityUnit: string;
    targetUnitPrice: string | null;
    targetCurrency: 'VND' | 'CNY' | 'USD' | string;
    market: string | null;
    expiresAt: string | null;
    customerEntityType: 'INDIVIDUAL' | 'BUSINESS' | string;
    companyName: string | null;
    contactFullName: string | null;
    contactPhone: string | null;
    contactZalo: string | null;
    contactEmail: string | null;
    preferredReplyChannels: string[];
    customerOriginalPayload: unknown;
  };
  intakeSheet: {
    version?: string;
    id: string;
    requestId: string;
    status: SourcingIntakeStatusCode;
    claimedBy: {
      id: string;
      email: string;
      displayName: string | null;
    } | null;
    claimedAt: string | null;
    sla: VnIntakeSlaView;
    normalizedProductNameVi: string | null;
    normalizedProductNameZh: string | null;
    confirmedCategoryId: string | null;
    confirmedCategory: {
      id: string;
      name: string;
      slug?: string;
      nameZh: string | null;
      cnTeamCode: string | null;
    } | null;
    targetCnTeamCode: CnTeamCode | string | null;
    normalizedSpecs: NormalizedBilingualSpec[];
    normalizedQuantity: number | null;
    normalizedUnit: string | null;
    internalNotesForCn: string | null;
    checklistState: IntakeChecklistState;
    checklistComplete: boolean;
    dispatchedToCnAt: string | null;
    proposalsPublishedAt: string | null;
    contactLogs: Array<{
      id: string;
      channel: SourcingContactChannelCode;
      summary: string;
      contactedAt: string;
      replyAt?: string | null;
      slaAction?: string | null;
      staff: {
        id: string;
        email: string;
        displayName: string | null;
      };
    }>;
    cnTasks: Array<{
      id: string;
      teamCode: string;
      taskKind: string;
      dispatchedAt: string;
      acceptedAt: string | null;
      completedAt: string | null;
      clarifications: Array<{
        id: string;
        authorSide: 'VN' | 'CN';
        message: string;
        createdAt: string;
      }>;
    }>;
  };
  warehouseSuggestions: WarehouseQuoteSuggestionItem[];
  bilingualHandoffPreview: BilingualHandoffSheetView;
}

function buildQuery(params: Record<string, string | number | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') {
      sp.set(k, String(v));
    }
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export const vnIntakeApi = {
  getDashboardAndQueue: (
    params: {
      status?: string;
      slaFilter?: VnIntakeSlaFilter;
      teamCode?: string;
      claimedBy?: string;
      q?: string;
      page?: number;
      limit?: number;
    } = {},
    signal?: AbortSignal,
  ) =>
    apiRequest<VnIntakeDashboardResponse>(
      `/api/v1/staff/vn-intake${buildQuery({
        status: params.status,
        slaFilter: params.slaFilter,
        teamCode: params.teamCode,
        claimedBy: params.claimedBy,
        q: params.q,
        page: params.page,
        limit: params.limit,
      })}`,
      { signal },
    ),

  listCategoriesAndTeams: (signal?: AbortSignal) =>
    apiRequest<{
      categories: VnIntakeCategoryOption[];
      cnTeams: CnSourcingTeamDefinition[];
    }>('/api/v1/staff/vn-intake/categories', { signal }),

  listStaff: (signal?: AbortSignal) =>
    apiRequest<{ items: VnIntakeStaffOption[] }>('/api/v1/staff/vn-intake/staff', { signal }),

  getSheetDetail: (requestId: string, signal?: AbortSignal) =>
    apiRequest<VnIntakeDetailResponse>(`/api/v1/staff/vn-intake/${encodeURIComponent(requestId)}`, {
      signal,
    }),

  claimSheet: (requestId: string) =>
    apiRequest<VnIntakeDetailResponse>(
      `/api/v1/staff/vn-intake/${encodeURIComponent(requestId)}/claim`,
      { method: 'POST', body: {} },
    ),

  reassignSheet: (requestId: string, body: { assigneeUserId: string; note?: string }) =>
    apiRequest<VnIntakeDetailResponse>(
      `/api/v1/staff/vn-intake/${encodeURIComponent(requestId)}/assign`,
      { method: 'POST', body },
    ),

  updateSheet: (
    requestId: string,
    body: {
      expectedVersion: string;
      normalizedProductNameVi?: string | null;
      normalizedProductNameZh?: string | null;
      confirmedCategoryId?: string | null;
      targetCnTeamCode?: CnTeamCode | null;
      normalizedSpecs?: NormalizedBilingualSpec[];
      normalizedQuantity?: number | null;
      normalizedUnit?: string | null;
      internalNotesForCn?: string | null;
      checklistState?: IntakeChecklistState;
      status?: 'IN_REVIEW' | 'WAITING_CUSTOMER_INFO' | 'READY_FOR_CN';
    },
  ) =>
    apiRequest<VnIntakeDetailResponse>(`/api/v1/staff/vn-intake/${encodeURIComponent(requestId)}`, {
      method: 'PATCH',
      body,
    }),

  addContactLog: (
    requestId: string,
    body: {
      channel: SourcingContactChannelCode;
      summary: string;
      expectedVersion: string;
      replyAt?: string;
      markWaitingCustomerInfo?: boolean;
      resumeInReview?: boolean;
    },
  ) =>
    apiRequest<VnIntakeDetailResponse>(
      `/api/v1/staff/vn-intake/${encodeURIComponent(requestId)}/contact-logs`,
      { method: 'POST', body },
    ),

  dispatchToCn: (
    requestId: string,
    body: {
      expectedVersion: string;
      targetCnTeamCode?: CnTeamCode;
      taskKind?: 'FULL_SOURCING' | 'REQUOTE_FAST_TRACK';
      internalNotesForCn?: string | null;
    },
  ) =>
    apiRequest<{
      detail: VnIntakeDetailResponse;
      dispatchedTask: unknown;
      bilingualHandoffSheet: BilingualHandoffSheetView;
    }>(`/api/v1/staff/vn-intake/${encodeURIComponent(requestId)}/dispatch-cn`, {
      method: 'POST',
      body,
    }),
};
