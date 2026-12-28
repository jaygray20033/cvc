import { apiRequest, uploadToPresignedUrl } from '@/lib/api-client';
import { normalizeUploadImage } from '@/lib/files-upload';

export type OrgType = 'PERSONAL' | 'BUSINESS_HOUSEHOLD' | 'COMPANY';

export interface ProfileRecord {
  userId?: string;
  orgType: OrgType;
  displayName: string;
  taxId?: string | null;
  businessRegNo?: string | null;
  representativeName?: string | null;
  address?: string | null;
}

export interface AddressRecord {
  id: string;
  label?: string | null;
  receiverName: string;
  phone: string;
  city: string;
  district: string;
  ward: string;
  line: string;
  isDefault: boolean;
}

export interface BankAccountRecord {
  id: string;
  bankName: string;
  holderName: string;
  accountNoLast4: string;
  isDefault: boolean;
}

export type KycDocType = 'CCCD_FRONT' | 'CCCD_BACK' | 'PORTRAIT' | 'BUSINESS_REG' | 'AUTHORIZATION';

export interface KycDocumentRecord {
  id: string;
  type: KycDocType;
  mime: string;
  sizeBytes: number;
  createdAt: string;
}

export interface KycSubmissionRecord {
  id: string;
  status: 'PENDING' | 'NEED_MORE' | 'APPROVED' | 'REJECTED';
  reviewNote?: string | null;
  reason?: string | null;
  submittedAt?: string;
  createdAt: string;
  documents: KycDocumentRecord[];
}

export interface KycSlaInfo {
  slaHours: number;
  provider?: string;
  manualReviewOnly?: boolean;
}

export const accountApi = {
  getProfile(signal?: AbortSignal) {
    return apiRequest<ProfileRecord | null>('/api/v1/me/profile', { signal });
  },

  upsertProfile(input: {
    orgType: OrgType;
    displayName: string;
    taxId?: string | null;
    businessRegNo?: string | null;
    representativeName?: string | null;
    address?: string | null;
  }) {
    return apiRequest<ProfileRecord>('/api/v1/me/profile', {
      method: 'PUT',
      body: input,
    });
  },

  listAddresses(signal?: AbortSignal) {
    return apiRequest<AddressRecord[]>('/api/v1/me/addresses', { signal });
  },

  createAddress(input: {
    label?: string;
    receiverName: string;
    phone: string;
    city: string;
    district: string;
    ward: string;
    line: string;
    isDefault?: boolean;
  }) {
    return apiRequest<AddressRecord>('/api/v1/me/addresses', {
      method: 'POST',
      body: input,
    });
  },

  deleteAddress(id: string) {
    return apiRequest<{ message?: string }>(`/api/v1/me/addresses/${id}`, {
      method: 'DELETE',
    });
  },

  listBankAccounts(signal?: AbortSignal) {
    return apiRequest<BankAccountRecord[]>('/api/v1/me/bank-accounts', { signal });
  },

  createBankAccount(input: {
    bankName: string;
    holderName: string;
    accountNo: string;
    isDefault?: boolean;
  }) {
    return apiRequest<BankAccountRecord>('/api/v1/me/bank-accounts', {
      method: 'POST',
      body: input,
    });
  },

  deleteBankAccount(id: string) {
    return apiRequest<{ message?: string }>(`/api/v1/me/bank-accounts/${id}`, {
      method: 'DELETE',
    });
  },

  listKyc(signal?: AbortSignal) {
    return apiRequest<KycSubmissionRecord[]>('/api/v1/me/kyc', { signal });
  },

  getKycSla(signal?: AbortSignal) {
    return apiRequest<KycSlaInfo>('/api/v1/me/kyc/sla', { signal });
  },

  submitCccd(cccdNumber: string) {
    return apiRequest<{ masked?: string; message?: string }>('/api/v1/me/kyc/cccd', {
      method: 'PUT',
      body: { cccdNumber },
    });
  },

  async uploadKycDocument(
    type: KycDocType,
    file: File,
    onProgress?: (pct: number) => void,
  ): Promise<{ documentId: string; submissionId: string }> {
    file = await normalizeUploadImage(file);
    const presign = await apiRequest<{
      documentId: string;
      submissionId: string;
      uploadUrl: string;
    }>('/api/v1/me/kyc/documents/presign', {
      method: 'POST',
      body: {
        type,
        mime: file.type,
        sizeBytes: file.size,
      },
    });

    await uploadToPresignedUrl(presign.uploadUrl, file, file.type, onProgress);

    await apiRequest(`/api/v1/me/kyc/documents/${presign.documentId}/confirm`, {
      method: 'POST',
    });

    return {
      documentId: presign.documentId,
      submissionId: presign.submissionId,
    };
  },

  getKycDownloadLink(documentId: string) {
    return apiRequest<{ url: string; expiresIn: number }>(
      `/api/v1/me/kyc/documents/${documentId}/download`,
    );
  },
};
