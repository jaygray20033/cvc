import { Injectable } from '@nestjs/common';

// eKYC provider seam (P2.14 / P5.17, D13). Manual photo review (`CCCD_FRONT`,
// `CCCD_BACK`, `PORTRAIT` + eye-match 5-item checklist) is the shipped flow;
// this interface + `ManualEkycProvider` keep the adapter boundary clean so an
// automated eKYC vendor can be plugged in later (Backlog) without touching
// `KycService`.

export interface EkycMatchResult {
  /** OCR'd name from the id document, if the provider returns it. */
  documentName?: string;
  /** OCR'd id (CCCD) number, if the provider returns it. */
  documentNumber?: string;
  /** Face similarity between the selfie and the document photo (0..1). */
  faceScore?: number;
  /** Overall automated pass/fail. */
  passed: boolean;
  /** Provider code/message for a failure, for admin display. */
  reason?: string;
}

export interface EkycProvider {
  /** Stable id of the driver/vendor, e.g. "manual", "vnpt-ekyc", "fpt-ekyc". */
  readonly name: string;

  /** Whether automated verification is active in the current environment. */
  isConfigured(): boolean;

  /** Verify one KYC submission automatically. Callers route to the manual
   *  admin review queue when this returns `passed: false` or throws. */
  verify(input: {
    userId: string;
    documentImageUrls: string[];
    selfieImageUrl: string;
    declaredName?: string;
    declaredNumber?: string;
  }): Promise<EkycMatchResult>;
}

// Injection token. Default binding is `ManualEkycProvider` (P5.17).
export const EKYC_PROVIDER = Symbol('EKYC_PROVIDER');

@Injectable()
export class ManualEkycProvider implements EkycProvider {
  readonly name = 'manual';

  isConfigured(): boolean {
    return false;
  }

  async verify(): Promise<EkycMatchResult> {
    return {
      passed: false,
      reason: 'MANUAL_REVIEW_REQUIRED',
    };
  }
}
