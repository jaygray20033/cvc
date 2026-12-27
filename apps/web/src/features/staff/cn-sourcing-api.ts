import type { CnProgress } from '@cvc/shared';
import type { CnManualReview } from '@cvc/shared';
import type { CnFulfillment, CnFulfillmentDraft } from '@cvc/shared';
import type { CnPaymentDraft, CnPreliminaryPayment, CnProduct } from '@cvc/shared';
import type { CN_COMPANY_TYPES, CnCompanyFile } from '@cvc/shared';
import type {
  CnIndustrialClusterEntry,
  CnQuoteSource,
  CnSourcingChannel,
  CnSourcingTeamDefinition,
  CnTeamCode,
  NormalizedBilingualSpec,
  SourcingIncotermsCode,
  SpecMatchStatusCode,
  TieredCnyPrice,
} from '@cvc/shared';

import { apiRequest } from '@/lib/api-client';

export type CnQueueStageFilter =
  'DUE_SOON' | 'CLARIFICATION' | 'ALL' | 'PENDING_ACCEPT' | 'IN_PROGRESS' | 'COMPLETED';

export interface CnSourcingSlaView {
  completedAt?: string | null;
  slaDueAt: string;
  isPaused: boolean;
  remainingMs: number;
  isWarning: boolean;
  isBreached: boolean;
}

export interface CnSourcingQueueItem {
  id: string;
  requestId: string;
  requestNo: string;
  teamCode: CnTeamCode | string;
  taskKind: 'FULL_SOURCING' | 'REQUOTE_FAST_TRACK' | string;
  stage: 'PENDING_ACCEPT' | 'IN_PROGRESS' | 'COMPLETED';
  intakeStatus: string;
  productNameZh: string | null;
  productNameVi: string | null;
  category: {
    id: string;
    name: string;
    slug: string;
    nameZh: string | null;
    nameEn: string | null;
    cnTeamCode: string | null;
  } | null;
  quantity: number | null;
  quantityUndetermined: boolean;
  unit: string;
  dispatchedAt: string;
  acceptedByCnUserId: string | null;
  acceptedAt: string | null;
  completedAt: string | null;
  sourcingChannelsUsed: CnSourcingChannel[];
  submittedQuoteCount: number;
  clarificationCount: number;
  sla: CnSourcingSlaView;
}

export interface CnSourcingQueueResponse {
  viewerContext: {
    userId: string;
    sourcingRole: string | null;
    assignedTeams: CnTeamCode[];
    isLeadOrAdmin: boolean;
  };
  kpis: {
    dueSoonCount: number;
    pendingAcceptCount: number;
    inProgressCount: number;
    completedCount: number;
    clarificationCount: number;
  };
  teams: CnSourcingTeamDefinition[];
  items: CnSourcingQueueItem[];
  total: number;
  page: number;
  limit: number;
}

export interface OptionDraftState {
  product?: CnProduct;
  linkedUid?: string;
  legalNameEn: string;
  companyType: (typeof CN_COMPANY_TYPES)[number] | '';
  companyAddress: string;
  mainProducts: string;
  companyFiles: CnCompanyFile[];
  uid: string;
  productName: string;
  model: string;
  quoteFileNames: string[];
  mode: 'NEW' | 'EXISTING';
  existingSupplier?: CnWarehouseSupplierOption;
  legalNameZh: string;
  unifiedSocialCreditCode: string;
  province: string;
  city: string;
  industrialCluster: string;
  establishedYear: string;
  factoryScale: string;
  certificationsSummary: string;
  sourceChannel: CnQuoteSource | '';
  sourceNotes: Partial<Record<CnQuoteSource, string>>;
  validUntil: string;
  source1688Url: string;
  websiteUrl: string;
  contactName: string;
  contactPhone: string;
  contactWechat: string;
  businessLicenseFileId: string | null;
  businessLicenseName: string;
  businessCardFileId: string | null;
  businessCardName: string;
  legalVerificationConfirmed: boolean;
  unitPriceCny: string;
  quantityRaw: string;
  unit: string;
  moqRaw: string;
  incoterms: SourcingIncotermsCode;
  taxIncluded: boolean | null;
  leadTimeDaysRaw: string;
  manualReview?: CnManualReview;
  fulfillment?: CnFulfillmentDraft;
  deliveryPlace?: string;
  preliminaryPayment?: CnPaymentDraft;
  warrantyTerms: string;
  reviewB?: string;
  reviewD?: string;
  specMatchStatus: SpecMatchStatusCode;
  specDiffNotes: string;
  tieredPrices: TieredCnyPrice[];
  quoteAttachmentFileIds: string[];
}
type DraftCard = Omit<OptionDraftState, 'contactName' | 'contactPhone'> & {
  supplierContactName: string;
  supplierContactPhone: string;
};
export type CnDraftInput = {
  active: string;
  cards: (Omit<DraftCard, 'existingSupplier'> & { supplierId?: string })[];
};
export interface CnWarehouseSupplierOption {
  legalNameEn?: string | null;
  companyType?: string | null;
  companyAddress?: string | null;
  mainProducts?: string | null;
  establishedYear?: number | null;
  factoryScale?: string | null;
  certificationsSummary?: string | null;
  account: 'linked' | 'external';
  canUseInternal: boolean;
  firstSourceChannel: string | null;
  id: string;
  legalNameZh: string;
  displayNameVi: string | null;
  unifiedSocialCreditCode: string | null;
  province: string | null;
  city: string | null;
  industrialCluster: string | null;
  source1688Url?: string | null;
  websiteUrl?: string | null;
  supplierContactName?: string | null;
  supplierContactPhone?: string | null;
  supplierContactWechat?: string | null;
  businessLicenseFileId?: string | null;
  businessCardFileId?: string | null;
  legalVerificationStatus: 'VERIFIED' | 'PENDING' | 'FLAGGED' | string;
}

