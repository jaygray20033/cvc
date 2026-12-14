import { apiRequest } from '@/lib/api-client';
import { runtimeConfig } from '@/runtime-config';

export interface PublicCategoryItem {
  nameZh?: string | null;
  parentId?: string | null;
  id: string;
  name: string;
  slug: string;
  sortIndex: number;
  productCount: number;
}

export interface PublicProductImage {
  id: string;
  fileObjectId?: string | null;
  s3Key: string | null;
  alt: string | null;
  sortIndex: number;
}

export interface PublicProductSpec {
  key: string;
  value: string;
}

// Strict public product contract (F14 / G5): never carries supplierId or purchase cost.
export interface PublicProductStoreBadge {
  slug: string;
  name: string;
  verifiedBadge: boolean;
}

export interface PublicProductOption {
  label: string;
  values: string[];
}

export interface PublicTranslation {
  vi: Record<string, string>;
  machine: boolean;
  pending: boolean;
  failed: boolean;
}
export interface PublicProductItem {
  translation?: PublicTranslation;
  id: string;
  sku: string;
  name: string;
  spec: string | null;
  moq: number;
  leadTimeDays: number | null;
  category: { id: string; name: string; slug: string } | null;
  store?: PublicProductStoreBadge | null;
  images: PublicProductImage[];
  specs: PublicProductSpec[];
  // H1.4 — detail-page content (optional: older API builds omit them).
  description?: string | null;
  options?: PublicProductOption[];
  packagingInfo?: string | null;
  deliveryInfo?: string | null;
  certificationInfo?: string | null;
  videoUrl?: string | null;
  publishedAt: string | null;
}

export type PublicStoreReportReason =
  'DIRECT_CONTACT' | 'FAKE_INFO' | 'COPYRIGHT' | 'PROHIBITED_GOODS' | 'OTHER';

export interface PublicStoreSummary {
  translation?: PublicTranslation;
  id: string;
  slug: string;
  name: string;
  tagline: string | null;
  logoS3Key: string | null;
  bannerS3Key: string | null;
  // H2 — directory card extras (optional for older API builds).
  introText?: string | null;
  coverS3Key?: string | null;
  coverFileObjectId?: string | null;
  capabilities?: string[];
  previewProducts?: Array<{
    translation?: PublicTranslation;
    sku: string;
    name: string;
    imageS3Key: string | null;
    imageFileObjectId: string | null;
  }>;
  province: string | null;
  country: string;
  establishedYear: number | null;
  factoryScale: string | null;
  moqSummary: string | null;
  leadTimeSummary: string | null;
  industrySummary: string | null;
  verifiedBadge: boolean;
  isSponsored: boolean;
  sponsoredLabel: string | null;
  productCount: number;
  publishedAt: string | null;
}

export interface PublicStoreMediaItem {
  id: string;
  type: 'GALLERY' | 'CERTIFICATE' | 'VIDEO' | string;
  fileObjectId: string | null;
  s3Key: string | null;
  videoUrl: string | null;
  caption: string | null;
  sortOrder: number;
}

export interface PublicCompanyProfileGroup {
  key: string | null;
  title: string;
  fields: Array<{ key: string | null; label: string; value: string }>;
  attachments: Array<{ fileObjectId: string; s3Key: string; mime: string }>;
}

export interface PublicStoreDetail extends PublicStoreSummary {
  description: string | null;
  certificatesSummary: string | null;
  categories: Array<{ id: string; name: string; slug: string; count: number }>;
  media: PublicStoreMediaItem[];
  // H2 — dynamic company profile.
  profileGroups?: PublicCompanyProfileGroup[];
  videoUrl?: string | null;
  tour360Url?: string | null;
}

export interface PublicStoreListResponse {
  items: PublicStoreSummary[];
  total: number;
  page: number;
  limit: number;
}

export interface PublicProductListResponse {
  items: PublicProductItem[];
  page: number;
  limit: number;
  total: number;
}

export interface PublicPartnerBanner {
  id: string;
  partnerType: 'SUPPLIER' | 'SHIPPING' | string;
  name: string;
  logo: { id: string; s3Key: string } | null;
  linkUrl: string | null;
  position: string;
  sortIndex: number;
}

export interface PublicShowroomSlot {
  start: string;
  end: string;
  capacity: number;
  booked: number;
  remaining: number;
  available: boolean;
}

export interface PublicShowroomSlotsResponse {
  date: string;
  timezone: string;
  storeId: string | null;
  slotMinutes: number;
  capacityPerSlot: number;
  openHour: number;
  closeHour: number;
  slots: PublicShowroomSlot[];
}

export interface PublicShowroomVisitResponse {
  id: string;
  status: string;
  scheduledAt: string;
  slotStart: string;
  partySize: number;
  purpose: string | null;
  note: string | null;
}

export interface PublicContactResponse {
  id: string;
  ticketNo: string;
  status: string;
  createdAt: string;
  message: string;
}

function toSearchString(params: Record<string, string | number | undefined>): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && String(value).trim() !== '') {
      sp.set(key, String(value));
    }
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

