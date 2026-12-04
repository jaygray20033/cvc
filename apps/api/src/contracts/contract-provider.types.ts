import type { ContractType } from '@prisma/client';

import type { ProviderContractStatusCode } from './vcontract-codec';

export type ContractProviderDriver = 'manual' | 'vcontract';

export interface ProviderCustomerContact {
  address: string;
  cityCode: string;
  districtCode: string;
  wardCode: string;
  phone: string;
  email: string;
}

export interface ProviderIdentityInfo {
  // vContract: CCCD = 30002, passport = 30001, other = 30003.
  documentType: string;
  documentNumber: string;
  issuedAt?: string;
  issuedPlace?: string;
}

export interface ProviderCustomer {
  cusName: string;
  businessType: 1 | 2;
  contactInfo: ProviderCustomerContact;
  identityInfo: ProviderIdentityInfo;
  taxCode?: string;
  represent?: {
    fullName: string;
    position?: string;
    documentNumber?: string;
  };
}

export interface ProviderPartnerSigner {
  username: string;
  signRole: 'approver' | 'signer';
  order: number;
  signMethod?: string;
}

export interface ProviderPartner {
  documentNumber: string;
  order: number;
  signFree: boolean;
  signType: 'normal';
  signerInfoList?: ProviderPartnerSigner[];
}

export interface ProviderContractFile {
  path: string;
  // 40000 contract, 40001 annex, 40002 non-signing attachment.
  attachmentType: 40000 | 40001 | 40002;
  fileName?: string;
}

export interface ContractSubmitInput {
  contractId: string;
  contractCode: string;
  requestCode: string;
  contractType: ContractType;
  contractTypeCode: string;
  contractName: string;
  pdf: Buffer;
  pdfFileName: string;
  creatorInfo: Record<string, unknown>;
  customers: ProviderCustomer[];
  partners: ProviderPartner[];
  autoStart: boolean;
  isConfirmMOIT: true;
}

export interface ContractProviderRef {
  requestCode: string;
  contractCode: string;
}

export interface ContractSubmitResult extends ContractProviderRef {
  accepted: boolean;
  raw?: unknown;
}

export interface ProviderStatusResult {
  status: ProviderContractStatusCode;
  providerStatus?: string;
  signUrl?: string;
  raw?: unknown;
}

export interface ProviderSignLink {
  url?: string;
  instruction?: string;
}

export interface ProviderSignedFile {
  buffer: Buffer;
  fileName: string;
  mime: string;
}

// P5.3 — one interface for both drivers. `manual` never calls an external
// service; `vcontract` talks to the real API. Swapping provider = env only.
export interface ContractProvider {
  readonly driver: ContractProviderDriver;
  isConfigured(): boolean;
  submit(input: ContractSubmitInput): Promise<ContractSubmitResult>;
  startSigning(ref: ContractProviderRef): Promise<void>;
  getStatus(ref: ContractProviderRef): Promise<ProviderStatusResult>;
  getSignLink(ref: ContractProviderRef & { documentNumber: string }): Promise<ProviderSignLink>;
  downloadSigned(ref: ContractProviderRef): Promise<ProviderSignedFile | null>;
  cancel(ref: ContractProviderRef & { reason?: string }): Promise<void>;
  delete(ref: ContractProviderRef): Promise<void>;
}

export const CONTRACT_PROVIDER = Symbol('CONTRACT_PROVIDER');
