import { Injectable } from '@nestjs/common';

// P5.20 — Pluggable e-invoice adapter seam.
// `INVOICE_PROVIDER=manual` (default): accountants issue tax invoices on the
// external e-invoice portal for CVC service fees, then record the invoice
// numbers, lookup link, and PDF/XML in CVC. Future API drivers (S-Invoice,
// meInvoice, VNPT Invoice...) implement this same interface without changing
// `InvoicesService`.

export const INVOICE_PROVIDER = Symbol('INVOICE_PROVIDER');

export interface InvoiceProviderIssueInput {
  invoiceNo: string;
  serialNo: string;
  externalInvoiceNo: string;
  buyerName: string;
  buyerTaxCode?: string | null;
  amount: string;
  currency: string;
  lookupCode?: string | null;
  lookupUrl?: string | null;
}

export interface InvoiceProviderIssueResult {
  provider: string;
  mode: 'manual' | 'api';
  lookupCode: string | null;
  lookupUrl: string | null;
}

export interface InvoiceProvider {
  readonly name: string;
  isConfigured(): boolean;
  recordIssued(input: InvoiceProviderIssueInput): Promise<InvoiceProviderIssueResult>;
  recordAdjustment(input: {
    parentInvoiceNo: string;
    kind: 'CANCELLATION' | 'ADJUSTMENT' | 'REPLACEMENT';
    reason: string;
  }): Promise<{ provider: string; mode: 'manual' | 'api' }>;
}

@Injectable()
export class ManualInvoiceProvider implements InvoiceProvider {
  readonly name = 'manual';

  isConfigured(): boolean {
    return false;
  }

  async recordIssued(input: InvoiceProviderIssueInput): Promise<InvoiceProviderIssueResult> {
    return {
      provider: this.name,
      mode: 'manual',
      lookupCode: input.lookupCode ?? null,
      lookupUrl: input.lookupUrl ?? null,
    };
  }

  async recordAdjustment(): Promise<{ provider: string; mode: 'manual' | 'api' }> {
    return { provider: this.name, mode: 'manual' };
  }
}