export function resolvePublicMediaUrl(
  s3Key: string | null | undefined,
  fileObjectId?: string | null,
): string | null {
  if (fileObjectId) {
    const base = runtimeConfig.apiUrl.replace(/\/+$/, '');
    return `${base}/api/v1/files/public/${encodeURIComponent(fileObjectId)}`;
  }
  if (!s3Key) return null;
  if (/^https?:\/\//i.test(s3Key) || s3Key.startsWith('/')) {
    return s3Key;
  }
  return `/public-media/${s3Key.replace(/^\/+/, '')}`;
}

export const publicApi = {
  listProducts(
    query: { q?: string; category?: string; page?: number; limit?: number },
    signal?: AbortSignal,
  ) {
    const qs = toSearchString({
      q: query.q,
      category: query.category,
      page: query.page,
      limit: query.limit,
    });
    return apiRequest<PublicProductListResponse>(`/api/v1/public/products${qs}`, {
      method: 'GET',
      skipAuth: true,
      signal,
    });
  },

  getProductBySku(sku: string, signal?: AbortSignal) {
    return apiRequest<PublicProductItem>(`/api/v1/public/products/${encodeURIComponent(sku)}`, {
      method: 'GET',
      skipAuth: true,
      signal,
    });
  },

  listCategories(signal?: AbortSignal) {
    return apiRequest<PublicCategoryItem[]>('/api/v1/public/categories', {
      method: 'GET',
      skipAuth: true,
      signal,
    });
  },

  listSourcingCases(query?: { page?: number; limit?: number }, signal?: AbortSignal) {
    const qs = toSearchString({ page: query?.page, limit: query?.limit });
    return apiRequest<PublicProductListResponse>(`/api/v1/public/sourcing-cases${qs}`, {
      method: 'GET',
      skipAuth: true,
      signal,
    });
  },

  listPartnerBanners(query?: { partnerType?: string; position?: string }, signal?: AbortSignal) {
    const qs = toSearchString({
      partnerType: query?.partnerType,
      position: query?.position,
    });
    return apiRequest<{ items: PublicPartnerBanner[] }>(`/api/v1/public/partner-banners${qs}`, {
      method: 'GET',
      skipAuth: true,
      signal,
    });
  },

  submitContact(input: {
    name: string;
    email: string;
    phone?: string;
    category?: 'ORDER' | 'PAYMENT' | 'ACCOUNT' | 'SHIPPING' | 'OTHER';
    subject: string;
    message: string;
    website?: string;
  }) {
    return apiRequest<PublicContactResponse>('/api/v1/public/contact', {
      method: 'POST',
      skipAuth: true,
      body: input,
    });
  },

  listShowroomSlots(query: { date?: string; storeId?: string }, signal?: AbortSignal) {
    const qs = toSearchString({ date: query.date, storeId: query.storeId });
    return apiRequest<PublicShowroomSlotsResponse>(`/api/v1/public/showroom/slots${qs}`, {
      method: 'GET',
      skipAuth: true,
      signal,
    });
  },

  bookPublicShowroomVisit(input: {
    contactName: string;
    contactPhone: string;
    contactEmail?: string;
    scheduledAt: string;
    partySize: number;
    purpose: string;
    storeId?: string;
    note?: string;
    website?: string;
  }) {
    return apiRequest<PublicShowroomVisitResponse>('/api/v1/public/showroom/visits', {
      method: 'POST',
      skipAuth: true,
      body: input,
    });
  },

  bookAuthShowroomVisit(input: {
    scheduledAt: string;
    partySize: number;
    purpose: string;
    storeId?: string;
    note?: string;
  }) {
    return apiRequest<PublicShowroomVisitResponse>('/api/v1/showroom/visits', {
      method: 'POST',
      body: input,
    });
  },

  // G5 / G9 — Public Supplier Storefronts
  listStores(
    query: {
      q?: string;
      category?: string;
      province?: string;
      capability?: string;
      page?: number;
      limit?: number;
    },
    signal?: AbortSignal,
  ) {
    const qs = toSearchString({
      q: query.q,
      category: query.category,
      province: query.province,
      capability: query.capability,
      page: query.page,
      limit: query.limit,
    });
    return apiRequest<PublicStoreListResponse>(`/api/v1/public/stores${qs}`, {
      method: 'GET',
      skipAuth: true,
      signal,
    });
  },

  getStoreBySlug(slug: string, signal?: AbortSignal) {
    return apiRequest<PublicStoreDetail>(`/api/v1/public/stores/${encodeURIComponent(slug)}`, {
      method: 'GET',
      skipAuth: true,
      signal,
    });
  },

  listStoreProducts(
    slug: string,
    query: { q?: string; category?: string; page?: number; limit?: number },
    signal?: AbortSignal,
  ) {
    const qs = toSearchString({
      q: query.q,
      category: query.category,
      page: query.page,
      limit: query.limit,
    });
    return apiRequest<PublicProductListResponse>(
      `/api/v1/public/stores/${encodeURIComponent(slug)}/products${qs}`,
      {
        method: 'GET',
        skipAuth: true,
        signal,
      },
    );
  },

  reportStore(
    slug: string,
    input: {
      reason: PublicStoreReportReason;
      details: string;
      reporterEmail?: string;
      website?: string;
    },
  ) {
    return apiRequest<{ id: string; status: string; message: string }>(
      `/api/v1/public/stores/${encodeURIComponent(slug)}/report`,
      {
        method: 'POST',
        skipAuth: true,
        body: input,
      },
    );
  },
};
