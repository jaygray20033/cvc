import { z } from 'zod';

// Runtime settings (P2.22). Each key has a zod schema validated on write so
// an admin typo cannot break boot. Defaults keep the system working before
// any row exists. Add new keys here; DB rows override defaults.
export interface SettingDefinition {
  schema: z.ZodTypeAny;
  defaultValue: unknown;
  description: string;
}

export const SETTING_DEFINITIONS: Record<string, SettingDefinition> = {
  'kyc.slaHours': {
    schema: z.number().int().min(1).max(720),
    defaultValue: 48,
    description: 'SLA duyệt KYC (giờ) hiển thị cho người dùng và cron sweep.',
  },
  'files.maxImageMb': {
    schema: z.number().int().min(1).max(100),
    defaultValue: 5,
    description: 'Dung lượng tối đa (MB) cho tệp ảnh.',
  },
  'files.maxPdfMb': {
    schema: z.number().int().min(1).max(100),
    defaultValue: 10,
    description: 'Dung lượng tối đa (MB) cho tệp PDF.',
  },
  // P5.23: lifecycle cleanup window for abandoned UPLOADING file rows/objects.
  'files.staleUploadHours': {
    schema: z.number().int().min(1).max(720),
    defaultValue: 24,
    description:
      'Số giờ giữ bản ghi/tệp UPLOADING chưa confirm trước khi job vòng đời tự động dọn sạch (P5.23).',
  },
  'notifications.emailEnabled': {
    schema: z.boolean(),
    defaultValue: true,
    description: 'Bật/tắt toàn cục kênh email không bắt buộc của engine thông báo.',
  },
  // P5.19: Gmail SMTP daily quota, warning ratio, and per-minute burst limit.
  'mail.dailyLimit': {
    schema: z.number().int().min(1).max(1_000_000),
    defaultValue: 450,
    description:
      'Hạn mức email gửi mỗi ngày qua SMTP (Gmail cá nhân ~500/ngày). Chạm ngưỡng thì thông báo không bắt buộc tự hoãn sang ngày mai; OTP/bảo mật/tiền/ký vẫn ưu tiên gửi ngay.',
  },
  'mail.dailyWarnRatio': {
    schema: z.number().min(0.1).max(1),
    defaultValue: 0.8,
    description:
      'Tỷ lệ chạm hạn mức email/ngày để phát cảnh báo sớm cho admin (mặc định 0.8 = 80%).',
  },
  'mail.perMinuteLimit': {
    schema: z.number().int().min(1).max(10_000),
    defaultValue: 60,
    description:
      'Số lượng email không bắt buộc tối đa mỗi phút; vượt ngưỡng thì hoãn sang phút kế tiếp để tránh bị SMTP chặn tốc độ.',
  },
  'search.minQueryLength': {
    schema: z.number().int().min(2).max(10),
    defaultValue: 2,
    description: 'Độ dài tối thiểu của truy vấn tìm kiếm.',
  },
  // P5.22 / B3: Deal Room auto-translation provider ('off' by default so UI hides
  // the auto-translate button and only manual translations are used until an API key lands).
  'translate.provider': {
    schema: z.enum(['off', 'stub']),
    defaultValue: process.env.TRANSLATE_PROVIDER === 'stub' ? 'stub' : 'off',
    description:
      'Nhà cung cấp dịch tin nhắn tự động trong Deal Room (off = tắt dịch tự động, chỉ nhập bản dịch tay; stub = bộ dịch nội bộ kiểm thử).',
  },
  'translate.dailyLimit': {
    schema: z.number().int().min(0).max(100_000),
    defaultValue: 100,
    description: 'Số lượt dịch mới tối đa mỗi người dùng mỗi ngày (bản cache không tính).',
  },
  'samples.maxRevisionRounds': {
    schema: z.number().int().min(0).max(20),
    defaultValue: 2,
    description: 'Số vòng sửa mẫu tối đa trước khi khách phải duyệt hoặc từ chối.',
  },
  'payments.proofDueDays': {
    schema: z.number().int().min(1).max(60),
    defaultValue: 3,
    description: 'Số ngày khách phải nộp ảnh minh chứng thanh toán kể từ khi tạo yêu cầu.',
  },
  // P5.10: optional hour-level override for payment proof deadline (0 = use proofDueDays).
  'payments.proofDueHours': {
    schema: z.number().int().min(0).max(1440),
    defaultValue: 0,
    description:
      'Hạn nộp ảnh minh chứng tính theo giờ (0 = dùng payments.proofDueDays; > 0 ưu tiên dùng giá trị giờ này).',
  },
  // P5.11: image readability & size/compression guards for payment proof uploads.
  'payments.proofMinWidth': {
    schema: z.number().int().min(100).max(4000),
    defaultValue: 300,
    description: 'Chiều rộng tối thiểu (px) của ảnh minh chứng thanh toán để đọc rõ chữ.',
  },
  'payments.proofMinHeight': {
    schema: z.number().int().min(100).max(4000),
    defaultValue: 300,
    description: 'Chiều cao tối thiểu (px) của ảnh minh chứng thanh toán để đọc rõ chữ.',
  },
  'payments.proofMaxImageMb': {
    schema: z.number().int().min(1).max(50),
    defaultValue: 5,
    description: 'Dung lượng tối đa (MB) cho mỗi ảnh minh chứng thanh toán.',
  },
  'payments.proofMaxPdfMb': {
    schema: z.number().int().min(1).max(50),
    defaultValue: 10,
    description: 'Dung lượng tối đa (MB) cho tệp PDF minh chứng thanh toán.',
  },
  'payments.proofMaxFilesPerSubmission': {
    schema: z.number().int().min(1).max(20),
    defaultValue: 5,
    description: 'Số lượng ảnh/PDF tối đa trong một lần nộp minh chứng thanh toán.',
  },
  'payments.proofCompressMaxDimension': {
    schema: z.number().int().min(800).max(4096),
    defaultValue: 2400,
    description:
      'Cạnh tối đa (px) khi nén ảnh minh chứng trên server nhằm giảm dung lượng nhưng vẫn giữ chữ sắc nét.',
  },
  // P5.12: finance proof review SLA & two-layer approval threshold.
  'payments.dualApprovalThreshold': {
    schema: z.number().min(0),
    defaultValue: 50_000_000,
    description:
      'Ngưỡng tiền (theo currency của payment) cần hai admin tài chính khác nhau duyệt hai lớp trước khi ghi sổ cái (P5.12).',
  },
  'payments.reviewSlaHours': {
    schema: z.number().int().min(1).max(720),
    defaultValue: 4,
    description:
      'SLA (giờ) xử lý hàng đợi duyệt minh chứng thanh toán kể từ lúc khách nộp ảnh; quá hạn hiển thị đỏ và nhắc admin (P5.12).',
  },
  'payouts.dualApprovalThreshold': {
    schema: z.number().min(0),
    defaultValue: 50_000_000,
    description: 'Ngưỡng tiền (theo currency của payout) cần duyệt hai lớp trước khi chi tiền.',
  },
  'payouts.autoConfirmDays': {
    schema: z.number().int().min(1).max(90),
    defaultValue: 7,
    description: 'Số ngày sau khi chi mà bên nhận không xác nhận thì hệ thống tự xác nhận.',
  },
  // P5.13: overdue manual disbursement SLA reminder threshold.
  'payouts.disbursementSlaHours': {
    schema: z.number().int().min(1).max(720),
    defaultValue: 24,
    description:
      'SLA (giờ) cho các khoản chi/rút tiền chờ duyệt hoặc chờ chuyển khoản thủ công trước khi nhắc admin tài chính (P5.13).',
  },
  'shipping.staleAfterDays': {
    schema: z.number().int().min(1).max(60),
    defaultValue: 5,
    description: 'Số ngày không cập nhật mốc vận chuyển trước khi nhắc NCC/sales.',
  },
  'claims.windowDays': {
    schema: z.number().int().min(1).max(90),
    defaultValue: 7,
    description:
      'Số ngày khách được mở khiếu nại sau khi hàng được đánh dấu đã giao (D8 tạm chốt).',
  },
  'withdrawals.minAmount': {
    schema: z.number().min(0),
    defaultValue: 50_000,
    description: 'Số tiền rút tối thiểu cho mỗi yêu cầu.',
  },
  'withdrawals.dailyLimit': {
    schema: z.number().min(0),
    defaultValue: 50_000_000,
    description: 'Tổng tiền rút tối đa mỗi người dùng trong một ngày (UTC).',
  },
  'withdrawals.dualApprovalThreshold': {
    schema: z.number().min(0),
    defaultValue: 20_000_000,
    description: 'Ngưỡng tiền cần hai lớp duyệt trước khi chi tiền rút.',
  },
  'reconciliation.matchWindowDays': {
    schema: z.number().int().min(0).max(30),
    defaultValue: 3,
    description: 'Số ngày lệch tối đa khi gợi ý khớp sao kê ngân hàng với chứng từ.',
  },
  // P5.15: daily bank statement upload reminder & suspected fake proof detection window.
  'reconciliation.statementStaleHours': {
    schema: z.number().int().min(1).max(720),
    defaultValue: 24,
    description:
      'Số giờ tối đa kể từ lần nhập sao kê gần nhất trước khi nhắc admin tài chính tải sao kê mới (P5.15).',
  },
  'reconciliation.missingBankLineDays': {
    schema: z.number().int().min(1).max(60),
    defaultValue: 2,
    description:
      'Số ngày sau khi duyệt minh chứng thanh toán mà chưa có tiền về sao kê thì cảnh báo nghi ảnh giả (P5.15).',
  },
  'campaigns.minUnitsPerParticipant': {
    schema: z.number().int().min(1).max(1_000_000),
    defaultValue: 1,
    description: 'Số đơn vị tối thiểu mỗi người đăng ký trong một lô.',
  },
  'campaigns.maxUnitsPerParticipant': {
    schema: z.number().int().min(0).max(10_000_000),
    defaultValue: 0,
    description: 'Số đơn vị tối đa mỗi người trong một lô (0 = không giới hạn).',
  },
  'campaigns.paymentDueDays': {
    schema: z.number().int().min(1).max(60),
    defaultValue: 3,
    description: 'Số ngày thanh toán kể từ khi ký thỏa thuận; quá hạn thì hạn mức được nhả lại.',
  },
  'campaigns.closeThresholdRate': {
    schema: z.number().min(0).max(1),
    defaultValue: 0.6,
    description:
      'Tỷ lệ sức chứa đã chốt cần đạt để lô được chuyển sang sản xuất (tạm cấu hình, chờ chốt D5/D7).',
  },
  'retail.minQuantity': {
    schema: z.number().int().min(1).max(1_000_000),
    defaultValue: 1,
    description: 'Số lượng tối thiểu mỗi đăng ký nhận bán.',
  },
  'retail.maxQuantity': {
    schema: z.number().int().min(0).max(10_000_000),
    defaultValue: 0,
    description: 'Số lượng tối đa mỗi đăng ký nhận bán (0 = không giới hạn).',
  },
  'retail.depositRate': {
    schema: z.number().min(0).max(1),
    defaultValue: 0,
    description:
      'Tỷ lệ đặt cọc dự phòng cho hàng CVC không gắn lô; lô có tham số depositRate riêng (D4).',
  },
  'inventory.lowStockThreshold': {
    schema: z.number().int().min(0).max(1_000_000),
    defaultValue: 5,
    description: 'Ngưỡng cảnh báo tồn thấp theo điểm bán/SKU (P4.43).',
  },
  'settlements.periodType': {
    schema: z.enum(['WEEKLY', 'MONTHLY']),
    defaultValue: 'WEEKLY',
    description: 'Kỳ đối soát mặc định khi tạo settlement cho điểm bán (P4.44).',
  },
  'inspection.discrepancyWarningRate': {
    schema: z.number().min(0).max(1),
    defaultValue: 0.02,
    description:
      'Tỷ lệ chênh lệch (|kiểm đếm - hệ thống| / max(tồn hệ thống, 1)) từ mức này trở lên thì cảnh báo (P4.46).',
  },
  'inspection.discrepancyWarningUnits': {
    schema: z.number().int().min(1).max(1_000_000),
    defaultValue: 5,
    description:
      'Số đơn vị chênh lệch tuyệt đối từ mức này trở lên thì cảnh báo kiểm tra thực địa (P4.46).',
  },
  'inspection.discrepancyInvestigationRate': {
    schema: z.number().min(0).max(1),
    defaultValue: 0.1,
    description:
      'Tỷ lệ chênh lệch từ mức này trở lên thì mở điều tra và tạo điều chỉnh tồn chờ duyệt (P4.46).',
  },
  'inspection.discrepancyInvestigationUnits': {
    schema: z.number().int().min(1).max(1_000_000),
    defaultValue: 20,
    description:
      'Số đơn vị chênh lệch tuyệt đối từ mức này trở lên thì mở điều tra và tạo điều chỉnh tồn chờ duyệt (P4.46).',
  },
  'inspection.maxPhotoMb': {
    schema: z.number().min(0.1).max(50),
    defaultValue: 3,
    description:
      'Dung lượng tối đa cho ảnh kiểm tra thực địa sau khi nén ở máy khách (MB) (P4.46).',
  },
  'qc.maxMediaMb': {
    schema: z.number().min(0.1).max(200),
    defaultValue: 20,
    description: 'Dung lượng tối đa cho ảnh/video bằng chứng QC lô hàng (MB) (P4.47).',
  },
  'sourcing.horizon_days': {
    schema: z.object({
      days: z.number().int().min(1).max(365),
    }),
    defaultValue: { days: 30 },
    description: 'Tầm dự báo nhu cầu mặc định (ngày) cho gợi ý nhập lô tiếp theo (P4.48).',
  },
  'sourcing.default_lead_days': {
    schema: z.object({
      days: z.number().int().min(1).max(365),
    }),
    defaultValue: { days: 25 },
    description:
      'Thời gian nhập hàng mặc định (ngày) cộng vào tầm dự báo khi tính nhu cầu (P4.48).',
  },
  // P4.51 — showroom booking slots. Capacity is measured in visitors (party
  // size), not bookings, so a single large group cannot overfill a slot.
  'showroom.slotMinutes': {
    schema: z.number().int().min(15).max(240),
    defaultValue: 60,
    description: 'Độ dài mỗi khung giờ tham quan showroom (phút).',
  },
  'showroom.capacityPerSlot': {
    schema: z.number().int().min(1).max(1000),
    defaultValue: 20,
    description: 'Sức chứa tối đa (số người) của một khung giờ tham quan.',
  },
  'showroom.openHour': {
    schema: z.number().int().min(0).max(23),
    defaultValue: 8,
    description: 'Giờ mở cửa showroom (0–23, theo giờ Việt Nam).',
  },
  'showroom.closeHour': {
    schema: z.number().int().min(1).max(24),
    defaultValue: 18,
    description: 'Giờ đóng cửa showroom (1–24, theo giờ Việt Nam).',
  },
  'showroom.bookingHorizonDays': {
    schema: z.number().int().min(1).max(365),
    defaultValue: 30,
    description: 'Số ngày tối đa được đặt lịch tham quan trước.',
  },
  'showroom.reminderLeadHours': {
    schema: z.number().int().min(1).max(168),
    defaultValue: 24,
    description: 'Gửi nhắc lịch tham quan trước bao nhiêu giờ.',
  },
  // P5.3 — manual contract confirmation and reconciliation cadence. The
  // provider itself is chosen by env (CONTRACT_PROVIDER), not at runtime.
  'contracts.dualConfirmThreshold': {
    schema: z.number().min(0),
    defaultValue: 50_000_000,
    description:
      'Giá trị hợp đồng (VND) từ mức này cần hai người xác nhận từng bên khi dùng driver manual.',
  },
  'contracts.signExpiryDays': {
    schema: z.number().int().min(1).max(365),
    defaultValue: 14,
    description: 'Số ngày chờ ký trước khi hợp đồng chuyển EXPIRED (driver manual).',
  },
  'contracts.reconcileBatchSize': {
    schema: z.number().int().min(1).max(200),
    defaultValue: 50,
    description: 'Số hợp đồng vContract tối đa mỗi lượt đối chiếu định kỳ.',
  },
  // P5.5 — signing reminders and CVC-side signing behaviour.
  'contracts.cvcSigns': {
    schema: z.boolean(),
    defaultValue: false,
    description:
      'CVC có ký trên vContract hay không (false = khách/NCC ký, CVC chỉ duyệt và lưu bản ký).',
  },
  'contracts.reminderIntervalDays': {
    schema: z.number().int().min(1).max(30),
    defaultValue: 3,
    description: 'Khoảng cách (ngày) giữa các lần nhắc bên chưa ký hợp đồng.',
  },
  'contracts.reminderMaxCount': {
    schema: z.number().int().min(1).max(30),
    defaultValue: 5,
    description: 'Số lần nhắc tối đa cho một hợp đồng trước khi hết hạn.',
  },
  'retail.reconciliationDays': {
    schema: z.number().int().min(1).max(90),
    defaultValue: 30,
    description: 'Chu kỳ đối soát bán giùm mặc định (ngày) ghi trong thỏa thuận nhận bán.',
  },
};

export type SettingKey = keyof typeof SETTING_DEFINITIONS;
