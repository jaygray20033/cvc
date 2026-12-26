import type { CnCompanyFile } from '@cvc/shared';

import { apiRequest } from '@/lib/api-client';

export type WarehouseRights = { contacts: boolean; costs: boolean; exportExcel: boolean };
export interface SourcingWarehouseCategory {
  id: string;
  name: string;
  slug: string;
  nameZh: string | null;
  nameEn: string | null;
  cnTeamCode: string | null;
}

export interface SourcingWarehouseLatestQuote {
  id: string;
  quotedAt: string;
  quantity: number;
  unit: string;
  unitPriceCny: string;
  leadTimeDays: number | null;
  supplierId: string;
  supplierNameZh: string;
  supplierNameVi: string | null;
}

export interface SourcingWarehouseProductListItem {
  id: string;
  categoryId: string | null;
  nameVi: string;
  nameZh: string | null;
  defaultUnit: string;
  category: SourcingWarehouseCategory | null;
  imageCount: number;
  supplierCount: number;
  quoteCount: number;
  latestQuote: SourcingWarehouseLatestQuote | null;
  createdAt: string;
  updatedAt: string;
}

export interface SourcingWarehouseProductListResponse {
  items: SourcingWarehouseProductListItem[];
  total: number;
  page: number;
  limit: number;
}

export interface SourcingWarehouseQuote {
  validUntil: string | null;
  currency: 'CNY';
  id: string;
  quotedAt: string;
  quantity: number;
  unit: string;
  unitPriceCny: string;
  tieredPrices: unknown;
  moq: number;
  incoterms: string;
  taxIncluded: boolean;
  leadTimeDays: number | null;
  warrantyTerms: string | null;
  specMatchStatus: string;
  specDiffNotes: string | null;
  quoteAttachmentFileIds: string[];
  sourceChannel: string | null;
  sourceNote: string | null;
}

export interface SourcingWarehouseSupplier {
  firstSourceChannel: string | null;
  identityReviewRequired: boolean;
  id: string;
  legalNameZh: string;
  displayNameVi: string | null;
  unifiedSocialCreditCode: string | null;
  province: string | null;
  city: string | null;
  industrialCluster: string | null;
  source1688Url: string | null;
  websiteUrl: string | null;
  supplierContactName: string | null;
  supplierContactPhone: string | null;
  supplierContactWechat: string | null;
  legalVerificationStatus: 'VERIFIED' | 'PENDING' | 'FLAGGED' | string;
  quoteCount: number;
  latestQuote: SourcingWarehouseQuote;
  quotes: SourcingWarehouseQuote[];
}

export interface SourcingWarehouseHistoryPoint {
  validUntil: string | null;
  currency: 'CNY';
  quoteId: string;
  supplierId: string;
  supplierNameZh: string;
  supplierNameVi: string | null;
  quotedAt: string;
  quantity: number;
  unit: string;
  unitPriceCny: string;
  leadTimeDays: number | null;
  incoterms: string;
  taxIncluded: boolean;
  tieredPrices: unknown;
  sourceChannel: string | null;
  sourceNote: string | null;
}

export interface SourcingWarehouseProductDetailResponse {
  rights: WarehouseRights;
  viewer: { userId: string; canDispatchToCn: boolean };
  product: {
    id: string;
    categoryId: string | null;
    nameVi: string;
    nameZh: string | null;
    category: SourcingWarehouseCategory | null;
    defaultUnit: string;
    specifications: Array<{
      key: string;
      labelVi: string;
      labelZh?: string;
      valueVi: string;
      valueZh?: string;
      unit?: string;
    }>;
    imageFileIds: string[];
    searchKeywords: string | null;
    createdAt: string;
    updatedAt: string;
  };
  summary: {
    supplierCount: number;
    quoteCount: number;
    unitPriceRangeCny: { min: string; max: string } | null;
    latestQuotedAt: string | null;
  };
  suppliers: SourcingWarehouseSupplier[];
  priceHistory: SourcingWarehouseHistoryPoint[];
}

export interface SourcingWarehouseReQuoteResponse {
  productId: string;
  productNameZh: string | null;
  productNameVi: string;
  quantity: number;
  unit: string;
  imageFileIds: string[];
  specificationCount: number;
  dispatchedTaskId: string | null;
  dispatchedTeamCode: string | null;
  generatedAt: string;
  targets: Array<{
    supplierId: string;
    supplierNameZh: string;
    supplierNameVi: string | null;
    contactWechat: string | null;
    source1688Url: string | null;
    lastQuote: SourcingWarehouseQuote;
    messageZh: string;
    messageVi: string;
  }>;
}