export interface CnSourcingTaskDetailResponse {
  viewerContext: {
    userId: string;
    isLeadOrAdmin: boolean;
    isAcceptedByMe: boolean;
    canAccept: boolean;
    canEdit: boolean;
  };
  task: {
    version?: string;
    reviewRevisionId?: string;
    id: string;
    intakeSheetId: string;
    requestId: string;
    requestNo: string;
    teamCode: CnTeamCode | string;
    teamDefinition: CnSourcingTeamDefinition | null;
    taskKind: string;
    reQuoteSuppliers?: CnWarehouseSupplierOption[];
    intakeStatus: string;
    dispatchedAt: string;
    acceptedByCnUserId: string | null;
    acceptedAt: string | null;
    completedAt: string | null;
    sourcingChannelsUsed: CnSourcingChannel[];
    cnResultNotes: string | null;
    draftLocked?: boolean;
    draft?: {
      progress?: CnProgress[];
      conflicts?: Array<{
        uid: string;
        warehouse: boolean;
        duplicate: boolean;
        nameWarning: boolean;
      }>;
      active: string;
      cards: DraftCard[];
    } | null;
    sla: CnSourcingSlaView;
    requirement: {
      targetUnitPrice?: string | null;
      targetCurrency?: 'VND' | 'CNY' | 'USD';
      productNameZh: string | null;
      productNameVi: string | null;
      category: {
        id: string;
        name: string;
        slug: string;
        nameZh: string | null;
        nameEn: string | null;
        cnTeamCode: string | null;
      } | null;
      quantity: number | null;
      quantityUndetermined: boolean;
      unit: string;
      specifications: NormalizedBilingualSpec[];
      technicalNotesForCn: string | null;
      specFilesProvided: boolean;
      referenceLinks: string[];
      awaitingReview?: number;
      attachments: Array<{
        id: string;
        fileObjectId: string;
        kind: string;
        fileName: string;
        declaredMime: string;
        sizeBytes: number;
      }>;
    };
    clarifications: Array<{
      id: string;
      authorSide: 'VN' | 'CN';
      message: string;
      replyToId: string | null;
      resolvedAt: string | null;
      createdAt: string;
    }>;
    submittedQuotes: Array<{
      handoffRevision?: import('@cvc/shared').CnRevisionInfo | null;
      offeredProduct?: (CnProduct & { title: string }) | null;
      model?: string | null;
      discoverySnapshot?: {
        firstSourceChannel: string | null;
        account: 'external' | 'linked';
        searched: CnSourcingChannel[];
      } | null;
      id: string;
      quotedAt: string;
      quantity: number;
      unit: string;
      unitPriceCny: string | null;
      tieredPrices: TieredCnyPrice[];
      moq: number;
      incoterms: SourcingIncotermsCode | string;
      taxIncluded: boolean;
      leadTimeDays: number | null;
      manualReview?: CnManualReview | null;
      fulfillment?: CnFulfillment | null;
      deliveryPlace?: string | null;
      preliminaryPayment?: CnPreliminaryPayment | null;
      warrantyTerms: string | null;
      specMatchStatus: SpecMatchStatusCode | string;
      specDiffNotes: string | null;
      quoteAttachmentFileIds: string[];
      sourceChannel: string | null;
      sourceNote: string | null;
      validUntil: string | null;
      supplier: CnWarehouseSupplierOption;
    }>;
  };
  toolkit: {
    recommendedClusters: CnIndustrialClusterEntry[];
    provincesCount: number;
    suggestedKeywordsZh: string[];
    inquiryTemplate: { zh: string; vi: string };
    internalWarehouseMatches: Array<{
      productId: string;
      nameVi: string;
      nameZh: string | null;
      defaultUnit: string;
      quotes: Array<{
        sourceChannel: string | null;
        id: string;
        quotedAt: string;
        unitPriceCny: string | null;
        quantity: number;
        unit: string;
        moq: number;
        incoterms: string;
        taxIncluded: boolean;
        leadTimeDays: number | null;
        warrantyTerms: string | null;
        supplier: CnWarehouseSupplierOption;
      }>;
    }>;
  };
}

