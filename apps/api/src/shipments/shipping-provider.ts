import {
  CARRIER_PRESETS,
  type CarrierPreset,
  resolveCarrierTrackingUrl,
  SAMPLE_STOP_SUGGESTIONS,
  SHIPPING_STOP_SUGGESTIONS,
  type ShippingStopSuggestion,
} from '@cvc/shared';
import { Injectable } from '@nestjs/common';

// P5.21 — Pluggable shipping adapter seam (`SHIPPING_PROVIDER=manual` default).
// CVC does NOT call carrier APIs; suppliers, CVC sales, and customers book
// carriers directly (GHN, GHTK, Viettel Post, SF Express, DHL...) and enter
// waybill numbers, receipt photos, and milestones manually.

export const SHIPPING_PROVIDER = Symbol('SHIPPING_PROVIDER');

export interface ShippingProvider {
  readonly name: string;
  isConfigured(): boolean;
  buildTrackingUrl(carrier: string, trackingNo: string, explicitUrl?: string | null): string | null;
  listPresets(): {
    provider: string;
    manualTrackingOnly: boolean;
    carriers: CarrierPreset[];
    shippingStops: ShippingStopSuggestion[];
    sampleStops: ShippingStopSuggestion[];
  };
}

@Injectable()
export class ManualShippingProvider implements ShippingProvider {
  readonly name = 'manual';

  isConfigured(): boolean {
    return false;
  }

  buildTrackingUrl(
    carrier: string,
    trackingNo: string,
    explicitUrl?: string | null,
  ): string | null {
    return resolveCarrierTrackingUrl(carrier, trackingNo, explicitUrl);
  }

  listPresets() {
    return {
      provider: this.name,
      manualTrackingOnly: true,
      carriers: CARRIER_PRESETS,
      shippingStops: SHIPPING_STOP_SUGGESTIONS,
      sampleStops: SAMPLE_STOP_SUGGESTIONS,
    };
  }
}
