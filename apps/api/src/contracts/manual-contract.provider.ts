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

// P5.3 — default driver. CVC downloads the rendered PDF, sends it out (or
// uploads it to the vContract web UI by hand), then an admin uploads the signed
// copy and confirms each party. No external call and no credential required.
@Injectable()
export class ManualContractProvider implements ContractProvider {
  readonly driver = 'manual' as const;

  isConfigured(): boolean {
    return true;
  }

  async submit(input: ContractSubmitInput): Promise<ContractSubmitResult> {
    return {
      requestCode: input.requestCode,
      contractCode: input.contractCode,
      accepted: true,
      raw: { manual: true },
    };
  }

  async startSigning(_ref: ContractProviderRef): Promise<void> {
    // Nothing to start: the admin drives the out-of-band signature.
  }

  async getStatus(_ref: ContractProviderRef): Promise<ProviderStatusResult> {
    return { status: 'PROCESSING', providerStatus: 'MANUAL' };
  }

  async getSignLink(
    _ref: ContractProviderRef & { documentNumber: string },
  ): Promise<ProviderSignLink> {
    return {
      instruction:
        'Hợp đồng đang ở chế độ thủ công. Admin tải PDF, gửi các bên ký ngoài hệ thống, sau đó tải bản đã ký lên và xác nhận từng bên.',
    };
  }

  async downloadSigned(_ref: ContractProviderRef): Promise<ProviderSignedFile | null> {
    return null;
  }

  async cancel(_ref: ContractProviderRef & { reason?: string }): Promise<void> {
    // The service owns local state; there is no provider-side cancellation.
  }

  async delete(_ref: ContractProviderRef): Promise<void> {
    // Nothing remote to delete.
  }
}