export interface CnSupplierOptionSubmissionPayload {
  product: CnProduct & { title: string };
  model?: string;
  linkedOption?: number;
  legalNameEn?: string;
  companyType?: string;
  companyAddress?: string;
  mainProducts?: string;
  companyFiles?: CnCompanyFile[];
  existingWarehouseSupplierId?: string;
  legalNameZh?: string;
  displayNameVi?: string;
  unifiedSocialCreditCode?: string;
  province?: string;
  city?: string;
  industrialCluster?: string;
  establishedYear?: number;
  factoryScale?: string;
  certificationsSummary?: string;
  source1688Url?: string;
  websiteUrl?: string;
  contactName?: string;
  contactPhone?: string;
  contactWechat?: string;
  businessLicenseFileId?: string | null;
  businessCardFileId?: string | null;
  legalVerificationConfirmed: boolean;
  sourceChannel: CnQuoteSource;
  sourceNote?: string;
  validUntil: string;
  unitPriceCny: string;
  tieredPrices?: TieredCnyPrice[];
  quantity: number;
  unit: string;
  moq: number;
  incoterms: SourcingIncotermsCode;
  taxIncluded: boolean;
  leadTimeDays: number;
  manualReview: CnManualReview;
  fulfillment: CnFulfillment;
  deliveryPlace: string;
  preliminaryPayment: CnPreliminaryPayment;
  warrantyTerms?: string;
  revisionReview?: { revisionId: string; product: true; verification: true };
  specMatchStatus: SpecMatchStatusCode;
  specDiffNotes?: string;
  quoteAttachmentFileIds: string[];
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

export const cnSourcingApi = {
  getDashboardAndQueue: (
    params: {
      teamCode?: string;
      stage?: CnQueueStageFilter;
      mineOnly?: boolean;
      q?: string;
      page?: number;
      limit?: number;
    } = {},
    signal?: AbortSignal,
  ) =>
    apiRequest<CnSourcingQueueResponse>(
      `/api/v1/staff/cn-sourcing${buildQuery({
        teamCode: params.teamCode,
        stage: params.stage,
        mineOnly: params.mineOnly ? 'true' : undefined,
        q: params.q,
        page: params.page,
        limit: params.limit,
      })}`,
      { signal },
    ),

  searchSuppliers: (
    params: {
      identityName?: string;
      identityCode?: string;
      id?: string;
      q?: string;
      province?: string;
      account?: 'linked' | 'external';
    } = {},
    signal?: AbortSignal,
  ) =>
    apiRequest<{ items: CnWarehouseSupplierOption[] }>(
      `/api/v1/staff/cn-sourcing/suppliers${buildQuery({
        identityName: params.identityName,
        identityCode: params.identityCode,
        account: params.account,
        id: params.id,
        q: params.q,
        province: params.province,
        limit: 25,
      })}`,
      { signal },
    ),

  getTaskDetail: (taskId: string, signal?: AbortSignal) =>
    apiRequest<CnSourcingTaskDetailResponse>(
      `/api/v1/staff/cn-sourcing/${encodeURIComponent(taskId)}`,
      { signal },
    ),

  acceptTask: (taskId: string) =>
    apiRequest<CnSourcingTaskDetailResponse>(
      `/api/v1/staff/cn-sourcing/${encodeURIComponent(taskId)}/accept`,
      { method: 'POST', body: {} },
    ),

  askClarification: (taskId: string, body: { message: string; replyToId?: string }) =>
    apiRequest<CnSourcingTaskDetailResponse>(
      `/api/v1/staff/cn-sourcing/${encodeURIComponent(taskId)}/clarifications`,
      { method: 'POST', body },
    ),

  saveProgress: (
    taskId: string,
    body: {
      expectedVersion: string;
      sourcingChannelsUsed?: CnSourcingChannel[];
      cnResultNotes?: string | null;
      draft?: CnDraftInput;
    },
  ) =>
    apiRequest<CnSourcingTaskDetailResponse>(
      `/api/v1/staff/cn-sourcing/${encodeURIComponent(taskId)}/progress`,
      { method: 'PATCH', body },
    ),

  submitResults: (
    taskId: string,
    body: {
      expectedVersion: string;
      sourcingChannelsUsed: CnSourcingChannel[];
      cnResultNotes?: string | null;
      remainingDraft?: CnDraftInput;
      options: CnSupplierOptionSubmissionPayload[];
    },
  ) =>
    apiRequest<CnSourcingTaskDetailResponse>(
      `/api/v1/staff/cn-sourcing/${encodeURIComponent(taskId)}/submit-results`,
      { method: 'POST', body },
    ),
};
