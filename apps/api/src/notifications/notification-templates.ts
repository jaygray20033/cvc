import { kycStatusHtml, kycStatusText } from '../common/mail/mail.templates';
import type { NotificationChannelName } from './notification-channel';

// Notification templates (P2.18 / P5.18). Only `in_app` and `email` channels
// exist (SMS/ZNS are intentionally excluded per D13). Critical events (signing,
// payment proofs, payments/withdrawals, claims, 45-day returns, security) set
// `mandatory: true` so they ALWAYS send both in-app and email regardless of user
// opt-outs.
export interface RenderedNotification {
  title: string;
  body: string;
  emailSubject?: string;
  emailHtml?: string;
  emailText?: string;
}

export interface NotificationTemplate {
  channels: NotificationChannelName[];
  // Mandatory events ignore NotificationPreference opt-outs (P2.18 / P5.18 DoD).
  mandatory?: boolean;
  render(data: Record<string, unknown>): RenderedNotification;
}

export const NOTIFICATION_TEMPLATES: Record<string, NotificationTemplate> = {
  'kyc.status_changed': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => {
      const status = String(data.status ?? 'PENDING');
      const reason = data.reason ? String(data.reason) : undefined;
      const titles: Record<string, string> = {
        APPROVED: 'Hồ sơ KYC của bạn đã được duyệt',
        NEED_MORE: 'CVC cần bổ sung giấy tờ KYC',
        REJECTED: 'Hồ sơ KYC của bạn chưa được duyệt',
        PENDING: 'Bạn vừa nộp hồ sơ KYC',
      };
      return {
        title: titles[status] ?? titles.PENDING,
        body: reason ? `Lý do: ${reason}` : 'Xem chi tiết trong hồ sơ KYC.',
        emailSubject: `CVC — Cập nhật hồ sơ KYC (${status})`,
        emailHtml: kycStatusHtml(status, reason),
        emailText: kycStatusText(status, reason),
      };
    },
  },
  // P4.29 — mua hộ campaigns: post-join edits must reach participants.
  'campaign.updated': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Lô hàng bạn tham gia vừa được cập nhật',
      body: `Lô "${String(data.campaignName ?? '')}" có thay đổi thông tin. Vui lòng xem lại chi tiết lô.`,
      emailSubject: 'CVC — Lô hàng bạn tham gia vừa được cập nhật',
      emailHtml: `<p>Lô <strong>${String(data.campaignName ?? '')}</strong> có thay đổi thông tin sau khi bạn tham gia. Vui lòng xem lại chi tiết lô trên CVC.</p>`,
      emailText: `Lô "${String(data.campaignName ?? '')}" có thay đổi thông tin sau khi bạn tham gia. Vui lòng xem lại chi tiết lô trên CVC.`,
    }),
  },
  // P4.31 — a join is recorded; the user still has to sign and pay (P4.32).
  'participation.created': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Đã ghi nhận đăng ký lô hàng',
      body: `Bạn đăng ký ${String(data.units ?? '')} đơn vị lô "${String(data.campaignName ?? '')}". Số tiền thanh toán: ${String(data.amountPayable ?? '')} VND.`,
      emailSubject: 'CVC — Đã ghi nhận đăng ký lô hàng',
      emailHtml: `<p>Bạn đăng ký <strong>${String(data.units ?? '')}</strong> đơn vị lô <strong>${String(data.campaignName ?? '')}</strong>. Số tiền thanh toán dự kiến: <strong>${String(data.amountPayable ?? '')} VND</strong>. Vui lòng ký thỏa thuận và thanh toán để hoàn tất.</p>`,
      emailText: `Bạn đăng ký ${String(data.units ?? '')} đơn vị lô "${String(data.campaignName ?? '')}". Số tiền thanh toán dự kiến: ${String(data.amountPayable ?? '')} VND.`,
    }),
  },
  // P4.31 — the lot reached capacity, so registration is closed for everyone.
  'campaign.registration_closed': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Lô hàng đã đủ sức chứa',
      body: `Lô "${String(data.campaignName ?? '')}" vừa kín hạn mức đăng ký.`,
      emailSubject: 'CVC — Lô hàng bạn quan tâm đã đóng đăng ký',
      emailHtml: `<p>Lô <strong>${String(data.campaignName ?? '')}</strong> đã đủ sức chứa và đóng đăng ký.</p>`,
      emailText: `Lô "${String(data.campaignName ?? '')}" đã đủ sức chứa và đóng đăng ký.`,
    }),
  },
  // P4.32 — sign and pay flow for a participation.
  'participation.signed': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Đã ký thỏa thuận tham gia lô',
      body: `Thanh toán ${String(data.amountPayable ?? '')} VND cho ${String(data.units ?? '')} đơn vị lô "${String(data.campaignName ?? '')}" trước ${String(data.payDueDate ?? '')}.`,
      emailSubject: 'CVC — Cần thanh toán thỏa thuận tham gia lô',
      emailHtml: `<p>Bạn đã ký thỏa thuận lô <strong>${String(data.campaignName ?? '')}</strong>. Vui lòng chuyển khoản <strong>${String(data.amountPayable ?? '')} VND</strong> với nội dung <strong>${String(data.referenceCode ?? '')}</strong> và nộp ảnh minh chứng trước <strong>${String(data.payDueDate ?? '')}</strong>.</p>`,
      emailText: `Bạn đã ký thỏa thuận lô "${String(data.campaignName ?? '')}". Chuyển khoản ${String(data.amountPayable ?? '')} VND, nộp minh chứng trước ${String(data.payDueDate ?? '')}.`,
    }),
  },
  // Finance queue nudge: a proof is waiting for approval.
  'participation.proof_submitted': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Cần duyệt minh chứng thanh toán lô',
      body: `Minh chứng ${String(data.amount ?? '')} VND cho ${String(data.contractNo ?? '')} (mã ${String(data.referenceCode ?? '')}).`,
      emailSubject: `CVC — Cần duyệt minh chứng thanh toán lô ${String(data.referenceCode ?? '')}`,
      emailHtml: `<p>Có minh chứng thanh toán lô <strong>${String(data.amount ?? '')} VND</strong> cho <strong>${String(data.contractNo ?? '')}</strong> (mã tham chiếu <strong>${String(data.referenceCode ?? '')}</strong>) đang chờ admin tài chính đối chiếu.</p>`,
      emailText: `Cần duyệt minh chứng thanh toán lô ${String(data.amount ?? '')} VND (mã ${String(data.referenceCode ?? '')}).`,
    }),
  },
  'participation.paid': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Thanh toán đã được duyệt',
      body: `Bạn đã tham gia chính thức lô "${String(data.campaignName ?? '')}" với ${String(data.amountPaid ?? '')} VND.`,
      emailSubject: 'CVC — Thanh toán tham gia lô đã được duyệt',
      emailHtml: `<p>Minh chứng thanh toán lô <strong>${String(data.campaignName ?? '')}</strong> đã được duyệt với số tiền <strong>${String(data.amountPaid ?? '')} VND</strong>. Trạng thái tham gia: <strong>ACTIVE</strong>.</p>`,
      emailText: `Thanh toán lô "${String(data.campaignName ?? '')}" đã được duyệt: ${String(data.amountPaid ?? '')} VND.`,
    }),
  },
  'participation.payment_expired': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Quá hạn thanh toán, đã nhả hạn mức',
      body: `Bạn chưa thanh toán lô "${String(data.campaignName ?? '')}" đúng hạn nên phần đăng ký đã được nhả cho người khác.`,
      emailSubject: 'CVC — Quá hạn thanh toán lô hàng',
      emailHtml: `<p>Lô <strong>${String(data.campaignName ?? '')}</strong> quá hạn thanh toán (quá ${String(data.payDueDate ?? '')}), hệ thống đã hủy tham gia và nhả lại hạn mức.</p>`,
      emailText: `Quá hạn thanh toán lô "${String(data.campaignName ?? '')}"; hạn mức đã được nhả lại.`,
    }),
  },
  'participation.cancelled': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Đã hủy tham gia lô',
      body: `Tham gia lô "${String(data.campaignName ?? '')}" đã hủy. Số tiền được hoàn: ${String(data.refunded ?? '0')} VND.`,
      emailSubject: 'CVC — Hủy tham gia lô hàng',
      emailHtml: `<p>Tham gia lô <strong>${String(data.campaignName ?? '')}</strong> đã bị hủy (lý do: ${String(data.reason ?? 'khác')}). Số tiền hoàn: <strong>${String(data.refunded ?? '0')} VND</strong>.</p>`,
      emailText: `Hủy tham gia lô "${String(data.campaignName ?? '')}", số tiền hoàn ${String(data.refunded ?? '0')} VND.`,
    }),
  },
  'participation.payment_rejected': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Minh chứng thanh toán bị từ chối',
      body: `Lô "${String(data.campaignName ?? '')}": ${String(data.reason ?? '')}. Vui lòng nộp minh chứng khác trước hạn.`,
      emailSubject: 'CVC — Cần nộp lại minh chứng thanh toán lô',
      emailHtml: `<p>Minh chứng thanh toán lô <strong>${String(data.campaignName ?? '')}</strong> bị từ chối: ${String(data.reason ?? '')}. Bạn vẫn còn hạn để nộp ảnh minh chứng khác.</p>`,
      emailText: `Minh chứng lô "${String(data.campaignName ?? '')}" bị từ chối: ${String(data.reason ?? '')}.`,
    }),
  },
  'participation.payment_follow_up': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Cần thanh toán bổ sung',
      body: `Lô "${String(data.campaignName ?? '')}" còn thiếu ${String(data.missingAmount ?? '')} VND.`,
    }),
  },
  // P4.33 — closing outcomes for the whole lot.
  'campaign.production_started': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Lô hàng đã chốt và chuyển sang sản xuất',
      body: `Lô "${String(data.campaignName ?? '')}" đạt ngưỡng chốt (${String(data.committed ?? '')}/${String(data.capacity ?? '')} đơn vị).`,
      emailSubject: 'CVC — Lô hàng bạn tham gia đã chốt đợt',
      emailHtml: `<p>Lô <strong>${String(data.campaignName ?? '')}</strong> đã chốt đợt với <strong>${String(data.committed ?? '')}</strong>/${String(data.capacity ?? '')} đơn vị và chuyển sang giai đoạn sản xuất.</p>`,
      emailText: `Lô "${String(data.campaignName ?? '')}" đã chốt đợt: ${String(data.committed ?? '')}/${String(data.capacity ?? '')} đơn vị.`,
    }),
  },
  'campaign.cancelled_refunded': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Lô hàng bị hủy, tiền đã hoàn',
      body: `Lô "${String(data.campaignName ?? '')}" không đạt ngưỡng chốt. Số tiền hoàn: ${String(data.refunded ?? '0')} VND.`,
      emailSubject: 'CVC — Lô hàng bạn tham gia đã bị hủy',
      emailHtml: `<p>Lô <strong>${String(data.campaignName ?? '')}</strong> không đạt ngưỡng chốt nên đã hủy. Toàn bộ <strong>${String(data.refunded ?? '0')} VND</strong> đã được ghi hoàn lại (bút toán đảo sổ cái).</p>`,
      emailText: `Lô "${String(data.campaignName ?? '')}" đã hủy vì không đạt ngưỡng; hoàn ${String(data.refunded ?? '0')} VND.`,
    }),
  },
  // P4.34 — the lot moved one step forward on the 7-step timeline.
  'campaign.stage_advanced': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: `Lô hàng đã chuyển sang giai đoạn ${String(data.toLabel ?? '')}`,
      body: `Lô "${String(data.campaignName ?? '')}": ${String(data.fromLabel ?? '')} → ${String(data.toLabel ?? '')}.`,
      emailSubject: 'CVC — Cập nhật tiến độ lô hàng bạn tham gia',
      emailHtml: `<p>Lô <strong>${String(data.campaignName ?? '')}</strong> vừa chuyển từ <strong>${String(data.fromLabel ?? '')}</strong> sang <strong>${String(data.toLabel ?? '')}</strong>${Number(data.reports ?? 0) > 0 ? ` kèm ${String(data.reports)} ảnh/báo cáo` : ''}.</p>${data.note ? `<p>Ghi chú: ${String(data.note)}</p>` : ''}`,
      emailText:
        `Lô "${String(data.campaignName ?? '')}" chuyển ${String(data.fromLabel ?? '')} → ${String(data.toLabel ?? '')}. ${String(data.note ?? '')}`.trim(),
    }),
  },
  // P4.35 — goods arrived in the warehouse, so the split is ready to pick up.
  'campaign.goods_received': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Hàng của lô đã nhập kho',
      body: `Lô "${String(data.campaignName ?? '')}" đã nhận ${String(data.items ?? '')} mặt hàng. Xem phần hàng của bạn để nhận hoặc bán giùm.`,
      emailSubject: 'CVC — Hàng lô bạn tham gia đã nhập kho',
      emailHtml: `<p>Hàng lô <strong>${String(data.campaignName ?? '')}</strong> đã nhập kho (<strong>${String(data.items ?? '')}</strong> mặt hàng). Bạn chọn <em>tự nhận hàng</em> hoặc <em>đưa vào bán giùm</em> trong mục Hàng của tôi.</p>`,
      emailText: `Hàng lô "${String(data.campaignName ?? '')}" đã nhập kho (${String(data.items ?? '')} mặt hàng).`,
    }),
  },
  'campaign.cancelled': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Lô hàng bạn tham gia đã bị hủy',
      body: `Lô "${String(data.campaignName ?? '')}" đã hủy. Số tiền hoàn: ${String(data.refunded ?? '0')} VND.`,
      emailSubject: 'CVC — Hủy lô hàng đã tham gia',
      emailHtml: `<p>Lô <strong>${String(data.campaignName ?? '')}</strong> đã bị hủy (lý do: ${String(data.reason ?? 'khác')}). Số tiền hoàn tương ứng của bạn đã được ghi vào sổ.</p>`,
      emailText: `Lô "${String(data.campaignName ?? '')}" đã hủy vì ${String(data.reason ?? 'khác')}; hoàn ${String(data.refunded ?? '0')} VND.`,
    }),
  },
  // P4.35 — buyer picked the goods up themselves.
  'participation.goods_picked': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Đã ghi nhận nhận hàng',
      body: `Bạn nhận ${String(data.items ?? '')} đơn vị lô "${String(data.campaignName ?? '')}" tại ${String(data.storeName ?? '')}.`,
      emailSubject: 'CVC — Xác nhận đã nhận hàng lô',
      emailHtml: `<p>Đã ghi nhận bạn nhận <strong>${String(data.items ?? '')}</strong> đơn vị lô <strong>${String(data.campaignName ?? '')}</strong> tại <strong>${String(data.storeName ?? '')}</strong>. Phần còn lại vẫn giữ nguyên hạn mức nhận.</p>`,
      emailText: `Đã ghi nhận nhận ${String(data.items ?? '')} đơn vị lô "${String(data.campaignName ?? '')}" tại ${String(data.storeName ?? '')}.`,
    }),
  },
  // P4.35 — buyer handed the goods to CVC to resell.
  'participation.goods_to_resale': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Hàng đã chuyển sang bán giùm',
      body: `${String(data.items ?? '')} đơn vị lô "${String(data.campaignName ?? '')}" đang bán giùm tại ${String(data.storeName ?? '')}.`,
      emailSubject: 'CVC — Hàng của bạn đã vào quầy bán giùm',
      emailHtml: `<p><strong>${String(data.items ?? '')}</strong> đơn vị lô <strong>${String(data.campaignName ?? '')}</strong> đã được đưa vào bán giùm tại <strong>${String(data.storeName ?? '')}</strong>. Doanh thu sẽ đối soát theo kỳ.</p>`,
      emailText: `${String(data.items ?? '')} đơn vị lô "${String(data.campaignName ?? '')}" đã vào bán giùm tại ${String(data.storeName ?? '')}.`,
    }),
  },
  // P4.36 / P5.18 — the 45-day + 3% return program (mandatory in-app + email).
  'participation.return_requested': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Đã nhận yêu cầu hoàn hàng',
      body: `Yêu cầu hoàn lô "${String(data.campaignName ?? '')}" đang chờ kiểm hàng. Giá trị tạm tính: ${String(data.amount ?? '0')} VND.`,
      emailSubject: 'CVC — Đã nhận yêu cầu hoàn hàng',
      emailHtml: `<p>CVC đã nhận yêu cầu hoàn hàng cho lô <strong>${String(data.campaignName ?? '')}</strong>. Chúng tôi sẽ kiểm hàng và báo kết quả; giá trị hoàn tạm tính <strong>${String(data.amount ?? '0')} VND</strong>.</p>`,
      emailText: `Yêu cầu hoàn hàng lô "${String(data.campaignName ?? '')}" đã được nhận; tạm tính ${String(data.amount ?? '0')} VND.`,
    }),
  },
  'return.requested': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Yêu cầu hoàn hàng mới',
      body: `Lô "${String(data.campaignName ?? '')}" có yêu cầu hoàn ${String(data.returnId ?? '')} cần kiểm hàng.`,
      emailSubject: 'CVC — Có yêu cầu hoàn hàng mới',
      emailHtml: `<p>Yêu cầu hoàn <strong>${String(data.returnId ?? '')}</strong> cho lô <strong>${String(data.campaignName ?? '')}</strong> đang chờ kiểm hàng.</p>`,
      emailText: `Yêu cầu hoàn ${String(data.returnId ?? '')} lô "${String(data.campaignName ?? '')}" chờ kiểm hàng.`,
    }),
  },
  'participation.return_inspecting': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Đang kiểm hàng hoàn',
      body: `CVC đang kiểm phần hàng hoàn của lô "${String(data.campaignName ?? '')}".`,
      emailSubject: 'CVC — Yêu cầu hoàn hàng đang được kiểm',
      emailHtml: `<p>Yêu cầu hoàn <strong>${String(data.returnId ?? '')}</strong> của lô <strong>${String(data.campaignName ?? '')}</strong> đang được kiểm hàng. Có thể mang hàng ra điểm trả.</p>`,
      emailText: `Yêu cầu hoàn ${String(data.returnId ?? '')} lô "${String(data.campaignName ?? '')}" đang kiểm hàng.`,
    }),
  },
  'participation.return_approved': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Yêu cầu hoàn đã duyệt',
      body: `Lô "${String(data.campaignName ?? '')}" được duyệt hoàn ${String(data.amount ?? '0')} VND (gồm 3% hỗ trợ).`,
      emailSubject: 'CVC — Yêu cầu hoàn hàng đã duyệt',
      emailHtml: `<p>Yêu cầu hoàn <strong>${String(data.returnId ?? '')}</strong> cho lô <strong>${String(data.campaignName ?? '')}</strong> đã duyệt. Số tiền chuyển khoản dự kiến: <strong>${String(data.amount ?? '0')} VND</strong>.</p>`,
      emailText: `Yêu cầu hoàn ${String(data.returnId ?? '')} đã duyệt, dự kiến ${String(data.amount ?? '0')} VND.`,
    }),
  },
  'participation.return_rejected': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Yêu cầu hoàn bị từ chối',
      body: `Yêu cầu hoàn lô "${String(data.campaignName ?? '')}" không được duyệt: ${String(data.reason ?? '')}.`,
      emailSubject: 'CVC — Yêu cầu hoàn hàng bị từ chối',
      emailHtml: `<p>Yêu cầu hoàn <strong>${String(data.returnId ?? '')}</strong> của lô <strong>${String(data.campaignName ?? '')}</strong> không được duyệt. Lý do: ${String(data.reason ?? 'không nêu')}.</p>`,
      emailText: `Yêu cầu hoàn ${String(data.returnId ?? '')} lô "${String(data.campaignName ?? '')}" bị từ chối: ${String(data.reason ?? 'không nêu')}.`,
    }),
  },
  'participation.return_refunded': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Đã hoàn tiền hàng trả lại',
      body: `Đã chuyển ${String(data.amount ?? '0')} VND cho yêu cầu hoàn lô "${String(data.campaignName ?? '')}" (Uỷ nhiệm chi ${String(data.transactionRef ?? '')}).`,
      emailSubject: 'CVC — Hoàn tiền hàng trả lại thành công',
      emailHtml: `<p>CVC đã chuyển <strong>${String(data.amount ?? '0')} VND</strong> cho yêu cầu hoàn <strong>${String(data.returnId ?? '')}</strong> (lô <strong>${String(data.campaignName ?? '')}</strong>) theo giao dịch ${String(data.transactionRef ?? '')}.</p>`,
      emailText: `Đã hoàn ${String(data.amount ?? '0')} VND cho yêu cầu ${String(data.returnId ?? '')}, giao dịch ${String(data.transactionRef ?? '')}.`,
    }),
  },
  'participation.return_suggested': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Hàng của bạn đã đủ điều kiện hoàn',
      body: `Lô "${String(data.campaignName ?? '')}" đã qua ${String(data.days ?? 45)} ngày — bạn có thể hoàn ${String(data.items ?? '')} đơn vị và nhận thêm 3%.`,
      emailSubject: 'CVC — Hàng đủ điều kiện hoàn 45 ngày',
      emailHtml: `<p>Bạn đang giữ <strong>${String(data.items ?? '')}</strong> đơn vị lô <strong>${String(data.campaignName ?? '')}</strong> đã quá ${String(data.days ?? 45)} ngày nhận hàng. Gửi yêu cầu hoàn để lấy lại giá trị hàng cộng thêm phần hỗ trợ.</p>`,
      emailText: `${String(data.items ?? '')} đơn vị lô "${String(data.campaignName ?? '')}" đã đủ điều kiện hoàn sau ${String(data.days ?? 45)} ngày.`,
    }),
  },
  // Security events are mandatory: always in-app + email regardless of prefs.
  'security.password_changed': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: () => ({
      title: 'Mật khẩu vừa được thay đổi',
      body: 'Nếu không phải bạn, hãy đặt lại mật khẩu ngay.',
      emailSubject: 'CVC — Mật khẩu đã được thay đổi',
      emailHtml:
        '<p>Mật khẩu tài khoản CVC của bạn vừa được thay đổi. Nếu không phải bạn, hãy đặt lại mật khẩu ngay.</p>',
      emailText:
        'Mật khẩu tài khoản CVC của bạn vừa được thay đổi. Nếu không phải bạn, hãy đặt lại mật khẩu ngay.',
    }),
  },
  // P4.7/P4.8 — sourcing requests: new request to sales, assignment, SLA.
  'sourcing.request_created': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Yêu cầu tìm nguồn mới',
      body: `${String(data.requestNo ?? '')} — ${String(data.title ?? '')} (SL: ${
        data.quantity ?? '—'
      }). Cần tiếp nhận và phân công xử lý.`,
    }),
  },
  'sourcing.request_assigned': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Bạn được phân công yêu cầu tìm nguồn',
      body: `${String(data.requestNo ?? '')} — ${String(data.title ?? '')}${
        data.slaDueAt
          ? ` (hạn xử lý: ${new Date(String(data.slaDueAt)).toLocaleString('vi-VN')})`
          : ''
      }.`,
    }),
  },
  'sourcing.sla_overdue': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Yêu cầu tìm nguồn quá hạn xử lý',
      body: `${String(data.requestNo ?? '')} — ${String(data.title ?? '')} đã quá hạn SLA. Vui lòng xử lý ngay.`,
    }),
  },
  // P4.9/P4.10 — supplier invites, incoming quotes, selection outcome.
  'sourcing.request_invited': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Bạn được mời báo giá',
      body: `${String(data.requestNo ?? '')} — ${String(data.title ?? '')}. Vào mục yêu cầu để gửi báo giá.`,
    }),
  },
  'sourcing.quote_received': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Báo giá mới cho yêu cầu của bạn',
      body: `${String(data.requestNo ?? '')} — ${String(data.title ?? '')}: ${String(
        data.unitPrice ?? '',
      )} ${String(data.currency ?? '')}.`,
    }),
  },
  'sourcing.quote_selected': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Báo giá của bạn được chọn',
      body: `${String(data.requestNo ?? '')} — ${String(data.title ?? '')}. Đơn hàng ${
        data.orderNo ? String(data.orderNo) : 'đã được tạo'
      }.`,
    }),
  },
  'sourcing.quote_rejected': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Báo giá không được chọn',
      body: `${String(data.requestNo ?? '')} — ${String(data.title ?? '')}. Cảm ơn bạn đã gửi báo giá.`,
    }),
  },
  // P4.11 — concierge rooms. Copy never names the supplier/buyer.
  'sourcing.room_opened': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Phòng thương lượng đã mở',
      body: `Yêu cầu ${String(data.requestNo ?? '')} đã được kết nối với nhà cung cấp. Vào Deal Room để trao đổi.`,
    }),
  },
  'sourcing.room_ready': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'CVC đã mở phòng thương lượng',
      body: `Yêu cầu ${String(data.requestNo ?? '')} — ${String(
        data.title ?? '',
      )}. Tiếp tục trải nghiệm trong Deal Room.`,
    }),
  },
  // P4.15 — offers and terms. Copy stays generic (no supplier/cost leak).
  'deal.offer_received': {
    channels: ['in_app'],
    render: (data) => ({
      title: data.counter ? 'Đối đề nghị giá mới' : 'Đề nghị giá mới',
      body: `Đơn giá ${String(data.unitPrice ?? '')} ${String(data.currency ?? '')} × ${String(
        data.quantity ?? '',
      )}. Vào phòng thương lượng để phản hồi.`,
    }),
  },
  'deal.offer_accepted': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Đề nghị giá đã được chấp nhận',
      body: `Đơn giá ${String(data.unitPrice ?? '')} ${String(data.currency ?? '')} đã được chấp nhận. Tổng tạm tính ${String(
        data.totalAmount ?? '',
      )} ${String(data.currency ?? '')}.`,
    }),
  },
  'deal.offer_rejected': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Đề nghị giá bị từ chối',
      body: `Đơn giá ${String(data.unitPrice ?? '')} ${String(data.currency ?? '')} không được chấp nhận. Bạn có thể đối đề nghị.`,
    }),
  },
  'deal.terms_confirm_needed': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Điều khoản đang chờ bạn xác nhận',
      body: `Bên kia đã xác nhận điều khoản phiên bản ${String(
        data.version ?? '',
      )}. Vào phòng thương lượng để xác nhận.`,
    }),
  },
  'deal.terms_locked': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Điều khoản đã được khóa',
      body: `Hai bên đã xác nhận điều khoản phiên bản ${String(
        data.version ?? '',
      )}. Đơn chuyển sang bước lấy mẫu.`,
    }),
  },
  // P4.16 — order state machine.
  'order.status_changed': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Đơn hàng đã chuyển bước',
      body: `Đơn ${String(data.orderNo ?? '')} chuyển từ ${String(data.from ?? '')} sang ${String(
        data.to ?? '',
      )}${data.reason ? ` — ${String(data.reason)}` : ''}.`,
    }),
  },
  // P4.17 — sample requests, shipping milestones and decisions.
  'sample.requested': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Yêu cầu mẫu mới',
      body: `Đơn ${String(data.orderNo ?? '')} yêu cầu mẫu ${String(
        data.sampleNo ?? '',
      )}. Vui lòng chuẩn bị và cập nhật ảnh mẫu.`,
    }),
  },
  'sample.uploaded': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Nhà cung cấp đã cập nhật mẫu',
      body: `Mẫu ${String(data.sampleNo ?? '')} (vòng ${String(
        data.round ?? '',
      )}) đã có ảnh mới. Vào đơn để kiểm tra.`,
    }),
  },
  'sample.sent': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Mẫu đã được gửi',
      body: `Mẫu ${String(data.sampleNo ?? '')} đã gửi qua ${String(data.carrier ?? '')} · ${String(
        data.trackingNo ?? '',
      )}.`,
    }),
  },
  'sample.delivered': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Mẫu đã tới nơi',
      body: `Mẫu ${String(data.sampleNo ?? '')} đã được đánh dấu giao. Vui lòng xác nhận nhận mẫu.`,
    }),
  },
  'sample.received': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Khách đã nhận mẫu',
      body: `Mẫu ${String(data.sampleNo ?? '')} đã được khách xác nhận nhận.`,
    }),
  },
  'sample.revision_requested': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Khách yêu cầu sửa mẫu',
      body: `Mẫu ${String(data.sampleNo ?? '')} cần sửa (vòng ${String(
        data.round ?? '',
      )}): ${String(data.note ?? '')}`,
    }),
  },
  'sample.approved': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Mẫu đã được duyệt',
      body: `Khách đã duyệt mẫu ${String(data.sampleNo ?? '')}. Đơn chuyển sang bước hợp đồng.`,
    }),
  },
  // P4.22 — claims. Copy never mentions supplier cost; it only references the
  // claim number, ordered/missing quantities and the refund amount.
  'claim.filed': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Khiếu nại mới',
      body: `Đơn ${String(data.orderNo ?? '')} · ${String(data.claimNo ?? '')}: ${String(
        data.type ?? '',
      )}, giá trị ${String(data.amount ?? '')} ${String(data.currency ?? '')}.`,
      emailSubject: `CVC — Khiếu nại mới ${String(data.claimNo ?? '')}`,
      emailHtml: `<p>Đơn <strong>${String(data.orderNo ?? '')}</strong> vừa phát sinh khiếu nại <strong>${String(data.claimNo ?? '')}</strong> (${String(data.type ?? '')}), giá trị <strong>${String(data.amount ?? '')} ${String(data.currency ?? '')}</strong>. Vui lòng đăng nhập CVC để xem chứng cứ và xử lý.</p>`,
      emailText: `Khiếu nại mới ${String(data.claimNo ?? '')} trên đơn ${String(data.orderNo ?? '')}: ${String(data.amount ?? '')} ${String(data.currency ?? '')}.`,
    }),
  },
  'claim.proposed': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'CVC đã đề xuất phương án xử lý',
      body: `Khiếu nại ${String(data.claimNo ?? '')}: ${String(
        data.kind ?? '',
      )}${data.amount ? ` — ${String(data.amount)} ${String(data.currency ?? '')}` : ''}. Vào đơn để chọn phương án.`,
      emailSubject: `CVC — Đề xuất xử lý khiếu nại ${String(data.claimNo ?? '')}`,
      emailHtml: `<p>Khiếu nại <strong>${String(data.claimNo ?? '')}</strong> đã có phương án đề xuất: <strong>${String(data.kind ?? '')}</strong>${data.amount ? ` (${String(data.amount)} ${String(data.currency ?? '')})` : ''}. Vui lòng vào CVC để xem chi tiết và xác nhận.</p>`,
      emailText: `Khiếu nại ${String(data.claimNo ?? '')} có phương án đề xuất: ${String(data.kind ?? '')}.`,
    }),
  },
  'claim.resolution_chosen': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Khách đã chọn phương án khiếu nại',
      body: `Khiếu nại ${String(data.claimNo ?? '')}: ${String(data.choice ?? '')}.`,
    }),
  },
  'claim.topup_delivered': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Hàng gửi bù đã tới nơi',
      body: `Khiếu nại ${String(data.claimNo ?? '')}: vui lòng xác nhận đã nhận ${String(
        data.missingQuantity ?? '',
      )} sản phẩm gửi bù.`,
    }),
  },
  'claim.topup_confirmed': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Khách đã nhận hàng gửi bù',
      body: `Khiếu nại ${String(data.claimNo ?? '')} đã được khách xác nhận. CVC có thể kết luận.`,
    }),
  },
  'claim.return_sent': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Khách đã gửi trả hàng',
      body: `Khiếu nại ${String(data.claimNo ?? '')} · ${String(data.carrier ?? '')} ${
        data.trackingNo ? `· ${String(data.trackingNo)}` : ''
      }.`,
    }),
  },
  'claim.return_received': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'CVC đã nhận hàng trả về',
      body: `Khiếu nại ${String(data.claimNo ?? '')} đang được xử lý hoàn tiền.`,
    }),
  },
  'claim.refund_executed': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'CVC đã hoàn tiền khiếu nại',
      body: `Khiếu nại ${String(data.claimNo ?? '')}: ${String(data.amount ?? '')} ${String(
        data.currency ?? '',
      )}. Vui lòng xác nhận đã nhận.`,
      emailSubject: `CVC — Đã hoàn tiền khiếu nại ${String(data.claimNo ?? '')}`,
      emailHtml: `<p>CVC đã thực hiện hoàn tiền <strong>${String(data.amount ?? '')} ${String(data.currency ?? '')}</strong> cho khiếu nại <strong>${String(data.claimNo ?? '')}</strong>. Vui lòng kiểm tra và xác nhận trên CVC.</p>`,
      emailText: `Đã hoàn tiền khiếu nại ${String(data.claimNo ?? '')}: ${String(data.amount ?? '')} ${String(data.currency ?? '')}.`,
    }),
  },
  'claim.refund_confirmed': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Khách đã nhận tiền hoàn',
      body: `Khiếu nại ${String(data.claimNo ?? '')} đã được khách xác nhận.`,
    }),
  },
  'claim.closed': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Khiếu nại đã kết luận',
      body: `Khiếu nại ${String(data.claimNo ?? '')} đã đóng (${String(data.decision ?? '')}).`,
      emailSubject: `CVC — Kết luận khiếu nại ${String(data.claimNo ?? '')}`,
      emailHtml: `<p>Khiếu nại <strong>${String(data.claimNo ?? '')}</strong> đã được kết luận và đóng: <strong>${String(data.decision ?? '')}</strong>.</p>`,
      emailText: `Khiếu nại ${String(data.claimNo ?? '')} đã đóng (${String(data.decision ?? '')}).`,
    }),
  },
  'claim.rejected': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Khiếu nại bị từ chối',
      body: `Khiếu nại ${String(data.claimNo ?? '')} không được chấp nhận${
        data.reason ? `: ${String(data.reason)}` : ''
      }.`,
      emailSubject: `CVC — Khiếu nại ${String(data.claimNo ?? '')} không được chấp nhận`,
      emailHtml: `<p>Khiếu nại <strong>${String(data.claimNo ?? '')}</strong> không được chấp nhận${data.reason ? `. Lý do: <strong>${String(data.reason)}</strong>` : ''}.</p>`,
      emailText: `Khiếu nại ${String(data.claimNo ?? '')} bị từ chối${data.reason ? `: ${String(data.reason)}` : ''}.`,
    }),
  },
  'claim.withdrawn': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Khiếu nại đã được rút',
      body: `Khiếu nại ${String(data.claimNo ?? '')} đã được khách rút.`,
    }),
  },
  // P4.26 — withdrawals: request → approval → manual bank transfer.
  'withdrawal.requested': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Yêu cầu rút tiền mới',
      body: `Yêu cầu ${String(data.withdrawalNo ?? '')} rút ${String(data.amount ?? '')} ${
        data.currency ?? ''
      } đang chờ duyệt. Nội dung chuyển khoản: ${String(data.referenceCode ?? '')}.`,
    }),
  },
  'withdrawal.approval_pending': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Yêu cầu rút tiền cần duyệt lớp 2',
      body: `Yêu cầu ${String(data.withdrawalNo ?? '')} (${String(data.amount ?? '')} ${
        data.currency ?? ''
      }) đã được duyệt lớp 1, cần admin tài chính khác duyệt tiếp.`,
    }),
  },
  'withdrawal.approved': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Yêu cầu rút tiền đã được duyệt',
      body: `Yêu cầu ${String(data.withdrawalNo ?? '')} rút ${String(data.amount ?? '')} ${
        data.currency ?? ''
      } đã được duyệt. CVC sẽ chuyển khoản thủ công và cập nhật minh chứng.`,
      emailSubject: `CVC — Yêu cầu rút tiền ${String(data.withdrawalNo ?? '')} đã được duyệt`,
      emailHtml: `<p>Yêu cầu rút tiền <strong>${String(data.withdrawalNo ?? '')}</strong> (${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}) đã được duyệt. CVC sẽ chuyển khoản thủ công và gửi ảnh minh chứng chi.</p>`,
      emailText: `Yêu cầu rút tiền ${String(data.withdrawalNo ?? '')} (${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}) đã được duyệt.`,
    }),
  },
  'withdrawal.rejected': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Yêu cầu rút tiền bị từ chối',
      body: `Yêu cầu ${String(data.withdrawalNo ?? '')} bị từ chối${
        data.reason ? `: ${String(data.reason)}` : ''
      }. Số tiền đã được hoàn về ví khả dụng.`,
      emailSubject: `CVC — Yêu cầu rút tiền ${String(data.withdrawalNo ?? '')} bị từ chối`,
      emailHtml: `<p>Yêu cầu rút tiền <strong>${String(data.withdrawalNo ?? '')}</strong> bị từ chối${data.reason ? `: <strong>${String(data.reason)}</strong>` : ''}. Số tiền tạm giữ đã được hoàn lại về số dư khả dụng trong ví của bạn.</p>`,
      emailText: `Yêu cầu rút tiền ${String(data.withdrawalNo ?? '')} bị từ chối${data.reason ? `: ${String(data.reason)}` : ''}.`,
    }),
  },
  'withdrawal.paid': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'CVC đã chuyển tiền rút',
      body: `Yêu cầu ${String(data.withdrawalNo ?? '')} rút ${String(data.amount ?? '')} ${
        data.currency ?? ''
      } đã được chuyển khoản (mã giao dịch ${String(data.transactionRef ?? '')}).`,
      emailSubject: `CVC — Đã chuyển khoản yêu cầu rút tiền ${String(data.withdrawalNo ?? '')}`,
      emailHtml: `<p>CVC đã chuyển khoản <strong>${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}</strong> cho yêu cầu rút tiền <strong>${String(data.withdrawalNo ?? '')}</strong> (mã giao dịch <strong>${String(data.transactionRef ?? '')}</strong>). Vui lòng mở CVC để xem ảnh minh chứng chi và xác nhận.</p>`,
      emailText: `Đã chuyển khoản rút tiền ${String(data.withdrawalNo ?? '')}: ${String(data.amount ?? '')} ${String(data.currency ?? 'VND')} (mã GD ${String(data.transactionRef ?? '')}).`,
    }),
  },
  'withdrawal.cancelled': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Yêu cầu rút tiền đã hủy',
      body: `Yêu cầu ${String(data.withdrawalNo ?? '')} đã bị hủy${
        data.reason ? `: ${String(data.reason)}` : ''
      }. Số tiền đã được hoàn về ví khả dụng.`,
    }),
  },
  // P5.4/P5.5 — electronic contracts. Sent/reminder/signed/expired/rejected are
  // mandatory enough to include email because signing deadlines are legal.
  'contract.sent': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Hợp đồng đang chờ bạn ký',
      body: `Hợp đồng "${String(data.contractName ?? '')}" (${String(data.contractCode ?? '')}) đã được gửi. Vui lòng ký trước hạn.`,
      emailSubject: 'CVC — Hợp đồng đang chờ bạn ký',
      emailHtml: `<p>Hợp đồng <strong>${String(data.contractName ?? '')}</strong> (mã ${String(data.contractCode ?? '')}) đã được gửi tới bạn. Vui lòng mở CVC để xem và ký trước hạn.</p>`,
      emailText: `Hợp đồng "${String(data.contractName ?? '')}" (${String(data.contractCode ?? '')}) đang chờ bạn ký.`,
    }),
  },
  'contract.reminder': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Nhắc ký hợp đồng',
      body: `Hợp đồng "${String(data.contractName ?? '')}" (${String(data.contractCode ?? '')}) vẫn đang chờ chữ ký của bạn. Hạn ký: ${String(data.expiresAt ?? '')}.`,
      emailSubject: 'CVC — Nhắc ký hợp đồng',
      emailHtml: `<p>Hợp đồng <strong>${String(data.contractName ?? '')}</strong> (mã ${String(data.contractCode ?? '')}) vẫn đang chờ chữ ký của bạn. Hạn ký: <strong>${String(data.expiresAt ?? '')}</strong>.</p>`,
      emailText: `Nhắc ký hợp đồng "${String(data.contractName ?? '')}" (${String(data.contractCode ?? '')}). Hạn ký: ${String(data.expiresAt ?? '')}.`,
    }),
  },
  'contract.signed': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Hợp đồng đã được ký đầy đủ',
      body: `Hợp đồng "${String(data.contractName ?? '')}" (${String(data.contractCode ?? '')}) đã có đủ chữ ký của các bên.`,
      emailSubject: 'CVC — Hợp đồng đã được ký đầy đủ',
      emailHtml: `<p>Hợp đồng <strong>${String(data.contractName ?? '')}</strong> (mã ${String(data.contractCode ?? '')}) đã có đủ chữ ký của các bên và có hiệu lực.</p>`,
      emailText: `Hợp đồng "${String(data.contractName ?? '')}" đã có đủ chữ ký.`,
    }),
  },
  'contract.party_signed': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Một bên đã ký hợp đồng',
      body: `Hợp đồng "${String(data.contractName ?? '')}": ${String(data.partyName ?? 'một bên')} đã ký. Còn bên khác chưa hoàn tất.`,
    }),
  },
  'contract.party_confirmed': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Chữ ký của bạn đã được xác nhận',
      body: `Hợp đồng "${String(data.contractName ?? '')}" đã ghi nhận chữ ký của bạn.`,
    }),
  },
  'contract.rejected': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Hợp đồng bị từ chối/hủy',
      body: `Hợp đồng "${String(data.contractName ?? '')}" không được tiếp tục. Lý do: ${String(data.reason ?? 'không nêu')}.`,
      emailSubject: 'CVC — Hợp đồng bị từ chối/hủy',
      emailHtml: `<p>Hợp đồng <strong>${String(data.contractName ?? '')}</strong> không được tiếp tục. Lý do: ${String(data.reason ?? 'không nêu')}.</p>`,
      emailText: `Hợp đồng "${String(data.contractName ?? '')}" bị từ chối/hủy: ${String(data.reason ?? 'không nêu')}.`,
    }),
  },
  'contract.expired': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Hợp đồng quá hạn ký',
      body: `Hợp đồng "${String(data.contractName ?? '')}" (${String(data.contractCode ?? '')}) đã quá hạn ký và chuyển trạng thái hết hạn. Bước trước đó được khôi phục để xử lý lại.`,
      emailSubject: 'CVC — Hợp đồng quá hạn ký',
      emailHtml: `<p>Hợp đồng <strong>${String(data.contractName ?? '')}</strong> (mã ${String(data.contractCode ?? '')}) đã quá hạn ký. Các bước trước đó được khôi phục để hai bên xử lý lại.</p>`,
      emailText: `Hợp đồng "${String(data.contractName ?? '')}" (${String(data.contractCode ?? '')}) đã quá hạn ký.`,
    }),
  },
  'contract.needs_action': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'vContract cần thao tác',
      body: `Hợp đồng "${String(data.contractName ?? '')}" (${String(data.contractCode ?? '')}) cần xử lý: ${String(data.action ?? '')}.`,
      emailSubject: `CVC — Hợp đồng ${String(data.contractCode ?? '')} cần ký/phê duyệt`,
      emailHtml: `<p>Hợp đồng <strong>${String(data.contractName ?? '')}</strong> (${String(data.contractCode ?? '')}) đang chờ thao tác: <strong>${String(data.action ?? '')}</strong>.</p>`,
      emailText: `Hợp đồng "${String(data.contractName ?? '')}" (${String(data.contractCode ?? '')}) cần xử lý: ${String(data.action ?? '')}.`,
    }),
  },
  // P4.39/P4.40 — retail (bán giùm): catalog registration, cooperation
  // agreement and the deposit proof flow.
  'retail.registration_created': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Đã ghi nhận đăng ký nhận bán',
      body: `Bạn đăng ký ${String(data.quantity ?? '')} đơn vị "${String(data.productName ?? '')}" tại ${String(data.storeName ?? '')}. Vui lòng chờ admin duyệt để ký thỏa thuận.`,
      emailSubject: 'CVC — Đã ghi nhận đăng ký nhận bán',
      emailHtml: `<p>Bạn đã đăng ký <strong>${String(data.quantity ?? '')}</strong> đơn vị <strong>${String(data.productName ?? '')}</strong> tại <strong>${String(data.storeName ?? '')}</strong>. CVC sẽ duyệt đăng ký và gửi thỏa thuận hợp tác để bạn ký.</p>`,
      emailText: `Đã ghi nhận đăng ký ${String(data.quantity ?? '')} đơn vị "${String(data.productName ?? '')}" tại ${String(data.storeName ?? '')}.`,
    }),
  },
  'retail.registration_pending_approval': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Đăng ký nhận bán mới cần duyệt',
      body: `${String(data.registrationNo ?? '')} — ${String(data.quantity ?? '')} đơn vị "${String(data.productName ?? '')}" tại ${String(data.storeName ?? '')} (${String(data.retailerEmail ?? '')}).`,
    }),
  },
  'retail.registration_approved': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Đăng ký nhận bán đã được duyệt',
      body: `Đăng ký ${String(data.quantity ?? '')} đơn vị "${String(data.productName ?? '')}" tại ${String(data.storeName ?? '')} đã được duyệt. Vui lòng ký thỏa thuận hợp tác.`,
      emailSubject: 'CVC — Đăng ký nhận bán đã được duyệt',
      emailHtml: `<p>Đăng ký <strong>${String(data.quantity ?? '')}</strong> đơn vị <strong>${String(data.productName ?? '')}</strong> tại <strong>${String(data.storeName ?? '')}</strong> đã được duyệt. Ký thỏa thuận hợp tác để tiếp tục.</p>`,
      emailText: `Đăng ký ${String(data.quantity ?? '')} đơn vị "${String(data.productName ?? '')}" đã được duyệt. Vui lòng ký thỏa thuận.`,
    }),
  },
  'retail.registration_rejected': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Đăng ký nhận bán bị từ chối',
      body: `Đăng ký "${String(data.productName ?? '')}" tại ${String(data.storeName ?? '')} bị từ chối: ${String(data.reason ?? '')}. Số lượng đã được nhả lại.`,
      emailSubject: 'CVC — Đăng ký nhận bán bị từ chối',
      emailHtml: `<p>Đăng ký <strong>${String(data.quantity ?? '')}</strong> đơn vị <strong>${String(data.productName ?? '')}</strong> tại <strong>${String(data.storeName ?? '')}</strong> bị từ chối. Lý do: ${String(data.reason ?? 'không nêu')}. Số lượng đã được nhả lại cho mặt hàng.</p>`,
      emailText: `Đăng ký "${String(data.productName ?? '')}" bị từ chối: ${String(data.reason ?? 'không nêu')}.`,
    }),
  },
  'retail.registration_signed': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Đã ký thỏa thuận nhận bán',
      body: `Bạn đã ký thỏa thuận ${String(data.quantity ?? '')} đơn vị "${String(data.productName ?? '')}". Nộp đặt cọc ${String(data.depositAmount ?? '')} VND để kích hoạt.`,
      emailSubject: 'CVC — Cần nộp đặt cọc nhận bán',
      emailHtml: `<p>Bạn đã ký thỏa thuận nhận bán <strong>${String(data.quantity ?? '')}</strong> đơn vị <strong>${String(data.productName ?? '')}</strong>. Vui lòng nộp đặt cọc <strong>${String(data.depositAmount ?? '')} VND</strong> và tải ảnh minh chứng để CVC duyệt.</p>`,
      emailText: `Đã ký thỏa thuận nhận bán "${String(data.productName ?? '')}". Nộp đặt cọc ${String(data.depositAmount ?? '')} VND.`,
    }),
  },
  'retail.registration_active': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Đăng ký nhận bán đã kích hoạt',
      body: `Đăng ký ${String(data.quantity ?? '')} đơn vị "${String(data.productName ?? '')}" tại ${String(data.storeName ?? '')} đã ACTIVE. CVC sẽ điều phối hàng.`,
      emailSubject: 'CVC — Đăng ký nhận bán đã kích hoạt',
      emailHtml: `<p>Đăng ký <strong>${String(data.quantity ?? '')}</strong> đơn vị <strong>${String(data.productName ?? '')}</strong> tại <strong>${String(data.storeName ?? '')}</strong> đã được kích hoạt. CVC sẽ liên hệ điều phối hàng.</p>`,
      emailText: `Đăng ký ${String(data.quantity ?? '')} đơn vị "${String(data.productName ?? '')}" đã kích hoạt.`,
    }),
  },
  'retail.registration_cancelled': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Đăng ký nhận bán đã hủy',
      body: `Đăng ký "${String(data.productName ?? '')}" đã hủy (${String(data.reason ?? 'không nêu')}). Số lượng đã được nhả lại.`,
      emailSubject: 'CVC — Đăng ký nhận bán đã hủy',
      emailHtml: `<p>Đăng ký <strong>${String(data.quantity ?? '')}</strong> đơn vị <strong>${String(data.productName ?? '')}</strong> đã hủy. Lý do: ${String(data.reason ?? 'không nêu')}. Số lượng đã được nhả lại.</p>`,
      emailText: `Đăng ký "${String(data.productName ?? '')}" đã hủy: ${String(data.reason ?? 'không nêu')}.`,
    }),
  },
  'retail.deposit_submitted': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Cần duyệt minh chứng đặt cọc nhận bán',
      body: `${String(data.registrationNo ?? '')} · ${String(data.paymentNo ?? '')}: ${String(data.amount ?? '')} VND (mã ${String(data.referenceCode ?? '')}) từ ${String(data.retailerEmail ?? '')}.`,
      emailSubject: `CVC — Cần duyệt minh chứng đặt cọc ${String(data.registrationNo ?? '')}`,
      emailHtml: `<p>Đăng ký nhận bán <strong>${String(data.registrationNo ?? '')}</strong> vừa nộp minh chứng đặt cọc <strong>${String(data.amount ?? '')} VND</strong> (mã <strong>${String(data.referenceCode ?? '')}</strong>).</p>`,
      emailText: `Cần duyệt minh chứng đặt cọc ${String(data.registrationNo ?? '')}: ${String(data.amount ?? '')} VND.`,
    }),
  },
  'retail.deposit_approved': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Đặt cọc nhận bán đã được duyệt',
      body: `CVC đã nhận ${String(data.amountPaid ?? '')} VND đặt cọc cho "${String(data.productName ?? '')}" tại ${String(data.storeName ?? '')}. Trạng thái: ${String(data.status ?? '')}.`,
      emailSubject: 'CVC — Đặt cọc nhận bán đã được duyệt',
      emailHtml: `<p>Khoản đặt cọc <strong>${String(data.amountPaid ?? '')} VND</strong> cho <strong>${String(data.productName ?? '')}</strong> tại <strong>${String(data.storeName ?? '')}</strong> đã được duyệt. Trạng thái đăng ký: <strong>${String(data.status ?? '')}</strong>.</p>`,
      emailText: `Đặt cọc ${String(data.amountPaid ?? '')} VND cho "${String(data.productName ?? '')}" đã được duyệt (${String(data.status ?? '')}).`,
    }),
  },
  'retail.deposit_follow_up': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Cần nộp bổ sung đặt cọc nhận bán',
      body: `Đăng ký "${String(data.productName ?? '')}" còn thiếu ${String(data.missingAmount ?? '')} VND đặt cọc.`,
    }),
  },
  'retail.deposit_rejected': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Minh chứng đặt cọc bị từ chối',
      body: `Minh chứng đặt cọc cho "${String(data.productName ?? '')}" bị từ chối: ${String(data.reason ?? '')}. Vui lòng nộp lại.`,
      emailSubject: 'CVC — Cần nộp lại minh chứng đặt cọc',
      emailHtml: `<p>Minh chứng đặt cọc cho <strong>${String(data.productName ?? '')}</strong> bị từ chối: ${String(data.reason ?? 'không nêu')}. Bạn có thể nộp lại ảnh minh chứng khác.</p>`,
      emailText: `Minh chứng đặt cọc "${String(data.productName ?? '')}" bị từ chối: ${String(data.reason ?? 'không nêu')}.`,
    }),
  },
  // P4.41 — store-to-store transfer notifications: incoming, clean receipt and
  // the mandatory short-receipt warning.
  'retail.transfer_incoming': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Có hàng đang chuyển đến điểm bán',
      body: `${String(data.fromStoreName ?? '')} đang chuyển ${String(data.quantity ?? '')} đơn vị "${String(data.productName ?? '')}" tới điểm bán của bạn.`,
      emailSubject: 'CVC — Có hàng đang chuyển đến điểm bán',
      emailHtml: `<p><strong>${String(data.fromStoreName ?? '')}</strong> đang chuyển <strong>${String(data.quantity ?? '')}</strong> đơn vị <strong>${String(data.productName ?? '')}</strong> tới điểm bán của bạn. Vui lòng xác nhận khi nhận hàng.</p>`,
      emailText: `${String(data.fromStoreName ?? '')} đang chuyển ${String(data.quantity ?? '')} đơn vị "${String(data.productName ?? '')}" tới điểm bán của bạn.`,
    }),
  },
  'retail.transfer_received': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Điểm bán đã nhận hàng chuyển',
      body: `${String(data.toStoreName ?? '')} đã nhận ${String(data.quantity ?? '')} đơn vị "${String(data.productName ?? '')}".`,
      emailSubject: 'CVC — Điểm bán đã nhận hàng chuyển',
      emailHtml: `<p><strong>${String(data.toStoreName ?? '')}</strong> đã xác nhận nhận <strong>${String(data.quantity ?? '')}</strong> đơn vị <strong>${String(data.productName ?? '')}</strong>.</p>`,
      emailText: `${String(data.toStoreName ?? '')} đã nhận ${String(data.quantity ?? '')} đơn vị "${String(data.productName ?? '')}".`,
    }),
  },
  'retail.transfer_discrepancy': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Cảnh báo: chuyển hàng bị thiếu khi nhận',
      body: `Chuyển ${String(data.quantity ?? '')} đơn vị "${String(data.productName ?? '')}" từ ${String(data.fromStoreName ?? '')} tới ${String(data.toStoreName ?? '')}: chỉ nhận ${String(data.receivedQuantity ?? '')}, thiếu ${String(data.discrepancyQuantity ?? '')}. Vui lòng kiểm tra.`,
      emailSubject: 'CVC — Cảnh báo chuyển hàng bị thiếu',
      emailHtml: `<p>Chuyển <strong>${String(data.quantity ?? '')}</strong> đơn vị <strong>${String(data.productName ?? '')}</strong> từ <strong>${String(data.fromStoreName ?? '')}</strong> tới <strong>${String(data.toStoreName ?? '')}</strong> chỉ nhận được <strong>${String(data.receivedQuantity ?? '')}</strong>, thiếu <strong>${String(data.discrepancyQuantity ?? '')}</strong>. Hàng thiếu đã được ghi nhận vào quỹ chênh lệch để xử lý.</p>`,
      emailText: `Chuyển ${String(data.quantity ?? '')} đơn vị "${String(data.productName ?? '')}" từ ${String(data.fromStoreName ?? '')} tới ${String(data.toStoreName ?? '')} thiếu ${String(data.discrepancyQuantity ?? '')}.`,
    }),
  },
  // P4.43 — inventory adjustment/restock requests reach ops.
  'inventory.adjustment_requested': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Có yêu cầu điều chỉnh tồn kho',
      body: `${String(data.storeName ?? '')}: điều chỉnh ${String(data.quantity ?? '')} đơn vị đang chờ duyệt.`,
      emailText: `${String(data.storeName ?? '')}: điều chỉnh ${String(data.quantity ?? '')} đơn vị đang chờ duyệt.`,
    }),
  },
  'inventory.restock_requested': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Điểm bán đề nghị tái nhập hàng',
      body: `${String(data.storeName ?? '')} đề nghị bổ sung ${String(data.quantity ?? '')} đơn vị "${String(data.productName ?? '')}".`,
      emailText: `${String(data.storeName ?? '')} đề nghị bổ sung ${String(data.quantity ?? '')} đơn vị "${String(data.productName ?? '')}".`,
    }),
  },
  // P4.44 — settlement lifecycle.
  'retail.settlement_ready': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Có kỳ đối soát mới',
      body: `Kỳ ${String(data.periodStart ?? '')} – ${String(data.periodEnd ?? '')}: cần nộp ${String(data.amountDue ?? '')} VND, được hưởng ${String(data.retailerEarning ?? '')} VND.`,
      emailSubject: 'CVC — Kỳ đối soát bán giùm',
      emailText: `Kỳ ${String(data.periodStart ?? '')} – ${String(data.periodEnd ?? '')}: cần nộp ${String(data.amountDue ?? '')} VND, được hưởng ${String(data.retailerEarning ?? '')} VND.`,
    }),
  },
  'retail.settlement_confirmed': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Điểm bán đã xác nhận đối soát',
      body: `Đối soát ${String(data.settlementNo ?? '')} đã được điểm bán xác nhận, chờ duyệt.`,
      emailText: `Đối soát ${String(data.settlementNo ?? '')} đã được điểm bán xác nhận, chờ duyệt.`,
    }),
  },
  'retail.settlement_disputed': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Điểm bán mở tranh chấp đối soát',
      body: `Đối soát ${String(data.settlementNo ?? '')} bị tranh chấp: ${String(data.reason ?? '')}.`,
      emailSubject: 'CVC — Tranh chấp kỳ đối soát',
      emailText: `Đối soát ${String(data.settlementNo ?? '')} bị tranh chấp: ${String(data.reason ?? '')}.`,
    }),
  },
  'retail.settlement_approved': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Kỳ đối soát đã được duyệt',
      body: `Đối soát ${String(data.settlementNo ?? '')} đã được duyệt: cần nộp ${String(data.amountDue ?? '')} VND, được hưởng ${String(data.retailerEarning ?? '')} VND.`,
      emailSubject: 'CVC — Kỳ đối soát đã được duyệt',
      emailText: `Đối soát ${String(data.settlementNo ?? '')} đã được duyệt: cần nộp ${String(data.amountDue ?? '')} VND.`,
    }),
  },
  'retail.settlement_paid': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Đã ghi nhận nộp tiền đối soát',
      body: `Đối soát ${String(data.settlementNo ?? '')}: đã ghi nhận ${String(data.amountDue ?? '')} VND (mã ${String(data.transactionRef ?? '')}).`,
      emailSubject: 'CVC — Đã ghi nhận nộp tiền đối soát',
      emailText: `Đối soát ${String(data.settlementNo ?? '')}: đã ghi nhận ${String(data.amountDue ?? '')} VND.`,
    }),
  },
  // P4.45 — store return/exchange lifecycle.
  'retail.return_requested': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Có yêu cầu trả/đổi hàng',
      body: `${String(data.storeName ?? '')} gửi yêu cầu trả hàng ${String(data.refundAmount ?? '')} VND: ${String(data.reason ?? '')}.`,
      emailText: `${String(data.storeName ?? '')} gửi yêu cầu trả hàng ${String(data.refundAmount ?? '')} VND.`,
    }),
  },
  'retail.return_approved': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Yêu cầu trả hàng đã được duyệt',
      body: `Yêu cầu ${String(data.returnNo ?? '')} được duyệt (${String(data.resolution ?? '')}), giá trị ${String(data.refundAmount ?? '')} VND.`,
      emailSubject: 'CVC — Yêu cầu trả hàng đã được duyệt',
      emailText: `Yêu cầu ${String(data.returnNo ?? '')} được duyệt (${String(data.resolution ?? '')}).`,
    }),
  },
  'retail.return_rejected': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Yêu cầu trả hàng bị từ chối',
      body: `Yêu cầu ${String(data.returnNo ?? '')} bị từ chối: ${String(data.reason ?? '')}.`,
      emailSubject: 'CVC — Yêu cầu trả hàng bị từ chối',
      emailText: `Yêu cầu ${String(data.returnNo ?? '')} bị từ chối: ${String(data.reason ?? '')}.`,
    }),
  },
  // P4.25 — mandatory money-integrity alert for finance admins.
  'money.conservation_mismatch': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Cảnh báo: kiểm tra bảo toàn tiền không khớp',
      body: `Lúc ${String(data.checkedAt ?? '')}, tổng nợ ${String(
        data.debitTotal ?? '',
      )} / tổng có ${String(data.creditTotal ?? '')}, ${String(
        data.walletMismatches ?? 0,
      )} ví lệch sổ cái. Rút tiền đang tạm khóa đến khi kiểm tra lại khớp.`,
      emailSubject: 'CVC — Cảnh báo bảo toàn tiền (khóa rút tiền tạm thời)',
      emailHtml:
        '<p>Kiểm tra bảo toàn tiền phát hiện chênh lệch. Hệ thống đã tạm khóa thao tác rút tiền và gửi cảnh báo cho admin tài chính. Vui lòng đối chiếu sổ cái và ví.</p>',
      emailText:
        'Kiểm tra bảo toàn tiền phát hiện chênh lệch. Hệ thống đã tạm khóa thao tác rút tiền. Vui lòng đối chiếu sổ cái và ví.',
    }),
  },
  // P4.27 — daily nudge while bank statement items are still open.
  'reconciliation.daily_reminder': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Đối soát sao kê còn dòng chưa xử lý',
      body: `Còn ${String(data.openItems ?? 0)} dòng đối soát chưa xử lý (${String(
        data.missing ?? 0,
      )} chứng từ chưa thấy tiền, ${String(data.unmatched ?? 0)} tiền về chưa khớp). Vào mục đối soát để kiểm tra.`,
    }),
  },
  // P4.46 — thresholds crossed during a field inspection visit.
  'inspection.discrepancy_reported': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Kiểm tra thực địa phát hiện chênh lệch',
      body: `${String(data.storeName ?? 'Điểm bán')} lệch ${String(
        data.difference ?? 0,
      )} đơn vị (kiểm đếm ${String(data.totalCounted ?? 0)} / hệ thống ${String(
        data.totalSystem ?? 0,
      )}).${data.investigation ? ' Đã mở điều tra và tạo điều chỉnh chờ duyệt.' : ''}`,
    }),
  },
  'inspection.investigation_opened': {
    channels: ['in_app'],
    mandatory: true,
    render: (data) => ({
      title: 'Mở điều tra chênh lệch tồn kho',
      body: `Chênh lệch lớn tại ${String(data.storeName ?? 'điểm bán')} (${String(
        data.difference ?? 0,
      )} đơn vị). Yêu cầu điều chỉnh ${String(data.adjustmentId ?? '')} đang chờ duyệt.`,
    }),
  },
  // P4.47 — QC result and failure handling.
  'qc.failed': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Lô hàng không đạt QC',
      body: `Lô "${String(data.campaignName ?? data.lotNo ?? '')}" không đạt QC. Lỗi phát hiện: ${String(
        data.defectSummary ?? 'xem chi tiết báo cáo',
      )}.`,
      emailSubject: 'CVC — Lô hàng không đạt QC',
      emailText: `Lô "${String(data.campaignName ?? data.lotNo ?? '')}" không đạt QC.`,
    }),
  },
  'qc.decision': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => {
      const labels: Record<string, string> = {
        REMEDY: 'yêu cầu nhà cung cấp khắc phục',
        DISCOUNT: 'giảm giá lô hàng',
        REJECT_LOT: 'từ chối lô hàng',
        COMPENSATION: 'yêu cầu bồi hoàn',
      };
      const label = labels[String(data.decision ?? '')] ?? 'xử lý lỗi QC';
      return {
        title: 'Quyết định xử lý lỗi QC',
        body: `Lô "${String(data.campaignName ?? data.lotNo ?? '')}": ${label}. ${String(
          data.note ?? '',
        )}`.trim(),
        emailSubject: 'CVC — Quyết định xử lý lỗi QC',
        emailText: `Lô "${String(data.campaignName ?? data.lotNo ?? '')}": ${label}.`,
      };
    },
  },
  // P4.50 — funding referral. Copy always reminds the applicant that CVC is
  // not a credit institution and only forwards the file to an appraisal party.
  'funding.application_submitted': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Hồ sơ hỗ trợ vốn mới',
      body: `Hồ sơ ${String(data.applicationNo ?? '')} của ${String(
        data.businessName ?? '',
      )} — ${String(data.amount ?? '')} ${String(data.currency ?? '')}. Cần thẩm định và chuyển đối tác.`,
    }),
  },
  'funding.application_reviewing': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Hồ sơ hỗ trợ vốn đang được thẩm định',
      body: `Hồ sơ ${String(data.applicationNo ?? '')} đang được CVC kiểm tra. CVC không phải tổ chức cấp tín dụng và không cam kết cấp vốn.`,
    }),
  },
  'funding.application_need_more_docs': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Cần bổ sung tài liệu hồ sơ hỗ trợ vốn',
      body: `Hồ sơ ${String(data.applicationNo ?? '')}: ${String(
        data.note ?? 'vui lòng bổ sung tài liệu theo yêu cầu',
      )}`,
      emailSubject: 'CVC — Cần bổ sung tài liệu hồ sơ hỗ trợ vốn',
      emailText: `Hồ sơ ${String(data.applicationNo ?? '')}: ${String(data.note ?? '')}`,
    }),
  },
  'funding.application_resubmitted': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Hồ sơ hỗ trợ vốn đã bổ sung tài liệu',
      body: `Hồ sơ ${String(data.applicationNo ?? '')} vừa được bổ sung tài liệu và quay lại bước thẩm định.`,
    }),
  },
  'funding.application_forwarded': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Hồ sơ đã được chuyển tới bên thẩm định',
      body: `Hồ sơ ${String(data.applicationNo ?? '')} đã được chuyển tới ${String(
        data.partnerName ?? 'đối tác thẩm định',
      )}. CVC không phải tổ chức cấp tín dụng; kết quả do bên thẩm định quyết định.`,
      emailSubject: 'CVC — Hồ sơ hỗ trợ vốn đã chuyển bên thẩm định',
      emailText: `Hồ sơ ${String(data.applicationNo ?? '')} đã chuyển tới ${String(
        data.partnerName ?? 'đối tác thẩm định',
      )}.`,
    }),
  },
  'funding.application_decided': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => {
      const approved = String(data.decision ?? '') === 'APPROVED';
      return {
        title: approved ? 'Bên thẩm định chấp thuận hồ sơ' : 'Bên thẩm định từ chối hồ sơ',
        body: `Hồ sơ ${String(data.applicationNo ?? '')}: ${approved ? 'được chấp thuận' : 'bị từ chối'}. ${String(
          data.note ?? '',
        )}`.trim(),
        emailSubject: 'CVC — Kết quả thẩm định hồ sơ hỗ trợ vốn',
        emailText: `Hồ sơ ${String(data.applicationNo ?? '')}: ${
          approved ? 'được chấp thuận' : 'bị từ chối'
        }.`,
      };
    },
  },
  // P4.51 — showroom booking, confirmation, reschedule, cancellation and the
  // reminder sweep.
  'showroom.visit_requested': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Đã nhận yêu cầu đặt lịch tham quan',
      body: `CVC đã nhận lịch tham quan ${new Date(String(data.scheduledAt ?? '')).toLocaleString(
        'vi-VN',
      )} cho ${String(data.partySize ?? 1)} người. Vui lòng chờ xác nhận.`,
    }),
  },
  'showroom.visit_admin_new': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Lịch tham quan mới cần duyệt',
      body: `${String(data.bookerEmail ?? '')} đặt ${new Date(
        String(data.scheduledAt ?? ''),
      ).toLocaleString('vi-VN')} · ${String(data.partySize ?? 1)} người${
        data.storeName ? ` · ${String(data.storeName)}` : ''
      }. Mục đích: ${String(data.purpose ?? '—')}.`,
    }),
  },
  'showroom.visit_confirmed': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Lịch tham quan đã được xác nhận',
      body: `CVC đã xác nhận lịch tham quan ${new Date(
        String(data.scheduledAt ?? ''),
      ).toLocaleString('vi-VN')} cho ${String(data.partySize ?? 1)} người${
        data.storeName ? ` tại ${String(data.storeName)}` : ''
      }.`,
      emailSubject: 'CVC — Lịch tham quan showroom đã được xác nhận',
      emailText: `Lịch tham quan ${new Date(String(data.scheduledAt ?? '')).toLocaleString(
        'vi-VN',
      )} đã được xác nhận.`,
    }),
  },
  'showroom.visit_rescheduled': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Lịch tham quan đã được đổi giờ',
      body: `Lịch tham quan được chuyển từ ${new Date(
        String(data.previousScheduledAt ?? ''),
      ).toLocaleString('vi-VN')} sang ${new Date(String(data.scheduledAt ?? '')).toLocaleString(
        'vi-VN',
      )} cho ${String(data.partySize ?? 1)} người.`,
      emailSubject: 'CVC — Lịch tham quan showroom đã đổi giờ',
      emailText: `Lịch tham quan mới: ${new Date(String(data.scheduledAt ?? '')).toLocaleString(
        'vi-VN',
      )} (${String(data.partySize ?? 1)} người).`,
    }),
  },
  'showroom.visit_cancelled': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Lịch tham quan đã bị hủy',
      body: `Lịch tham quan ${new Date(String(data.scheduledAt ?? '')).toLocaleString(
        'vi-VN',
      )} đã bị hủy${data.reason ? `: ${String(data.reason)}` : ''}.`,
      emailSubject: 'CVC — Lịch tham quan showroom đã bị hủy',
      emailText: `Lịch tham quan đã bị hủy${data.reason ? `: ${String(data.reason)}` : ''}.`,
    }),
  },
  'showroom.visit_cancelled_by_booker': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Người đặt đã hủy lịch tham quan',
      body: `${String(data.bookerEmail ?? '')} đã hủy lịch ${new Date(
        String(data.scheduledAt ?? ''),
      ).toLocaleString('vi-VN')}${data.reason ? `: ${String(data.reason)}` : ''}.`,
    }),
  },
  'showroom.visit_reminder': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Nhắc lịch tham quan showroom',
      body: `Bạn có lịch tham quan ${new Date(String(data.scheduledAt ?? '')).toLocaleString(
        'vi-VN',
      )} cho ${String(data.partySize ?? 1)} người${
        data.storeName ? ` tại ${String(data.storeName)}` : ''
      }. Vui lòng đến đúng giờ.`,
      emailSubject: 'CVC — Nhắc lịch tham quan showroom',
      emailText: `Nhắc lịch tham quan ${new Date(String(data.scheduledAt ?? '')).toLocaleString(
        'vi-VN',
      )}.`,
    }),
  },
  // P4.52 — support ticket notifications for users and CVC staff.
  'support.ticket_created': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Ticket hỗ trợ mới',
      body: `${String(data.ticketNo ?? '')} — ${String(data.subject ?? '')} (${String(
        data.priority ?? 'NORMAL',
      )}) từ ${String(data.userEmail ?? '')}.`,
    }),
  },
  'support.ticket_assigned': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Bạn được phân công ticket hỗ trợ',
      body: `${String(data.ticketNo ?? '')} — ${String(data.subject ?? '')} (${String(
        data.priority ?? 'NORMAL',
      )}).`,
    }),
  },
  'support.ticket_user_replied': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Người dùng trả lời ticket hỗ trợ',
      body: `${String(data.ticketNo ?? '')} — ${String(data.subject ?? '')} từ ${String(
        data.userEmail ?? '',
      )}.`,
    }),
  },
  'support.ticket_replied': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'CVC đã trả lời ticket hỗ trợ',
      body: `${String(data.ticketNo ?? '')} — ${String(
        data.subject ?? '',
      )}. Vào mục hỗ trợ để xem phản hồi.`,
    }),
  },
  'support.ticket_resolved': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Ticket hỗ trợ đã được kết luận',
      body: `${String(data.ticketNo ?? '')} — ${String(data.subject ?? '')} đã được kết luận${
        data.note ? `: ${String(data.note)}` : ''
      }.`,
      emailSubject: 'CVC — Ticket hỗ trợ đã được kết luận',
      emailText: `Ticket ${String(data.ticketNo ?? '')} đã được kết luận${
        data.note ? `: ${String(data.note)}` : ''
      }.`,
    }),
  },
  // P4.53 — a background report export finished rendering.
  'report.export_ready': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Báo cáo của bạn đã sẵn sàng',
      body: `Báo cáo ${String(data.reportType ?? '')} (${String(
        data.format ?? '',
      ).toUpperCase()}) đã tạo xong. Vào mục báo cáo để tải về.`,
    }),
  },
  // P5.9 — CVC receiving bank account two-layer approval alerts (mandatory).
  'receiving_account.change_requested': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Yêu cầu duyệt thay đổi tài khoản nhận tiền',
      body: `Có đề xuất ${String(data.action ?? 'UPDATE')} tài khoản ${String(data.bankName ?? '')} (${String(data.accountNoMasked ?? '')}) mục đích ${String(data.purpose ?? '')}. Lý do: ${String(data.reason ?? '')}. Cần admin_super thứ hai duyệt.`,
      emailSubject: 'CVC — [BẮT BUỘC] Duyệt lớp 2 thay đổi tài khoản nhận tiền',
      emailHtml: `<p>Có đề xuất <strong>${String(data.action ?? 'UPDATE')}</strong> tài khoản nhận tiền <strong>${String(data.bankName ?? '')} (${String(data.accountNoMasked ?? '')})</strong> — mục đích <strong>${String(data.purpose ?? '')}</strong>.</p><p>Lý do: ${String(data.reason ?? '')}</p><p>Vui lòng đăng nhập CVC với quyền <strong>admin_super</strong> để kiểm tra và duyệt lớp 2.</p>`,
      emailText: `Đề xuất ${String(data.action ?? 'UPDATE')} tài khoản nhận tiền ${String(data.bankName ?? '')} (${String(data.accountNoMasked ?? '')}), lý do: ${String(data.reason ?? '')}. Cần admin_super thứ hai duyệt.`,
    }),
  },
  'receiving_account.change_approved': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Tài khoản nhận tiền CVC đã được cập nhật',
      body: `Thay đổi (${String(data.action ?? '')}) cho tài khoản ${String(data.bankName ?? '')} (${String(data.accountNoMasked ?? '')}) đã được duyệt lớp 2 (phiên bản v${String(data.version ?? '')}).`,
      emailSubject: 'CVC — Tài khoản nhận tiền đã được duyệt lớp 2',
      emailHtml: `<p>Thay đổi (<strong>${String(data.action ?? '')}</strong>) cho tài khoản nhận tiền <strong>${String(data.bankName ?? '')} (${String(data.accountNoMasked ?? '')})</strong> đã được duyệt lớp 2 và có hiệu lực (phiên bản v${String(data.version ?? '')}).</p>`,
      emailText: `Tài khoản nhận tiền ${String(data.bankName ?? '')} (${String(data.accountNoMasked ?? '')}) đã được duyệt lớp 2 (v${String(data.version ?? '')}).`,
    }),
  },
  'receiving_account.change_rejected': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Yêu cầu thay đổi tài khoản nhận tiền bị từ chối',
      body: `Đề xuất ${String(data.action ?? '')} (${String(data.changeId ?? '')}) bị từ chối: ${String(data.reason ?? '')}.`,
      emailSubject: 'CVC — Yêu cầu thay đổi tài khoản nhận tiền bị từ chối',
      emailHtml: `<p>Đề xuất thay đổi tài khoản nhận tiền <strong>${String(data.changeId ?? '')}</strong> bị từ chối. Lý do: ${String(data.reason ?? '')}.</p>`,
      emailText: `Đề xuất thay đổi tài khoản nhận tiền bị từ chối: ${String(data.reason ?? '')}.`,
    }),
  },
  // P5.10 / P5.11 — manual bank-transfer proof notifications (mandatory money alerts).
  'payment.proof_submitted': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: data.isAdditional
        ? 'Khách nộp bổ sung ảnh minh chứng'
        : 'Có ảnh minh chứng thanh toán mới',
      body: `Đơn ${String(data.orderNo ?? '')} · ${String(data.paymentNo ?? '')} (mã ${String(data.referenceCode ?? '')}): ${String(data.amount ?? '')} ${String(data.currency ?? 'VND')} (${String(data.fileCount ?? 1)} tệp).`,
      emailSubject: `CVC — Minh chứng thanh toán mới ${String(data.paymentNo ?? '')}`,
      emailHtml: `<p>Khách hàng vừa nộp <strong>${String(data.fileCount ?? 1)}</strong> tệp minh chứng cho thanh toán <strong>${String(data.paymentNo ?? '')}</strong> (mã tham chiếu <strong>${String(data.referenceCode ?? '')}</strong>, số tiền khai báo <strong>${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}</strong>). Vui lòng đối chiếu sao kê và duyệt.</p>`,
      emailText: `Minh chứng thanh toán ${String(data.paymentNo ?? '')} (mã ${String(data.referenceCode ?? '')}): ${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}.`,
    }),
  },
  'payment.approved': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Thanh toán đã được duyệt',
      body: `Đơn ${String(data.orderNo ?? '')} · ${String(data.paymentNo ?? '')}: CVC đã xác nhận nhận đủ ${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}.`,
      emailSubject: `CVC — Thanh toán ${String(data.paymentNo ?? '')} đã được duyệt`,
      emailHtml: `<p>CVC đã đối chiếu sao kê và duyệt thanh toán <strong>${String(data.paymentNo ?? '')}</strong> cho đơn <strong>${String(data.orderNo ?? '')}</strong> với số tiền thực nhận <strong>${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}</strong>.</p>`,
      emailText: `Thanh toán ${String(data.paymentNo ?? '')} đã được duyệt: ${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}.`,
    }),
  },
  'payment.partial': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Thanh toán được duyệt một phần',
      body: `Đơn ${String(data.orderNo ?? '')} · ${String(data.paymentNo ?? '')}: đã nhận ${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}, còn thiếu ${String(data.missingAmount ?? '')}.`,
      emailSubject: `CVC — Thanh toán ${String(data.paymentNo ?? '')} được duyệt một phần`,
      emailHtml: `<p>CVC đã nhận <strong>${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}</strong> cho thanh toán <strong>${String(data.paymentNo ?? '')}</strong>. Số tiền còn thiếu <strong>${String(data.missingAmount ?? '')} ${String(data.currency ?? 'VND')}</strong> đã được tạo thành yêu cầu bổ sung.</p>`,
      emailText: `Thanh toán ${String(data.paymentNo ?? '')} duyệt một phần ${String(data.amount ?? '')}, còn thiếu ${String(data.missingAmount ?? '')}.`,
    }),
  },
  'payment.follow_up_created': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Yêu cầu thanh toán phần còn thiếu',
      body: `Đơn ${String(data.orderNo ?? '')}: vui lòng chuyển khoản bổ sung ${String(data.amount ?? '')} ${String(data.currency ?? 'VND')} và nộp ảnh minh chứng.`,
      emailSubject: `CVC — Yêu cầu thanh toán bổ sung cho đơn ${String(data.orderNo ?? '')}`,
      emailHtml: `<p>Đơn <strong>${String(data.orderNo ?? '')}</strong> có yêu cầu thanh toán phần còn thiếu: <strong>${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}</strong>. Vui lòng xem thông tin chuyển khoản và mã VietQR trên CVC.</p>`,
      emailText: `Đơn ${String(data.orderNo ?? '')} cần thanh toán bổ sung ${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}.`,
    }),
  },
  'payment.rejected': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Minh chứng thanh toán bị từ chối',
      body: `Đơn ${String(data.orderNo ?? '')} · ${String(data.paymentNo ?? '')}: ${String(data.reason ?? '')}. Vui lòng nộp lại minh chứng hợp lệ.`,
      emailSubject: `CVC — Minh chứng thanh toán ${String(data.paymentNo ?? '')} bị từ chối`,
      emailHtml: `<p>Minh chứng cho thanh toán <strong>${String(data.paymentNo ?? '')}</strong> bị từ chối. Lý do: ${String(data.reason ?? '')}. Vui lòng kiểm tra và nộp ảnh minh chứng hợp lệ trước hạn.</p>`,
      emailText: `Minh chứng ${String(data.paymentNo ?? '')} bị từ chối: ${String(data.reason ?? '')}.`,
    }),
  },
  'payment.more_requested': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'CVC yêu cầu bổ sung ảnh minh chứng',
      body: `Đơn ${String(data.orderNo ?? '')} · ${String(data.paymentNo ?? '')}: ${String(data.reason ?? '')}.`,
      emailSubject: `CVC — Yêu cầu bổ sung minh chứng ${String(data.paymentNo ?? '')}`,
      emailHtml: `<p>CVC cần bạn nộp bổ sung ảnh minh chứng cho thanh toán <strong>${String(data.paymentNo ?? '')}</strong>: ${String(data.reason ?? '')}.</p>`,
      emailText: `Yêu cầu bổ sung minh chứng ${String(data.paymentNo ?? '')}: ${String(data.reason ?? '')}.`,
    }),
  },
  // P5.12 — finance proof review two-layer approval & SLA overdue reminders.
  'payment.second_approval_needed': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Cần duyệt lớp 2 minh chứng thanh toán',
      body: `Thanh toán ${String(data.paymentNo ?? '')} (mã ${String(data.referenceCode ?? '')}) số tiền ${String(data.amount ?? '')} ${String(data.currency ?? 'VND')} đã qua lớp 1, cần admin tài chính khác duyệt lớp 2.`,
      emailSubject: `CVC — [BẮT BUỘC] Duyệt lớp 2 thanh toán ${String(data.paymentNo ?? '')}`,
      emailHtml: `<p>Thanh toán <strong>${String(data.paymentNo ?? '')}</strong> (mã tham chiếu <strong>${String(data.referenceCode ?? '')}</strong>) với số tiền thực nhận đề xuất <strong>${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}</strong> đã được duyệt lớp 1. Cần một admin tài chính khác kiểm tra và duyệt lớp 2 để ghi sổ cái.</p>`,
      emailText: `Thanh toán ${String(data.paymentNo ?? '')} (${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}) cần duyệt lớp 2.`,
    }),
  },
  'payment.review_overdue': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Cảnh báo quá hạn SLA duyệt minh chứng thanh toán',
      body: `Có ${String(data.count ?? 1)} minh chứng thanh toán đang chờ duyệt quá hạn SLA (${String(data.slaHours ?? 4)} giờ). Vui lòng kiểm tra hàng đợi tài chính.`,
      emailSubject: 'CVC — Cảnh báo minh chứng thanh toán chờ duyệt quá hạn SLA',
      emailHtml: `<p>Hiện có <strong>${String(data.count ?? 1)}</strong> yêu cầu thanh toán đã nộp minh chứng quá hạn SLA (<strong>${String(data.slaHours ?? 4)} giờ</strong>): ${String(data.paymentNos ?? '')}. Vui lòng vào hàng đợi tài chính để đối chiếu và xử lý.</p>`,
      emailText: `Có ${String(data.count ?? 1)} minh chứng thanh toán quá hạn SLA (${String(data.slaHours ?? 4)} giờ): ${String(data.paymentNos ?? '')}.`,
    }),
  },
  // P5.13 — unified manual disbursements (supplier payout, refund, return, withdrawal).
  'payout.requested': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Khoản chi thủ công mới chờ duyệt',
      body: `Khoản chi ${String(data.payoutNo ?? '')} (${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}) đang chờ duyệt. Mã tham chiếu: ${String(data.referenceCode ?? '')}.`,
    }),
  },
  'payout.approval_pending': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Khoản chi cần duyệt lớp 2',
      body: `Khoản chi ${String(data.payoutNo ?? '')} (${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}) đã được duyệt lớp 1, cần admin tài chính khác duyệt tiếp.`,
      emailSubject: `CVC — [BẮT BUỘC] Duyệt lớp 2 khoản chi ${String(data.payoutNo ?? '')}`,
      emailHtml: `<p>Khoản chi <strong>${String(data.payoutNo ?? '')}</strong> (${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}) đã được duyệt lớp 1. Vui lòng đăng nhập bằng tài khoản admin tài chính thứ hai để duyệt lớp 2.</p>`,
      emailText: `Khoản chi ${String(data.payoutNo ?? '')} (${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}) cần duyệt lớp 2.`,
    }),
  },
  'payout.approved': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Khoản chi đã được duyệt',
      body: `Khoản chi ${String(data.payoutNo ?? '')} (${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}) đã được duyệt và đang chờ chuyển khoản.`,
      emailSubject: `CVC — Khoản chi ${String(data.payoutNo ?? '')} đã được duyệt`,
      emailHtml: `<p>Khoản chi <strong>${String(data.payoutNo ?? '')}</strong> với số tiền <strong>${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}</strong> đã được duyệt. CVC sẽ chuyển khoản thủ công và đính kèm ảnh minh chứng chi.</p>`,
      emailText: `Khoản chi ${String(data.payoutNo ?? '')} (${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}) đã được duyệt.`,
    }),
  },
  'payout.rejected': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Khoản chi bị từ chối',
      body: `Khoản chi ${String(data.payoutNo ?? '')} bị từ chối: ${String(data.reason ?? '')}.`,
      emailSubject: `CVC — Khoản chi ${String(data.payoutNo ?? '')} bị từ chối`,
      emailHtml: `<p>Khoản chi <strong>${String(data.payoutNo ?? '')}</strong> bị từ chối. Lý do: ${String(data.reason ?? '')}.</p>`,
      emailText: `Khoản chi ${String(data.payoutNo ?? '')} bị từ chối: ${String(data.reason ?? '')}.`,
    }),
  },
  'payout.paid': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'CVC đã chuyển khoản chi tiền',
      body: `Khoản chi ${String(data.payoutNo ?? '')} (${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}) đã được chuyển khoản (mã giao dịch ${String(data.transactionRef ?? '')}). Bạn có thể xem ảnh minh chứng chi và xác nhận đã nhận tiền.`,
      emailSubject: `CVC — Đã chuyển khoản ${String(data.payoutNo ?? '')}`,
      emailHtml: `<p>CVC đã chuyển khoản <strong>${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}</strong> cho khoản chi <strong>${String(data.payoutNo ?? '')}</strong> (mã giao dịch <strong>${String(data.transactionRef ?? '')}</strong>). Vui lòng mở CVC để xem ảnh minh chứng chi và xác nhận đã nhận tiền.</p>`,
      emailText: `Đã chuyển khoản ${String(data.payoutNo ?? '')}: ${String(data.amount ?? '')} ${String(data.currency ?? 'VND')} (mã GD ${String(data.transactionRef ?? '')}).`,
    }),
  },
  'payout.confirmed': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Bên nhận đã xác nhận nhận tiền',
      body: `Khoản chi ${String(data.payoutNo ?? '')} đã được xác nhận nhận tiền${data.auto ? ' tự động sau thời hạn chờ' : ''}.`,
    }),
  },
  'payout.overdue_reminder': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Nhắc việc: có khoản chờ chi quá hạn SLA',
      body: `Hiện có ${String(data.count ?? 1)} khoản chi thủ công đang chờ duyệt/chờ chuyển khoản quá ${String(data.slaHours ?? 24)} giờ: ${String(data.payoutNos ?? '')}.`,
      emailSubject: 'CVC — Cảnh báo các khoản chờ chi thủ công quá hạn SLA',
      emailHtml: `<p>Hiện có <strong>${String(data.count ?? 1)}</strong> khoản chi thủ công quá hạn SLA (<strong>${String(data.slaHours ?? 24)} giờ</strong>): ${String(data.payoutNos ?? '')}. Vui lòng kiểm tra và xử lý kịp thời.</p>`,
      emailText: `Có ${String(data.count ?? 1)} khoản chờ chi quá hạn SLA (${String(data.slaHours ?? 24)} giờ): ${String(data.payoutNos ?? '')}.`,
    }),
  },
  'withdrawal.confirmed': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Đã xác nhận nhận tiền rút',
      body: `Yêu cầu rút tiền ${String(data.withdrawalNo ?? '')} đã được xác nhận hoàn tất${data.auto ? ' tự động' : ''}.`,
    }),
  },
  'withdrawal.overdue_reminder': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Nhắc việc: yêu cầu rút tiền chờ chi quá hạn SLA',
      body: `Hiện có ${String(data.count ?? 1)} yêu cầu rút tiền đang chờ duyệt/chờ chi quá ${String(data.slaHours ?? 24)} giờ: ${String(data.withdrawalNos ?? '')}.`,
      emailSubject: 'CVC — Cảnh báo yêu cầu rút tiền chờ chi quá hạn SLA',
      emailHtml: `<p>Hiện có <strong>${String(data.count ?? 1)}</strong> yêu cầu rút tiền quá hạn SLA (<strong>${String(data.slaHours ?? 24)} giờ</strong>): ${String(data.withdrawalNos ?? '')}. Vui lòng kiểm tra và chuyển khoản thủ công.</p>`,
      emailText: `Có ${String(data.count ?? 1)} yêu cầu rút tiền quá hạn SLA (${String(data.slaHours ?? 24)} giờ): ${String(data.withdrawalNos ?? '')}.`,
    }),
  },
  // P5.14 — manual FX rates & CNY / international settlements.
  'fx.rate_pending_approval': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Tỷ giá chốt nhập tay chờ duyệt',
      body: `Tỷ giá ${String(data.baseCode ?? 'CNY')}/${String(data.quoteCode ?? 'VND')} = ${String(data.rate ?? '')} đang chờ admin tài chính thứ hai duyệt.`,
      emailSubject: `CVC — [BẮT BUỘC] Duyệt tỷ giá chốt ${String(data.baseCode ?? 'CNY')}/${String(data.quoteCode ?? 'VND')}`,
      emailHtml: `<p>Tỷ giá nhập tay <strong>${String(data.baseCode ?? 'CNY')}/${String(data.quoteCode ?? 'VND')} = ${String(data.rate ?? '')}</strong> (hiệu lực từ ${String(data.effectiveAt ?? '')}) vừa được tạo. Vui lòng đăng nhập bằng tài khoản admin tài chính thứ hai để kiểm tra và duyệt.</p>`,
      emailText: `Tỷ giá ${String(data.baseCode ?? 'CNY')}/${String(data.quoteCode ?? 'VND')} = ${String(data.rate ?? '')} đang chờ duyệt.`,
    }),
  },
  'fx.rate_approved': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Tỷ giá chốt đã được duyệt',
      body: `Tỷ giá ${String(data.baseCode ?? 'CNY')}/${String(data.quoteCode ?? 'VND')} = ${String(data.rate ?? '')} đã được duyệt và sẵn sàng cho giao dịch quốc tế.`,
      emailSubject: `CVC — Tỷ giá ${String(data.baseCode ?? 'CNY')}/${String(data.quoteCode ?? 'VND')} đã được duyệt`,
      emailHtml: `<p>Tỷ giá chốt <strong>${String(data.baseCode ?? 'CNY')}/${String(data.quoteCode ?? 'VND')} = ${String(data.rate ?? '')}</strong> đã được duyệt.</p>`,
      emailText: `Tỷ giá ${String(data.baseCode ?? 'CNY')}/${String(data.quoteCode ?? 'VND')} = ${String(data.rate ?? '')} đã được duyệt.`,
    }),
  },
  'fx.rate_rejected': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Tỷ giá nhập tay bị từ chối',
      body: `Tỷ giá ${String(data.baseCode ?? 'CNY')}/${String(data.quoteCode ?? 'VND')} = ${String(data.rate ?? '')} bị từ chối: ${String(data.reason ?? '')}.`,
      emailSubject: `CVC — Tỷ giá ${String(data.baseCode ?? 'CNY')}/${String(data.quoteCode ?? 'VND')} bị từ chối`,
      emailText: `Tỷ giá ${String(data.baseCode ?? 'CNY')}/${String(data.quoteCode ?? 'VND')} bị từ chối: ${String(data.reason ?? '')}.`,
    }),
  },
  'fx.settlement_reconciled': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Đã đối chiếu và hạch toán giao dịch quốc tế/CNY',
      body: `Chứng từ ${String(data.settlementNo ?? '')}: ${String(data.foreignAmount ?? '')} ${String(data.baseCurrency ?? 'CNY')} ↔ ${String(data.quoteAmount ?? '')} ${String(data.quoteCurrency ?? 'VND')} (tỷ giá ${String(data.lockedRate ?? '')}) đã được ghi sổ cái cân bằng hai đồng tiền.`,
      emailSubject: `CVC — Đã đối chiếu giao dịch quốc tế ${String(data.settlementNo ?? '')}`,
      emailHtml: `<p>Giao dịch quốc tế <strong>${String(data.settlementNo ?? '')}</strong> (${String(data.foreignAmount ?? '')} ${String(data.baseCurrency ?? 'CNY')} ↔ ${String(data.quoteAmount ?? '')} ${String(data.quoteCurrency ?? 'VND')}, tỷ giá chốt <strong>${String(data.lockedRate ?? '')}</strong>) đã được đối chiếu và ghi sổ cái cân bằng theo từng đồng tiền.</p>`,
      emailText: `Đã đối chiếu giao dịch quốc tế ${String(data.settlementNo ?? '')}: ${String(data.foreignAmount ?? '')} ${String(data.baseCurrency ?? 'CNY')} ↔ ${String(data.quoteAmount ?? '')} ${String(data.quoteCurrency ?? 'VND')}.`,
    }),
  },
  // P5.15 — bank statement upload reminder, suspected fake proof alert, and daily discrepancy report.
  'reconciliation.statement_upload_reminder': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Nhắc hằng ngày: cần tải sao kê ngân hàng lên hệ thống',
      body: data.lastImportedAt
        ? `Sao kê gần nhất được tải lúc ${String(data.lastImportedAt)} (quá ${String(data.staleHours ?? 24)} giờ). Vui lòng tải sao kê mới để đối soát.`
        : 'Chưa có sao kê ngân hàng nào được tải lên gần đây. Vui lòng tải sao kê hôm nay để đối soát.',
      emailSubject: 'CVC — Nhắc tải sao kê ngân hàng hằng ngày',
      emailHtml: `<p>${data.lastImportedAt ? `Sao kê ngân hàng gần nhất được tải lên lúc <strong>${String(data.lastImportedAt)}</strong> (đã quá ${String(data.staleHours ?? 24)} giờ).` : 'Hệ thống chưa nhận được bản sao kê ngân hàng mới.'} Vui lòng xuất CSV/Excel sao kê từ ngân hàng và tải lên CVC để đối soát.</p>`,
      emailText: 'Nhắc hằng ngày: vui lòng tải sao kê ngân hàng mới lên CVC để đối soát.',
    }),
  },
  'reconciliation.fake_proof_alert': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'CẢNH BÁO ĐỎ: Minh chứng đã duyệt nhưng không có tiền về sao kê (nghi ảnh giả)',
      body: `Phát hiện ${String(data.count ?? 1)} thanh toán đã duyệt quá ${String(data.days ?? 2)} ngày nhưng KHÔNG có dòng tiền về trên sao kê: ${String(data.paymentNos ?? '')}. Kiểm tra và đảo bút toán ngay nếu là ảnh giả!`,
      emailSubject: 'CVC — [KHẨN] Cảnh báo minh chứng đã duyệt không có tiền về (nghi ảnh giả)',
      emailHtml: `<p><strong>CẢNH BÁO KHẨN:</strong> Hệ thống phát hiện <strong>${String(data.count ?? 1)}</strong> khoản thanh toán đã được duyệt quá <strong>${String(data.days ?? 2)} ngày</strong> nhưng vẫn chưa khớp bất kỳ dòng tiền vào nào trên sao kê ngân hàng: <strong>${String(data.paymentNos ?? '')}</strong>.</p><p>Vui lòng kiểm tra ngay theo Runbook O10/P5.16 (mục Ảnh giả / Duyệt nhầm) và thực hiện đảo bút toán nếu không có tiền thực về.</p>`,
      emailText: `CẢNH BÁO ĐỎ: ${String(data.count ?? 1)} thanh toán đã duyệt quá ${String(data.days ?? 2)} ngày không có tiền về sao kê: ${String(data.paymentNos ?? '')}.`,
    }),
  },
  'reconciliation.daily_discrepancy_report': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Báo cáo đối soát lệch sao kê hằng ngày',
      body: `Tổng dòng lệch đang mở: ${String(data.openItems ?? 0)} (không thấy tiền/nghi giả: ${String(data.missing ?? 0)}, sai số tiền: ${String(data.mismatch ?? 0)}, trùng: ${String(data.duplicate ?? 0)}, sai mã: ${String(data.wrongReference ?? 0)}, chưa có chứng từ: ${String(data.unmatched ?? 0)}).`,
      emailSubject: `CVC — Báo cáo đối soát sao kê hằng ngày (${String(data.openItems ?? 0)} dòng lệch)`,
      emailHtml: `<p>Báo cáo tổng hợp đối soát sao kê ngân hàng hằng ngày:</p><ul><li>Tổng dòng lệch đang mở: <strong>${String(data.openItems ?? 0)}</strong></li><li>Đã duyệt nhưng không thấy tiền về (MISSING): <strong>${String(data.missing ?? 0)}</strong> (nghi ảnh giả quá hạn: <strong>${String(data.suspectedFakeCount ?? 0)}</strong>)</li><li>Sai số tiền (MISMATCH): <strong>${String(data.mismatch ?? 0)}</strong></li><li>Chuyển trùng (DUPLICATE): <strong>${String(data.duplicate ?? 0)}</strong></li><li>Sai nội dung tham chiếu (WRONG_REFERENCE): <strong>${String(data.wrongReference ?? 0)}</strong></li><li>Tiền về chưa có chứng từ (UNMATCHED): <strong>${String(data.unmatched ?? 0)}</strong></li></ul>`,
      emailText: `Báo cáo đối soát hằng ngày: ${String(data.openItems ?? 0)} dòng lệch (MISSING=${String(data.missing ?? 0)}, MISMATCH=${String(data.mismatch ?? 0)}, DUPLICATE=${String(data.duplicate ?? 0)}, WRONG_REFERENCE=${String(data.wrongReference ?? 0)}, UNMATCHED=${String(data.unmatched ?? 0)}).`,
    }),
  },
  // P5.16 — special cases: mistaken approval reversal, late submission reopen, duplicate credit.
  'payment.approval_reversed': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Thông báo điều chỉnh / hủy kết quả duyệt thanh toán',
      body: `Thanh toán ${String(data.paymentNo ?? '')} (${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}) đã được đảo bút toán do duyệt nhầm / không khớp sao kê. Lý do: ${String(data.reason ?? '')}.`,
      emailSubject: `CVC — Thông báo đảo kết quả duyệt thanh toán ${String(data.paymentNo ?? '')}`,
      emailHtml: `<p>Kết quả duyệt trước đó của thanh toán <strong>${String(data.paymentNo ?? '')}</strong> (${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}) đã được điều chỉnh bằng bút toán đảo. Lý do: <strong>${String(data.reason ?? '')}</strong>. Vui lòng kiểm tra lại chứng từ hoặc liên hệ hỗ trợ CVC.</p>`,
      emailText: `Thanh toán ${String(data.paymentNo ?? '')} đã được đảo bút toán: ${String(data.reason ?? '')}.`,
    }),
  },
  'payout.approval_reversed': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Thông báo điều chỉnh lệnh chi tiền',
      body: `Khoản chi ${String(data.payoutNo ?? '')} (${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}) đã được đảo bút toán đối soát: ${String(data.reason ?? '')}.`,
      emailSubject: `CVC — Thông báo điều chỉnh khoản chi ${String(data.payoutNo ?? '')}`,
      emailText: `Khoản chi ${String(data.payoutNo ?? '')} đã được đảo bút toán: ${String(data.reason ?? '')}.`,
    }),
  },
  'withdrawal.approval_reversed': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Thông báo điều chỉnh yêu cầu rút tiền',
      body: `Yêu cầu rút tiền ${String(data.withdrawalNo ?? '')} (${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}) đã được đảo bút toán đối soát: ${String(data.reason ?? '')}.`,
      emailSubject: `CVC — Thông báo điều chỉnh yêu cầu rút tiền ${String(data.withdrawalNo ?? '')}`,
      emailText: `Yêu cầu rút tiền ${String(data.withdrawalNo ?? '')} đã được đảo bút toán: ${String(data.reason ?? '')}.`,
    }),
  },
  'payment.reopened_for_late_proof': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Yêu cầu thanh toán đã được gia hạn để nộp minh chứng trễ',
      body: `Thanh toán ${String(data.paymentNo ?? '')} (mã ${String(data.referenceCode ?? '')}) đã được mở lại đến ${String(data.dueAt ?? '')}. Vui lòng tải ảnh minh chứng chuyển khoản lên ngay.`,
      emailSubject: `CVC — Đã gia hạn nộp minh chứng cho ${String(data.paymentNo ?? '')}`,
      emailHtml: `<p>Yêu cầu thanh toán <strong>${String(data.paymentNo ?? '')}</strong> (mã tham chiếu <strong>${String(data.referenceCode ?? '')}</strong>) đã được CVC mở lại đến <strong>${String(data.dueAt ?? '')}</strong> để bạn nộp ảnh minh chứng chuyển khoản trễ hạn.</p>`,
      emailText: `Thanh toán ${String(data.paymentNo ?? '')} đã được gia hạn đến ${String(data.dueAt ?? '')} để nộp minh chứng.`,
    }),
  },
  'payment.duplicate_credited': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Đã ghi nhận khoản chuyển khoản trùng vào số dư của bạn',
      body: `Khoản chuyển trùng ${String(data.amount ?? '')} ${String(data.currency ?? 'VND')} (tham chiếu ${String(data.documentNo ?? '')}) đã được đối soát và ghi có vào tài khoản ví của bạn để rút hoặc hoàn trả.`,
      emailSubject: 'CVC — Đã ghi nhận khoản chuyển khoản trùng',
      emailHtml: `<p>CVC đã đối soát sao kê và ghi nhận khoản chuyển khoản trùng <strong>${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}</strong> (gắn với chứng từ <strong>${String(data.documentNo ?? '')}</strong>) vào số dư của bạn. Bạn có thể tạo yêu cầu rút tiền hoặc liên hệ CVC để hoàn trả thủ công.</p>`,
      emailText: `Khoản chuyển trùng ${String(data.amount ?? '')} ${String(data.currency ?? 'VND')} đã được ghi nhận vào số dư ví của bạn.`,
    }),
  },
  // P5.19 — daily Gmail SMTP quota warning for operators.
  'mail.quota_warning': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Cảnh báo: số lượng email gửi trong ngày sắp chạm hạn mức SMTP',
      body: `Hôm nay (${String(data.dayKey ?? '')}) hệ thống đã gửi ${String(data.sentToday ?? 0)}/${String(data.dailyLimit ?? 450)} email. Các email không bắt buộc sẽ tự động hoãn sang ngày mai khi chạm ngưỡng.`,
      emailSubject: 'CVC — Cảnh báo hạn mức gửi email SMTP hằng ngày',
      emailHtml: `<p>Trong ngày <strong>${String(data.dayKey ?? '')}</strong>, hệ thống đã gửi <strong>${String(data.sentToday ?? 0)} / ${String(data.dailyLimit ?? 450)}</strong> email qua SMTP.</p><p>Khi chạm hạn mức ngày, các thông báo không bắt buộc sẽ tự động hoãn sang ngày hôm sau; các email bắt buộc (OTP, bảo mật, tiền, ký hợp đồng, khiếu nại, hoàn 45 ngày) vẫn được ưu tiên gửi ngay.</p>`,
      emailText: `Cảnh báo hạn mức SMTP ngày ${String(data.dayKey ?? '')}: đã gửi ${String(data.sentToday ?? 0)}/${String(data.dailyLimit ?? 450)} email.`,
    }),
  },
  // P5.20 — manual e-invoice issuance, adjustment/replacement/cancellation, and accountant unbilled reminders.
  'invoice.issued': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: `Hóa đơn điện tử ${String(data.serialNo ?? '')}-${String(data.externalInvoiceNo ?? '')}`,
      body: `CVC đã phát hành hóa đơn điện tử ký hiệu ${String(data.serialNo ?? '')} số ${String(data.externalInvoiceNo ?? '')} (${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}).${data.lookupCode ? ` Mã tra cứu: ${String(data.lookupCode)}.` : ''}`,
      emailSubject: `CVC — Hóa đơn điện tử ${String(data.serialNo ?? '')}-${String(data.externalInvoiceNo ?? '')}`,
      emailHtml: `<p>CVC xin gửi thông tin hóa đơn điện tử đã phát hành:</p><ul><li><strong>Ký hiệu / Số hóa đơn:</strong> ${String(data.serialNo ?? '')} - ${String(data.externalInvoiceNo ?? '')} (Mã nội bộ: ${String(data.invoiceNo ?? '')})</li><li><strong>Người mua:</strong> ${String(data.buyerName ?? '')}${data.buyerTaxCode ? ` (MST: ${String(data.buyerTaxCode)})` : ''}</li><li><strong>Tổng tiền:</strong> ${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}</li>${data.lookupCode ? `<li><strong>Mã tra cứu:</strong> <code>${String(data.lookupCode)}</code></li>` : ''}${data.lookupUrl ? `<li><strong>Tra cứu trực tuyến:</strong> <a href="${String(data.lookupUrl)}">${String(data.lookupUrl)}</a></li>` : ''}${data.portalUrl ? `<li><strong>Tải PDF/XML trên CVC:</strong> <a href="${String(data.portalUrl)}">${String(data.portalUrl)}</a></li>` : ''}</ul>`,
      emailText: `CVC đã phát hành hóa đơn điện tử ${String(data.serialNo ?? '')}-${String(data.externalInvoiceNo ?? '')}, số tiền ${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}.${data.lookupCode ? ` Mã tra cứu: ${String(data.lookupCode)}.` : ''}${data.lookupUrl ? ` Link tra cứu: ${String(data.lookupUrl)}.` : ''}`,
    }),
  },
  'invoice.updated': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: `Thông báo ${String(data.actionLabel ?? 'cập nhật')} hóa đơn điện tử`,
      body: `Hóa đơn gốc ${String(data.parentDisplayNo ?? '')} đã được ${String(data.actionLabel ?? 'điều chỉnh')}${data.newDisplayNo ? ` bằng hóa đơn ${String(data.newDisplayNo)}` : ''}. Lý do: ${String(data.reason ?? '')}.`,
      emailSubject: `CVC — Thông báo ${String(data.actionLabel ?? 'cập nhật')} hóa đơn ${String(data.parentDisplayNo ?? '')}`,
      emailHtml: `<p>Hóa đơn điện tử <strong>${String(data.parentDisplayNo ?? '')}</strong> đã được <strong>${String(data.actionLabel ?? 'điều chỉnh')}</strong>${data.newDisplayNo ? ` bằng bản ghi mới <strong>${String(data.newDisplayNo)}</strong>` : ''}.</p><p><strong>Lý do:</strong> ${String(data.reason ?? '')}</p>${data.lookupUrl ? `<p>Link tra cứu: <a href="${String(data.lookupUrl)}">${String(data.lookupUrl)}</a></p>` : ''}`,
      emailText: `Hóa đơn ${String(data.parentDisplayNo ?? '')} đã được ${String(data.actionLabel ?? 'điều chỉnh')}${data.newDisplayNo ? ` bằng ${String(data.newDisplayNo)}` : ''}. Lý do: ${String(data.reason ?? '')}.`,
    }),
  },
  'invoice.unbilled_reminder': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Nhắc kế toán: còn khoản đã thu chưa xuất hóa đơn',
      body: `Hiện còn ${String(data.unbilledCount ?? 0)} khoản thu (${String(data.paymentsCount ?? 0)} thanh toán, ${String(data.settlementsCount ?? 0)} đối soát) chưa ghi nhận hóa đơn hoặc đánh dấu miễn xuất.`,
      emailSubject: `CVC — Nhắc kế toán: ${String(data.unbilledCount ?? 0)} khoản thu chưa có hóa đơn`,
      emailHtml: `<p>Hệ thống ghi nhận còn <strong>${String(data.unbilledCount ?? 0)}</strong> khoản đã thu (${String(data.paymentsCount ?? 0)} thanh toán, ${String(data.settlementsCount ?? 0)} kỳ đối soát) chưa có hóa đơn điện tử hoặc đánh dấu "không xuất".</p><p>Vui lòng vào hàng đợi Hóa đơn của Admin Tài chính để ghi nhận số hóa đơn hoặc đánh dấu lý do không xuất.</p>`,
      emailText: `Còn ${String(data.unbilledCount ?? 0)} khoản đã thu chưa ghi nhận hóa đơn điện tử trên CVC.`,
    }),
  },
};