function buildQuery(params: Record<string, string | number | undefined>): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') sp.set(key, String(value));
  }
  const query = sp.toString();
  return query ? `?${query}` : '';
}

type DirectoryRow = Pick<
  SourcingWarehouseSupplier,
  | 'id'
  | 'legalNameZh'
  | 'displayNameVi'
  | 'province'
  | 'city'
  | 'industrialCluster'
  | 'firstSourceChannel'
  | 'identityReviewRequired'
  | 'legalVerificationStatus'
  | 'quoteCount'
> & {
  account: 'linked' | 'external';
  latestQuote: null | {
    quotedAt: string;
    unitPriceCny: string;
    unit: string;
    moq: number;
    warehouseProduct: { id: string; nameVi: string; nameZh: string | null };
  };
};
export type SupplierProfile = Omit<SourcingWarehouseSupplier, 'latestQuote' | 'quotes'> & {
  rights: WarehouseRights;
  companyAddress?: string | null;
  legalNameEn?: string | null;
  companyType?: string | null;
  mainProducts?: string | null;
  assessment: string | null;
  library: null | {
    certificates: string | null;
    videoUrl: string | null;
    media: { type: string; videoUrl: string | null; fileId: string | null }[];
    total: number;
    products: {
      sku: string;
      name: string;
      spec: string | null;
      certificationInfo: string | null;
      videoUrl: string | null;
      specs: { key: string; value: string }[];
      images: string[];
      supplierSku: string | null;
    }[];
  };
  canLink: boolean;
  candidate: { name: string; companyId: string; creditCode: string } | null;
  account: 'linked' | 'external';
  establishedYear: number | null;
  factoryScale: string | null;
  certificationsSummary: string | null;
  hasLicense: boolean;
  hasCard: boolean;
  page: number;
  limit: number;
  quotes: Array<
    Pick<
      SourcingWarehouseQuote,
      | 'id'
      | 'quotedAt'
      | 'quantity'
      | 'unit'
      | 'unitPriceCny'
      | 'moq'
      | 'sourceChannel'
      | 'leadTimeDays'
      | 'validUntil'
    > & {
      companyFiles?: CnCompanyFile[] | null;
      quoteAttachmentFileIds: string[];
      warehouseProduct: {
        id: string;
        nameVi: string;
        nameZh: string | null;
        specs: SourcingWarehouseProductDetailResponse['product']['specifications'];
      };
    }
  >;
};
export const sourcingWarehouseApi = {
  linkAccount: (id: string, body: { companyId: string; creditCode: string }) =>
    apiRequest(
      `/api/v1/staff/sourcing-warehouse/suppliers/${encodeURIComponent(id)}/link-account`,
      { method: 'POST', body },
    ),
  supplier: (id: string, page: number, signal?: AbortSignal) =>
    apiRequest<SupplierProfile>(
      `/api/v1/staff/sourcing-warehouse/suppliers/${encodeURIComponent(id)}?page=${page}&limit=10`,
      { signal },
    ),
  document: (id: string, kind: 'license' | 'card') =>
    apiRequest<{ url: string }>(
      `/api/v1/staff/sourcing-warehouse/suppliers/${encodeURIComponent(id)}/documents/${kind}`,
    ),
  suppliers: (params: Record<string, string | number>, signal?: AbortSignal) =>
    apiRequest<{
      rights: WarehouseRights;
      items: DirectoryRow[];
      total: number;
      page: number;
      limit: number;
    }>(`/api/v1/staff/sourcing-warehouse/suppliers${buildQuery(params)}`, { signal }),
  searchProducts: (
    params: {
      q?: string;
      categoryId?: string;
      page?: number;
      limit?: number;
      review?: boolean;
    } = {},
    signal?: AbortSignal,
  ) =>
    apiRequest<SourcingWarehouseProductListResponse>(
      `/api/v1/staff/sourcing-warehouse${buildQuery({
        q: params.q,
        review: params.review ? 'true' : undefined,
        categoryId: params.categoryId,
        page: params.page,
        limit: params.limit,
      })}`,
      { signal },
    ),

  getProduct: (productId: string, signal?: AbortSignal) =>
    apiRequest<SourcingWarehouseProductDetailResponse>(
      `/api/v1/staff/sourcing-warehouse/${encodeURIComponent(productId)}`,
      { signal },
    ),

  reQuote: (body: {
    productId: string;
    quantity: number;
    unit?: string;
    supplierIds: string[];
    requestId?: string;
    dispatchToCn: boolean;
    note?: string;
  }) =>
    apiRequest<SourcingWarehouseReQuoteResponse>('/api/v1/staff/sourcing-warehouse/re-quote', {
      method: 'POST',
      body,
    }),
};
