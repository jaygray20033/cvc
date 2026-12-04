// P4.17 / P4.19 / P5.21 — hand-entered shipment & sample milestones plus carrier
// lookup URL presets (D13: zero external carrier API calls; supplier/CVC/customer
// books GHN, GHTK, Viettel Post, SF Express, DHL... outside the system).

export interface ShippingStopSuggestion {
  code: string;
  label: string;
}

export const SHIPPING_STOP_SUGGESTIONS: ShippingStopSuggestion[] = [
  { code: 'PAYMENT_COMPLETE', label: 'CVC đã nhận đủ thanh toán' },
  { code: 'LEFT_FACTORY', label: 'Hàng đã rời nhà máy' },
  { code: 'INTERNATIONAL_TRANSIT', label: 'Đang vận chuyển quốc tế' },
  { code: 'CUSTOMS', label: 'Đang làm thủ tục hải quan' },
  { code: 'WAREHOUSE', label: 'Đã nhập kho CVC' },
  { code: 'OUT_FOR_DELIVERY', label: 'Đang giao đến bạn' },
  { code: 'DELIVERED', label: 'Đã tới địa chỉ nhận' },
];

export const SHIPPING_STOP_CODES = SHIPPING_STOP_SUGGESTIONS.map((item) => item.code);

export const SAMPLE_STOP_SUGGESTIONS: ShippingStopSuggestion[] = [
  { code: 'PICKED_UP', label: 'Nhà cung cấp đã gửi mẫu' },
  { code: 'IN_TRANSIT', label: 'Đang vận chuyển mẫu' },
  { code: 'CUSTOMS', label: 'Đang giao mẫu' },
  { code: 'DELIVERED', label: 'Mẫu đã tới địa chỉ nhận' },
];

export const SAMPLE_STOP_CODES = SAMPLE_STOP_SUGGESTIONS.map((item) => item.code);

export interface CarrierPreset {
  code: string;
  name: string;
  scope: 'domestic' | 'international';
  aliases: string[];
  trackingUrlTemplate: string;
}

export const CARRIER_PRESETS: CarrierPreset[] = [
  {
    code: 'GHN',
    name: 'Giao Hàng Nhanh (GHN)',
    scope: 'domestic',
    aliases: ['ghn', 'giao hang nhanh', 'giaohangnhanh'],
    trackingUrlTemplate: 'https://donhang.ghn.vn/?order_code={trackingNo}',
  },
  {
    code: 'GHTK',
    name: 'Giao Hàng Tiết Kiệm (GHTK)',
    scope: 'domestic',
    aliases: ['ghtk', 'giao hang tiet kiem', 'giaohangtietkiem'],
    trackingUrlTemplate: 'https://i.ghtk.vn/{trackingNo}',
  },
  {
    code: 'VIETTEL_POST',
    name: 'Viettel Post',
    scope: 'domestic',
    aliases: ['viettel post', 'viettelpost', 'vtp'],
    trackingUrlTemplate: 'https://viettelpost.com.vn/tra-cuu-hanh-trinh-don/?code={trackingNo}',
  },
  {
    code: 'VNPOST',
    name: 'VNPost (Bưu điện Việt Nam)',
    scope: 'domestic',
    aliases: ['vnpost', 'vietnam post', 'ems'],
    trackingUrlTemplate: 'https://vnpost.vn/vi-vn/dinh-vi/buu-pham?key={trackingNo}',
  },
  {
    code: 'JT_EXPRESS',
    name: 'J&T Express',
    scope: 'domestic',
    aliases: ['j&t', 'jt express', 'j&t express'],
    trackingUrlTemplate: 'https://jtexpress.vn/vi/tracking?type=track&billcode={trackingNo}',
  },
  {
    code: 'SF_EXPRESS',
    name: 'SF Express (Thuận Phong)',
    scope: 'international',
    aliases: ['sf', 'sf express', 'sf-express', 'thuan phong'],
    trackingUrlTemplate:
      'https://www.sf-international.com/vn/vi/support/querySupport/waybill#{trackingNo}',
  },
  {
    code: 'DHL',
    name: 'DHL Express',
    scope: 'international',
    aliases: ['dhl', 'dhl express'],
    trackingUrlTemplate: 'https://www.dhl.com/vn-vi/home/tracking.html?tracking-id={trackingNo}',
  },
  {
    code: 'FEDEX',
    name: 'FedEx',
    scope: 'international',
    aliases: ['fedex', 'federal express'],
    trackingUrlTemplate: 'https://www.fedex.com/fedextrack/?trknbr={trackingNo}',
  },
  {
    code: 'UPS',
    name: 'UPS',
    scope: 'international',
    aliases: ['ups'],
    trackingUrlTemplate: 'https://www.ups.com/track?tracknum={trackingNo}',
  },
];

function normalizeCarrierName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .trim()
    .toLowerCase();
}

// Pure offline helper: keeps any explicit URL, or builds a public web lookup
// link when the hand-entered carrier matches a known preset.
export function resolveCarrierTrackingUrl(
  carrier: string,
  trackingNo: string,
  explicitUrl?: string | null,
): string | null {
  if (explicitUrl !== undefined && explicitUrl !== null && explicitUrl.trim().length > 0) {
    return explicitUrl.trim();
  }
  const norm = normalizeCarrierName(carrier);
  const matched = CARRIER_PRESETS.find(
    (preset) =>
      preset.code.toLowerCase() === norm ||
      normalizeCarrierName(preset.name) === norm ||
      preset.aliases.includes(norm),
  );
  if (!matched) return null;
  return matched.trackingUrlTemplate.replace('{trackingNo}', encodeURIComponent(trackingNo.trim()));
}
