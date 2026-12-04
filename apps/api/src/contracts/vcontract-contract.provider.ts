import { Injectable } from '@nestjs/common';

import type {
  ContractProvider,
  ContractProviderRef,
  ContractSubmitInput,
  ContractSubmitResult,
  ProviderSignedFile,
  ProviderSignLink,
  ProviderStatusResult,
} from './contract-provider.types';
import { extractSignUrl, VcontractClient } from './vcontract-client';
import { normalizeProviderContractStatus, VcontractApiError } from './vcontract-codec';

// P5.3 — real vContract driver. The service has already mapped DB rows into
// the provider-neutral input; this class only knows the wire contract.
@Injectable()
export class VcontractContractProvider implements ContractProvider {
  readonly driver = 'vcontract' as const;

  constructor(private readonly client: VcontractClient) {}

  isConfigured(): boolean {
    return this.client.isConfigured();
  }

  async submit(input: ContractSubmitInput): Promise<ContractSubmitResult> {
    if (!input.contractTypeCode) {
      throw new VcontractApiError(
        'CONTRACT_TYPE_MISSING',
        `Chưa cấu hình mã contractType cho loại ${input.contractType}.`,
      );
    }
    if (!input.pdf || input.pdf.length === 0) {
      throw new VcontractApiError('CONTRACT_FILE_MISSING', 'Chưa có file PDF để gửi vContract.');
    }
    if (input.pdf.length > 10 * 1024 * 1024) {
      throw new VcontractApiError('CONTRACT_FILE_TOO_LARGE', 'File hợp đồng vượt quá 10MB.');
    }
    const path = await this.client.uploadFile({
      contractCode: input.contractCode,
      fileName: input.pdfFileName,
      buffer: input.pdf,
    });
    const payload = {
      requestCode: input.requestCode,
      customerList: input.customers,
      contractList: [
        {
          contractCode: input.contractCode,
          contractName: input.contractName,
          contractType: input.contractTypeCode,
          creatorInfo: input.creatorInfo,
          contractFile: [
            {
              path,
              attachmentType: 40000,
              fileName: input.pdfFileName,
            },
          ],
          listPartner: input.partners,
          autoStart: input.autoStart,
          isConfirmMOIT: true,
          // CVC sends its own email; new customers must not be provisioned by
          // vContract SMS. How they receive a login is an open UAT question.
          isSendSms: false,
        },
      ],
    };
    const raw = await this.client.inputContract(payload);
    return {
      requestCode: input.requestCode,
      contractCode: input.contractCode,
      accepted: true,
      raw,
    };
  }

  async startSigning(ref: ContractProviderRef): Promise<void> {
    await this.client.startSignFlow(ref.requestCode, ref.contractCode);
  }

  async getStatus(ref: ContractProviderRef): Promise<ProviderStatusResult> {
    const data = await this.client.getContractResult(ref.requestCode, ref.contractCode);
    return toStatusResult(data);
  }

  async getSignLink(
    ref: ContractProviderRef & { documentNumber: string },
  ): Promise<ProviderSignLink> {
    const data = await this.client.getSignLink({
      requestCode: ref.requestCode,
      contractCode: ref.contractCode,
      documentNumber: ref.documentNumber,
    });
    const url = extractSignUrl(data);
    if (!url) {
      return {
        instruction:
          'vContract đã nhận yêu cầu nhưng không trả về link ký. Kiểm tra phiên SCONTRACT hoặc mở hợp đồng trên web vContract.',
      };
    }
    return { url };
  }

  async downloadSigned(ref: ContractProviderRef): Promise<ProviderSignedFile | null> {
    const file = await this.client.getFiles(ref.requestCode, ref.contractCode);
    if (file.buffer.length === 0) return null;
    const contentType = file.contentType.toLowerCase();
    // Some UAT deployments wrap the bytes in the base64 JSON envelope.
    if (contentType.includes('json') || contentType.includes('text/plain')) {
      const maybeBase64 = tryUnwrapBase64(file.buffer.toString('utf8'));
      if (maybeBase64) {
        return {
          buffer: maybeBase64,
          fileName: `${ref.contractCode}.pdf`,
          mime: 'application/pdf',
        };
      }
      return null;
    }
    return {
      buffer: file.buffer,
      fileName: `${ref.contractCode}.zip`,
      mime: contentType.split(';')[0] || 'application/zip',
    };
  }

  async cancel(ref: ContractProviderRef & { reason?: string }): Promise<void> {
    await this.client.cancel({
      requestCode: ref.requestCode,
      contractCode: ref.contractCode,
      reason: ref.reason ?? 'CVC hủy luồng ký',
    });
  }

  async delete(ref: ContractProviderRef): Promise<void> {
    await this.client.deleteContract({
      requestCode: ref.requestCode,
      contractCode: ref.contractCode,
    });
  }
}

export function toStatusResult(data: unknown): ProviderStatusResult {
  if (!data || typeof data !== 'object') {
    return { status: 'UNKNOWN', raw: data };
  }
  const obj = data as Record<string, unknown>;
  const nested =
    obj.contract && typeof obj.contract === 'object'
      ? (obj.contract as Record<string, unknown>)
      : obj;
  const rawStatus =
    nested.contractStatus ?? nested.status ?? obj.contractStatus ?? obj.status ?? '';
  const signUrl = extractSignUrl(data) ?? undefined;
  return {
    status: normalizeProviderContractStatus(rawStatus),
    providerStatus: rawStatus ? String(rawStatus) : undefined,
    signUrl,
    raw: data,
  };
}

function tryUnwrapBase64(body: string): Buffer | null {
  // Envelope JSON: { data: "<base64 pdf>" } or a plain base64 string.
  try {
    const json = JSON.parse(body) as Record<string, unknown>;
    const data = json.data;
    if (typeof data === 'string') {
      const buffer = Buffer.from(data, 'base64');
      if (buffer.subarray(0, 5).toString('latin1') === '%PDF-') return buffer;
    }
  } catch {
    // fall through
  }
  const buffer = Buffer.from(body.replace(/\s+/g, ''), 'base64');
  if (buffer.subarray(0, 5).toString('latin1') === '%PDF-') return buffer;
  return null;
}
