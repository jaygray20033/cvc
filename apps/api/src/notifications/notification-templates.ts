import {
  kycStatusHtml,
  kycStatusText,
  renderResponsiveEmailLayout,
} from '../common/mail/mail.templates';
import type { NotificationChannelName } from './notification-channel';

function escHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildEmailLayout(opts: {
  subject: string;
  heading: string;
  leadHtml: string;
  rows?: Array<[string, unknown]>;
  mandatory?: boolean;
  data?: Record<string, unknown>;
}): string {
  const detailRows = (opts.rows ?? []).filter(
    ([, val]) => val !== undefined && val !== null && String(val).trim() !== '',
  );
  const tableHtml =
    detailRows.length > 0
      ? [
          '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:16px 0;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">',
          ...detailRows.map(
            ([label, val]) =>
              `<tr><td style="padding:8px 12px;font-size:13px;color:#64748b;width:40%;border-bottom:1px solid #e2e8f0;">${escHtml(label)}</td><td style="padding:8px 12px;font-size:13px;font-weight:600;color:#0f172a;border-bottom:1px solid #e2e8f0;">${escHtml(val)}</td></tr>`,
          ),
          '</table>',
        ].join('')
      : '';
  const bodyHtml = [
    `<h2 style="margin:0 0 12px 0;font-size:17px;color:#0f172a;">${escHtml(opts.heading)}</h2>`,
    `<p style="margin:0 0 8px 0;color:#1e293b;">${opts.leadHtml}</p>`,
    tableHtml,
  ].join('\n');

  return renderResponsiveEmailLayout({
    title: opts.subject,
    bodyHtml,
    mandatory: opts.mandatory,
    unsubscribeUrl: typeof opts.data?.unsubscribeUrl === 'string' ? opts.data.unsubscribeUrl : null,
  });
}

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
    channels: ['in_app', 'email'],
    render: (data) => {
      const subject = `CVC — Thư mời báo giá ${String(data.requestNo ?? '')}`;
      return {
        title: 'Bạn được mời báo giá',
        body: `${String(data.requestNo ?? '')} — ${String(data.title ?? '')}. Vào mục yêu cầu để gửi báo giá.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Bạn nhận được lời mời báo giá mới trên CVC',
          leadHtml: `CVC mời quý đối tác gửi báo giá cho yêu cầu <strong>${escHtml(data.requestNo)}</strong> — <strong>${escHtml(data.title)}</strong>. Vui lòng đăng nhập Cổng Nhà cung cấp để xem quy cách và gửi báo giá trước thời hạn.`,
          rows: [
            ['Mã yêu cầu', data.requestNo],
            ['Mặt hàng', data.title],
            ['Số lượng dự kiến', data.quantity],
          ],
          data,
        }),
        emailText: `Bạn được mời báo giá yêu cầu ${String(data.requestNo ?? '')} — ${String(data.title ?? '')}. Vui lòng đăng nhập CVC để gửi báo giá.`,
      };
    },
  },
  'sourcing.room_invitation': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const title = 'CVC — Mời tham gia Deal Room';
      const body = `Khách đã chọn phương án cho ${String(data.requestNo)}. Đăng nhập để trao đổi trong Deal Room.`;
      return {
        title,
        body,
        emailSubject: title,
        emailHtml: buildEmailLayout({ subject: title, heading: title, leadHtml: escHtml(body) }),
      };
    },
  },
  'sourcing.proposals_published': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const subject = `CVC — Phương án tìm nguồn cho ${String(data.requestNo)}`;
      const code = String(data.updatedOptionCode ?? '');
      const body = /^(0[1-9]|10)$/.test(code)
        ? 'CVC đã cập nhật phương án NCC ' + code + '. Mở phiếu yêu cầu để xem các thay đổi.'
        : `CVC đã gửi ${String(data.count)} phương án. Mở phiếu yêu cầu để so sánh giá và thông số.`;
      return {
        title: subject,
        body,
        emailSubject: subject,
        emailHtml: buildEmailLayout({ subject, heading: subject, leadHtml: body }),
      };
    },
  },
  'sourcing.quote_received': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const subject = `CVC — Có báo giá mới cho yêu cầu ${String(data.requestNo ?? '')}`;
      return {
        title: 'Báo giá mới cho yêu cầu của bạn',
        body: `${String(data.requestNo ?? '')} — ${String(data.title ?? '')}: ${String(
          data.unitPrice ?? '',
        )} ${String(data.currency ?? '')}.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Yêu cầu tìm nguồn của bạn vừa có báo giá mới',
          leadHtml: `Yêu cầu <strong>${escHtml(data.requestNo)}</strong> (${escHtml(data.title)}) vừa nhận được phương án báo giá mới trên CVC. Vui lòng đăng nhập để so sánh điều kiện MOQ, thời gian sản xuất và chọn phương án phù hợp.`,
          rows: [
            ['Mã yêu cầu', data.requestNo],
            [
              'Đơn giá đề xuất',
              `${String(data.unitPrice ?? '')} ${String(data.currency ?? '')}`.trim(),
            ],
          ],
          data,
        }),
        emailText: `Yêu cầu ${String(data.requestNo ?? '')} (${String(data.title ?? '')}) vừa có báo giá mới: ${String(data.unitPrice ?? '')} ${String(data.currency ?? '')}.`,
      };
    },
  },
  'sourcing.quote_selected': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const subject = `CVC — Báo giá cho yêu cầu ${String(data.requestNo ?? '')} đã được chọn`;
      return {
        title: 'Báo giá của bạn được chọn',
        body: `${String(data.requestNo ?? '')} — ${String(data.title ?? '')}. Đơn hàng ${
          data.orderNo ? String(data.orderNo) : 'đã được tạo'
        }.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Chúc mừng! Báo giá của bạn đã được lựa chọn',
          leadHtml: `Phương án báo giá cho yêu cầu <strong>${escHtml(data.requestNo)}</strong> (${escHtml(data.title)}) đã được chọn. Vui lòng mở Phòng thương lượng (Deal Room) trên CVC để trao đổi và chốt điều khoản.`,
          rows: [
            ['Mã yêu cầu', data.requestNo],
            ['Mã đơn hàng', data.orderNo ?? 'Đã khởi tạo'],
          ],
          data,
        }),
        emailText: `Báo giá cho yêu cầu ${String(data.requestNo ?? '')} (${String(data.title ?? '')}) đã được chọn.`,
      };
    },
  },
  'sourcing.quote_rejected': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const subject = `CVC — Kết quả lựa chọn báo giá ${String(data.requestNo ?? '')}`;
      return {
        title: 'Báo giá không được chọn',
        body: `${String(data.requestNo ?? '')} — ${String(data.title ?? '')}. Cảm ơn bạn đã gửi báo giá.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Cập nhật kết quả báo giá',
          leadHtml: `Phương án báo giá của bạn cho yêu cầu <strong>${escHtml(data.requestNo)}</strong> (${escHtml(data.title)}) chưa được chọn trong đợt này. Cảm ơn quý đối tác đã phản hồi và hẹn hợp tác ở các đơn hàng tiếp theo.`,
          rows: [
            ['Mã yêu cầu', data.requestNo],
            ['Mặt hàng', data.title],
          ],
          data,
        }),
        emailText: `Báo giá cho yêu cầu ${String(data.requestNo ?? '')} (${String(data.title ?? '')}) chưa được chọn trong đợt này.`,
      };
    },
  },
  // P4.11 — concierge rooms. Copy never names the supplier/buyer.
  'sourcing.room_opened': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const subject = `CVC — Phòng thương lượng đã mở (${String(data.requestNo ?? '')})`;
      return {
        title: 'Phòng thương lượng đã mở',
        body: `Yêu cầu ${String(data.requestNo ?? '')} đã được kết nối với nhà cung cấp. Vào Deal Room để trao đổi.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Phòng thương lượng (Deal Room) đã sẵn sàng',
          leadHtml: `Yêu cầu <strong>${escHtml(data.requestNo)}</strong> đã được kết nối trong Phòng thương lượng có sự điều phối của CVC. Vui lòng đăng nhập để trao đổi thông số và đề nghị giá.`,
          rows: [['Mã yêu cầu', data.requestNo]],
          data,
        }),
        emailText: `Phòng thương lượng cho yêu cầu ${String(data.requestNo ?? '')} đã mở trên CVC.`,
      };
    },
  },
  'sourcing.room_ready': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const subject = `CVC — Phòng thương lượng đã sẵn sàng (${String(data.requestNo ?? '')})`;
      return {
        title: 'CVC đã mở phòng thương lượng',
        body: `Yêu cầu ${String(data.requestNo ?? '')} — ${String(
          data.title ?? '',
        )}. Tiếp tục trải nghiệm trong Deal Room.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'CVC đã mở Phòng thương lượng cho yêu cầu của bạn',
          leadHtml: `Chuyên viên CVC đã thiết lập Phòng thương lượng cho yêu cầu <strong>${escHtml(data.requestNo)}</strong> — <strong>${escHtml(data.title)}</strong>. Bạn có thể vào trao đổi chi tiết kỹ thuật và chốt điều khoản.`,
          rows: [
            ['Mã yêu cầu', data.requestNo],
            ['Nội dung', data.title],
          ],
          data,
        }),
        emailText: `CVC đã mở Phòng thương lượng cho yêu cầu ${String(data.requestNo ?? '')} — ${String(data.title ?? '')}.`,
      };
    },
  },
  // P4.15 — offers and terms. Copy stays generic (no supplier/cost leak).
  'deal.offer_received': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const title = data.counter ? 'Đối đề nghị giá mới' : 'Đề nghị giá mới';
      const subject = `CVC — ${title} trong Phòng thương lượng`;
      return {
        title,
        body: `Đơn giá ${String(data.unitPrice ?? '')} ${String(data.currency ?? '')} × ${String(
          data.quantity ?? '',
        )}. Vào phòng thương lượng để phản hồi.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: title,
          leadHtml: `Đối tác trong Phòng thương lượng vừa gửi ${data.counter ? 'đối đề nghị giá' : 'đề nghị giá'} mới. Vui lòng đăng nhập CVC để chấp nhận, từ chối hoặc gửi phương án đối đề nghị.`,
          rows: [
            ['Đơn giá', `${String(data.unitPrice ?? '')} ${String(data.currency ?? '')}`.trim()],
            ['Số lượng', data.quantity],
          ],
          data,
        }),
        emailText: `${title}: Đơn giá ${String(data.unitPrice ?? '')} ${String(data.currency ?? '')} × ${String(data.quantity ?? '')}.`,
      };
    },
  },
  'deal.offer_accepted': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const subject = 'CVC — Đề nghị giá đã được chấp nhận';
      return {
        title: 'Đề nghị giá đã được chấp nhận',
        body: `Đơn giá ${String(data.unitPrice ?? '')} ${String(data.currency ?? '')} đã được chấp nhận. Tổng tạm tính ${String(
          data.totalAmount ?? '',
        )} ${String(data.currency ?? '')}.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Đề nghị giá đã được chấp nhận',
          leadHtml: `Phương án giá đã được bên đối tác chấp nhận trong Phòng thương lượng. Hai bên vui lòng rà soát và xác nhận khóa bộ điều khoản (Locked Terms).`,
          rows: [
            [
              'Đơn giá chốt',
              `${String(data.unitPrice ?? '')} ${String(data.currency ?? '')}`.trim(),
            ],
            [
              'Tổng tạm tính',
              `${String(data.totalAmount ?? '')} ${String(data.currency ?? '')}`.trim(),
            ],
          ],
          data,
        }),
        emailText: `Đề nghị giá ${String(data.unitPrice ?? '')} ${String(data.currency ?? '')} đã được chấp nhận (Tổng: ${String(data.totalAmount ?? '')} ${String(data.currency ?? '')}).`,
      };
    },
  },
  'deal.offer_rejected': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const subject = 'CVC — Đề nghị giá chưa được chấp nhận';
      return {
        title: 'Đề nghị giá bị từ chối',
        body: `Đơn giá ${String(data.unitPrice ?? '')} ${String(data.currency ?? '')} không được chấp nhận. Bạn có thể đối đề nghị.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Đề nghị giá chưa được chấp nhận',
          leadHtml: `Đơn giá <strong>${escHtml(data.unitPrice)} ${escHtml(data.currency)}</strong> chưa được đối tác chấp thuận. Bạn có thể mở Phòng thương lượng để trao đổi thêm hoặc tạo đối đề nghị mới.`,
          rows: [
            [
              'Đơn giá vừa gửi',
              `${String(data.unitPrice ?? '')} ${String(data.currency ?? '')}`.trim(),
            ],
          ],
          data,
        }),
        emailText: `Đơn giá ${String(data.unitPrice ?? '')} ${String(data.currency ?? '')} chưa được chấp nhận. Bạn có thể gửi đối đề nghị trong Deal Room.`,
      };
    },
  },
  'deal.terms_confirm_needed': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const subject = `CVC — Điều khoản phiên bản v${String(data.version ?? '')} chờ bạn xác nhận`;
      return {
        title: 'Điều khoản đang chờ bạn xác nhận',
        body: `Bên kia đã xác nhận điều khoản phiên bản ${String(
          data.version ?? '',
        )}. Vào phòng thương lượng để xác nhận.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Điều khoản thương mại đang chờ bạn xác nhận',
          leadHtml: `Đối tác đã xác nhận bản điều khoản phiên bản <strong>v${escHtml(data.version)}</strong>. Vui lòng kiểm tra kỹ quy cách, tiến độ, điều kiện thanh toán và bấm xác nhận trong Deal Room.`,
          rows: [['Phiên bản điều khoản', `v${String(data.version ?? '')}`]],
          data,
        }),
        emailText: `Điều khoản phiên bản v${String(data.version ?? '')} đang chờ bạn xác nhận trong Deal Room.`,
      };
    },
  },
  'deal.terms_locked': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const subject = `CVC — Điều khoản v${String(data.version ?? '')} đã được khóa`;
      return {
        title: 'Điều khoản đã được khóa',
        body: `Hai bên đã xác nhận điều khoản phiên bản ${String(
          data.version ?? '',
        )}. Đơn chuyển sang bước lấy mẫu.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Điều khoản giao dịch đã được khóa thành công',
          leadHtml: `Hai bên đã đồng thuận khóa điều khoản phiên bản <strong>v${escHtml(data.version)}</strong>. Đơn hàng chuyển sang giai đoạn Lấy mẫu / Hợp đồng theo quy trình chuẩn CVC.`,
          rows: [['Phiên bản đã khóa', `v${String(data.version ?? '')}`]],
          data,
        }),
        emailText: `Hai bên đã khóa điều khoản phiên bản v${String(data.version ?? '')}. Đơn hàng chuyển sang bước tiếp theo.`,
      };
    },
  },
  // P4.16 — order state machine + production + shipping milestones.
  'order.status_changed': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const subject = `CVC — Đơn hàng ${String(data.orderNo ?? '')} chuyển sang bước ${String(data.to ?? '')}`;
      return {
        title: 'Đơn hàng đã chuyển bước',
        body: `Đơn ${String(data.orderNo ?? '')} chuyển từ ${String(data.from ?? '')} sang ${String(
          data.to ?? '',
        )}${data.reason ? ` — ${String(data.reason)}` : ''}.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: `Cập nhật trạng thái đơn hàng ${String(data.orderNo ?? '')}`,
          leadHtml: `Đơn hàng <strong>${escHtml(data.orderNo)}</strong> vừa chuyển trạng thái từ <strong>${escHtml(data.from)}</strong> sang <strong>${escHtml(data.to)}</strong>.`,
          rows: [
            ['Mã đơn hàng', data.orderNo],
            ['Trạng thái mới', data.to],
            ['Ghi chú', data.reason],
          ],
          data,
        }),
        emailText: `Đơn ${String(data.orderNo ?? '')} chuyển từ ${String(data.from ?? '')} sang ${String(data.to ?? '')}${data.reason ? ` (${String(data.reason)})` : ''}.`,
      };
    },
  },
  'production.reported': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const subject = `CVC — Cập nhật tiến độ sản xuất đơn ${String(data.orderNo ?? '')}`;
      return {
        title: 'Nhà cung cấp cập nhật tiến độ sản xuất',
        body: `Đơn ${String(data.orderNo ?? '')} vừa có báo cáo sản xuất mới (${String(data.fileCount ?? 1)} ảnh/video).`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Báo cáo tiến độ sản xuất mới từ xưởng',
          leadHtml: `Nhà cung cấp vừa tải lên báo cáo tiến độ sản xuất kèm hình ảnh/video cho đơn hàng <strong>${escHtml(data.orderNo)}</strong>. Vui lòng mở chi tiết đơn hàng trên CVC để theo dõi.`,
          rows: [
            ['Mã đơn hàng', data.orderNo],
            ['Số tệp đính kèm', data.fileCount ?? 1],
          ],
          data,
        }),
        emailText: `Đơn hàng ${String(data.orderNo ?? '')} vừa có báo cáo tiến độ sản xuất mới (${String(data.fileCount ?? 1)} tệp).`,
      };
    },
  },
  'production.ready': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const subject = `CVC — Đơn ${String(data.orderNo ?? '')} hoàn tất sản xuất, chuyển kiểm định QC`;
      return {
        title: 'Đã hoàn tất sản xuất — Chờ kiểm định QC',
        body: `Nhà cung cấp báo hoàn tất sản xuất đơn ${String(data.orderNo ?? '')}. Lô hàng đang chuyển sang bước kiểm định chất lượng (QC).`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Hàng hóa đã hoàn tất sản xuất tại nhà máy',
          leadHtml: `Nhà cung cấp đã báo hoàn tất sản xuất cho đơn hàng <strong>${escHtml(data.orderNo)}</strong>. Bộ phận kiểm định CVC sẽ thực hiện kiểm tra chất lượng (QC) trước khi xuất xưởng.`,
          rows: [
            ['Mã đơn hàng', data.orderNo],
            ['Bước kế tiếp', 'Kiểm định chất lượng (QC)'],
          ],
          data,
        }),
        emailText: `Đơn hàng ${String(data.orderNo ?? '')} đã hoàn tất sản xuất và chuyển sang bước kiểm định QC.`,
      };
    },
  },
  'shipment.created': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const subject = `CVC — Đã tạo vận đơn cho đơn hàng ${String(data.orderNo ?? '')}`;
      return {
        title: 'Đơn hàng đã có mã vận đơn mới',
        body: `Đơn ${String(data.orderNo ?? '')} đang được vận chuyển qua ${String(data.carrier ?? '')} (mã vận đơn: ${String(data.trackingNo ?? '')}).`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Thông tin vận đơn của đơn hàng đã được khởi tạo',
          leadHtml: `Đơn hàng <strong>${escHtml(data.orderNo)}</strong> đã được bàn giao vận chuyển. Bạn có thể theo dõi hành trình các chặng trực tiếp trên hệ thống CVC.`,
          rows: [
            ['Mã đơn hàng', data.orderNo],
            ['Đơn vị vận chuyển', data.carrier],
            ['Mã vận đơn', data.trackingNo],
          ],
          data,
        }),
        emailText: `Đơn hàng ${String(data.orderNo ?? '')} đã có vận đơn: ${String(data.carrier ?? '')} · ${String(data.trackingNo ?? '')}.`,
      };
    },
  },
  'shipment.delivered': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => {
      const subject = `CVC — Đơn hàng ${String(data.orderNo ?? '')} đã giao tới nơi`;
      return {
        title: 'Hàng hóa đã giao tới nơi — Vui lòng kiểm nhận',
        body: `Vận đơn ${String(data.trackingNo ?? '')} của đơn ${String(data.orderNo ?? '')} đã giao thành công. Vui lòng kiểm tra hàng và xác nhận nhận hàng hoặc gửi khiếu nại nếu có sai khác.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Đơn hàng đã được đánh dấu giao thành công',
          leadHtml: `Lô hàng thuộc đơn <strong>${escHtml(data.orderNo)}</strong> đã giao tới địa chỉ nhận. Vui lòng kiểm đếm số lượng, chất lượng thực tế và bấm <strong>Xác nhận đã nhận hàng</strong> trên CVC (hoặc mở khiếu nại kèm ảnh/video trong thời hạn quy định).`,
          rows: [
            ['Mã đơn hàng', data.orderNo],
            ['Đơn vị vận chuyển', data.carrier],
            ['Mã vận đơn', data.trackingNo],
          ],
          mandatory: true,
          data,
        }),
        emailText: `Đơn hàng ${String(data.orderNo ?? '')} (vận đơn ${String(data.trackingNo ?? '')}) đã giao tới nơi. Vui lòng kiểm tra và xác nhận nhận hàng trên CVC.`,
      };
    },
  },
  'order.receipt_confirmed': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => {
      const subject = `CVC — Khách hàng đã xác nhận nhận hàng đơn ${String(data.orderNo ?? '')}`;
      return {
        title: 'Khách hàng đã xác nhận nhận đủ hàng',
        body: `Đơn hàng ${String(data.orderNo ?? '')} đã được khách hàng xác nhận nhận hàng thành công.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Khách hàng đã xác nhận nhận hàng thành công',
          leadHtml: `Bên mua đã xác nhận nhận hàng cho đơn <strong>${escHtml(data.orderNo)}</strong>. Đơn hàng chuyển sang bước đối soát tất toán theo quy định hợp đồng.`,
          rows: [['Mã đơn hàng', data.orderNo]],
          mandatory: true,
          data,
        }),
        emailText: `Khách hàng đã xác nhận nhận hàng cho đơn ${String(data.orderNo ?? '')}.`,
      };
    },
  },
  'shipping.stale': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const subject = `CVC — Nhắc cập nhật hành trình vận đơn ${String(data.trackingNo ?? '')}`;
      return {
        title: 'Vận đơn chưa có mốc hành trình mới',
        body: `Vận đơn ${String(data.trackingNo ?? '')} (đơn ${String(data.orderNo ?? '')}) đã quá ${String(data.days ?? 5)} ngày chưa có cập nhật chặng mới. Vui lòng kiểm tra và cập nhật.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Nhắc kiểm tra & cập nhật hành trình vận chuyển',
          leadHtml: `Vận đơn <strong>${escHtml(data.trackingNo)}</strong> của đơn hàng <strong>${escHtml(data.orderNo)}</strong> chưa có mốc hành trình mới trong <strong>${escHtml(data.days ?? 5)} ngày</strong> qua. Nhà cung cấp / chuyên viên phụ trách vui lòng kiểm tra với hãng vận chuyển và cập nhật lên hệ thống.`,
          rows: [
            ['Mã đơn hàng', data.orderNo],
            ['Đơn vị vận chuyển', data.carrier],
            ['Mã vận đơn', data.trackingNo],
          ],
          data,
        }),
        emailText: `Vận đơn ${String(data.trackingNo ?? '')} (đơn ${String(data.orderNo ?? '')}) đã quá ${String(data.days ?? 5)} ngày chưa có mốc cập nhật mới.`,
      };
    },
  },
  // P4.17 — sample requests, shipping milestones and decisions.
  'sample.requested': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const subject = `CVC — Yêu cầu mẫu thử ${String(data.sampleNo ?? '')} (đơn ${String(data.orderNo ?? '')})`;
      return {
        title: 'Yêu cầu mẫu mới',
        body: `Đơn ${String(data.orderNo ?? '')} yêu cầu mẫu ${String(
          data.sampleNo ?? '',
        )}. Vui lòng chuẩn bị và cập nhật ảnh mẫu.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Yêu cầu chuẩn bị mẫu thử sản phẩm',
          leadHtml: `Đơn hàng <strong>${escHtml(data.orderNo)}</strong> vừa tạo yêu cầu mẫu <strong>${escHtml(data.sampleNo)}</strong>. Vui lòng chuẩn bị mẫu, tải ảnh chụp thực tế và cập nhật mã vận đơn gửi mẫu trên CVC.`,
          rows: [
            ['Mã đơn hàng', data.orderNo],
            ['Mã mẫu thử', data.sampleNo],
          ],
          data,
        }),
        emailText: `Đơn ${String(data.orderNo ?? '')} yêu cầu mẫu ${String(data.sampleNo ?? '')}. Vui lòng chuẩn bị và cập nhật ảnh mẫu.`,
      };
    },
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
    channels: ['in_app', 'email'],
    render: (data) => {
      const subject = `CVC — Mẫu thử ${String(data.sampleNo ?? '')} đã được gửi đi`;
      return {
        title: 'Mẫu đã được gửi',
        body: `Mẫu ${String(data.sampleNo ?? '')} đã gửi qua ${String(data.carrier ?? '')} · ${String(
          data.trackingNo ?? '',
        )}.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Mẫu thử đang trên đường giao đến bạn',
          leadHtml: `Mẫu thử <strong>${escHtml(data.sampleNo)}</strong> đã được bàn giao cho đơn vị chuyển phát.`,
          rows: [
            ['Mã mẫu thử', data.sampleNo],
            ['Đơn vị chuyển phát', data.carrier],
            ['Mã vận đơn', data.trackingNo],
          ],
          data,
        }),
        emailText: `Mẫu ${String(data.sampleNo ?? '')} đã gửi qua ${String(data.carrier ?? '')} · ${String(data.trackingNo ?? '')}.`,
      };
    },
  },
  'sample.delivered': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const subject = `CVC — Mẫu thử ${String(data.sampleNo ?? '')} đã giao tới nơi`;
      return {
        title: 'Mẫu đã tới nơi',
        body: `Mẫu ${String(data.sampleNo ?? '')} đã được đánh dấu giao. Vui lòng xác nhận nhận mẫu.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Mẫu thử đã tới nơi — Vui lòng kiểm tra & phản hồi',
          leadHtml: `Mẫu thử <strong>${escHtml(data.sampleNo)}</strong> đã được giao tới nơi. Vui lòng mở đơn hàng trên CVC để xác nhận đã nhận mẫu, phê duyệt mẫu chuẩn hoặc gửi yêu cầu chỉnh sửa.`,
          rows: [['Mã mẫu thử', data.sampleNo]],
          data,
        }),
        emailText: `Mẫu ${String(data.sampleNo ?? '')} đã tới nơi. Vui lòng xác nhận nhận mẫu và phản hồi kết quả duyệt trên CVC.`,
      };
    },
  },
  'sample.received': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Khách đã nhận mẫu',
      body: `Mẫu ${String(data.sampleNo ?? '')} đã được khách xác nhận nhận.`,
    }),
  },
  'sample.revision_requested': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const subject = `CVC — Yêu cầu chỉnh sửa mẫu ${String(data.sampleNo ?? '')} (vòng ${String(data.round ?? '')})`;
      return {
        title: 'Khách yêu cầu sửa mẫu',
        body: `Mẫu ${String(data.sampleNo ?? '')} cần sửa (vòng ${String(
          data.round ?? '',
        )}): ${String(data.note ?? '')}`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Khách hàng gửi yêu cầu điều chỉnh mẫu thử',
          leadHtml: `Mẫu <strong>${escHtml(data.sampleNo)}</strong> cần điều chỉnh ở vòng <strong>${escHtml(data.round)}</strong>. Vui lòng xem chi tiết góp ý kỹ thuật và cập nhật mẫu mới trên CVC.`,
          rows: [
            ['Mã mẫu thử', data.sampleNo],
            ['Vòng chỉnh sửa', data.round],
            ['Nội dung yêu cầu', data.note],
          ],
          data,
        }),
        emailText: `Mẫu ${String(data.sampleNo ?? '')} cần chỉnh sửa (vòng ${String(data.round ?? '')}): ${String(data.note ?? '')}.`,
      };
    },
  },
  'sample.approved': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const subject = `CVC — Mẫu thử ${String(data.sampleNo ?? '')} đã được phê duyệt`;
      return {
        title: 'Mẫu đã được duyệt',
        body: `Khách đã duyệt mẫu ${String(data.sampleNo ?? '')}. Đơn chuyển sang bước hợp đồng.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Mẫu đối chứng đã được phê duyệt',
          leadHtml: `Khách hàng đã chính thức phê duyệt mẫu thử <strong>${escHtml(data.sampleNo)}</strong>. Đơn hàng chuyển sang giai đoạn Ký hợp đồng mua bán / dịch vụ.`,
          rows: [['Mã mẫu thử', data.sampleNo]],
          data,
        }),
        emailText: `Khách hàng đã duyệt mẫu ${String(data.sampleNo ?? '')}. Đơn chuyển sang bước ký hợp đồng.`,
      };
    },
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
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => {
      const subject = `CVC — Hàng gửi bù khiếu nại ${String(data.claimNo ?? '')} đã giao tới nơi`;
      return {
        title: 'Hàng gửi bù đã tới nơi',
        body: `Khiếu nại ${String(data.claimNo ?? '')}: vui lòng xác nhận đã nhận ${String(
          data.missingQuantity ?? '',
        )} sản phẩm gửi bù.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Lô hàng gửi bù khiếu nại đã giao tới nơi',
          leadHtml: `Phần hàng gửi bù thuộc khiếu nại <strong>${escHtml(data.claimNo)}</strong> đã được giao. Vui lòng kiểm đếm và bấm xác nhận đã nhận đủ trên hệ thống CVC.`,
          rows: [
            ['Mã khiếu nại', data.claimNo],
            ['Số lượng gửi bù', data.missingQuantity],
          ],
          mandatory: true,
          data,
        }),
        emailText: `Khiếu nại ${String(data.claimNo ?? '')}: vui lòng xác nhận đã nhận ${String(data.missingQuantity ?? '')} sản phẩm gửi bù.`,
      };
    },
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
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => {
      const subject = `CVC — Đã ghi nhận yêu cầu rút tiền ${String(data.withdrawalNo ?? '')}`;
      return {
        title: 'Yêu cầu rút tiền mới',
        body: `Yêu cầu ${String(data.withdrawalNo ?? '')} rút ${String(data.amount ?? '')} ${
          data.currency ?? ''
        } đang chờ duyệt. Nội dung chuyển khoản: ${String(data.referenceCode ?? '')}.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Yêu cầu rút tiền đang chờ duyệt',
          leadHtml: `Hệ thống CVC đã ghi nhận yêu cầu rút tiền <strong>${escHtml(data.withdrawalNo)}</strong> và tạm giữ số dư tương ứng để bộ phận Tài chính xét duyệt chuyển khoản.`,
          rows: [
            ['Mã yêu cầu rút', data.withdrawalNo],
            ['Số tiền', `${String(data.amount ?? '')} ${String(data.currency ?? 'VND')}`.trim()],
            ['Mã tham chiếu', data.referenceCode],
          ],
          mandatory: true,
          data,
        }),
        emailText: `Đã ghi nhận yêu cầu rút tiền ${String(data.withdrawalNo ?? '')}: ${String(data.amount ?? '')} ${String(data.currency ?? 'VND')} (mã tham chiếu ${String(data.referenceCode ?? '')}).`,
      };
    },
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
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => {
      const subject = `CVC — Yêu cầu rút tiền ${String(data.withdrawalNo ?? '')} đã hủy`;
      return {
        title: 'Yêu cầu rút tiền đã hủy',
        body: `Yêu cầu ${String(data.withdrawalNo ?? '')} đã bị hủy${
          data.reason ? `: ${String(data.reason)}` : ''
        }. Số tiền đã được hoàn về ví khả dụng.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Yêu cầu rút tiền đã được hủy & hoàn lại số dư khả dụng',
          leadHtml: `Yêu cầu rút tiền <strong>${escHtml(data.withdrawalNo)}</strong> đã hủy. Toàn bộ số tiền tạm giữ đã được mở khóa trở lại ví khả dụng của bạn.`,
          rows: [
            ['Mã yêu cầu rút', data.withdrawalNo],
            ['Lý do hủy', data.reason ?? 'Theo yêu cầu người dùng'],
          ],
          mandatory: true,
          data,
        }),
        emailText: `Yêu cầu rút tiền ${String(data.withdrawalNo ?? '')} đã hủy${data.reason ? `: ${String(data.reason)}` : ''}. Số tiền đã được hoàn về ví khả dụng.`,
      };
    },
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
    channels: ['in_app', 'email'],
    render: (data) => {
      const subject = `CVC — Phản hồi mới cho Ticket hỗ trợ ${String(data.ticketNo ?? '')}`;
      return {
        title: 'CVC đã trả lời ticket hỗ trợ',
        body: `${String(data.ticketNo ?? '')} — ${String(
          data.subject ?? '',
        )}. Vào mục hỗ trợ để xem phản hồi.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Bộ phận Hỗ trợ CVC vừa phản hồi Ticket của bạn',
          leadHtml: `Ticket hỗ trợ <strong>${escHtml(data.ticketNo)}</strong> vừa có câu trả lời mới từ chuyên viên CVC. Vui lòng đăng nhập vào Hộp thư hỗ trợ để xem chi tiết và trao đổi tiếp nếu cần.`,
          rows: [
            ['Mã Ticket', data.ticketNo],
            ['Tiêu đề', data.subject],
          ],
          data,
        }),
        emailText: `CVC đã trả lời Ticket hỗ trợ ${String(data.ticketNo ?? '')} — ${String(data.subject ?? '')}.`,
      };
    },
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
    channels: ['in_app', 'email'],
    render: (data) => {
      const fmt = String(data.format ?? '').toUpperCase();
      const subject = `CVC — Báo cáo ${String(data.reportType ?? '')} (${fmt}) đã sẵn sàng tải về`;
      return {
        title: 'Báo cáo của bạn đã sẵn sàng',
        body: `Báo cáo ${String(data.reportType ?? '')} (${fmt}) đã tạo xong. Vào mục báo cáo để tải về.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Tệp báo cáo kết xuất đã sẵn sàng',
          leadHtml: `Hệ thống đã hoàn tất kết xuất báo cáo <strong>${escHtml(data.reportType)}</strong> ở định dạng <strong>${escHtml(fmt)}</strong>. Vui lòng đăng nhập CVC và mở mục Báo cáo để tải tệp về máy.`,
          rows: [
            ['Loại báo cáo', data.reportType],
            ['Định dạng', fmt],
          ],
          data,
        }),
        emailText: `Báo cáo ${String(data.reportType ?? '')} (${fmt}) của bạn đã sẵn sàng tải về trên CVC.`,
      };
    },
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
  // Phase G — Supplier storefront moderation, violation reports & Deal Room contact warning.
  'supplier.store_submitted': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Gian hàng nhà cung cấp mới gửi duyệt',
      body: `Gian hàng "${String(data.storeName ?? '')}" vừa gửi hồ sơ duyệt xuất bản công khai.`,
      emailSubject: `CVC — Gian hàng "${String(data.storeName ?? '')}" chờ duyệt`,
      emailHtml: `<p>Gian hàng <strong>${String(data.storeName ?? '')}</strong> vừa gửi yêu cầu duyệt nội dung công khai. Vui lòng vào hàng đợi Admin Catalog / Gian hàng để đối chiếu và phê duyệt.</p>`,
      emailText: `Gian hàng "${String(data.storeName ?? '')}" vừa gửi yêu cầu duyệt công khai.`,
    }),
  },
  'supplier.store_approved': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Gian hàng của bạn đã được duyệt hiển thị công khai',
      body: `Gian hàng "${String(data.storeName ?? '')}" đã được CVC phê duyệt và hiển thị công khai.${data.note ? ` Ghi chú: ${String(data.note)}` : ''}`,
      emailSubject: `CVC — Gian hàng "${String(data.storeName ?? '')}" đã được phê duyệt`,
      emailHtml: `<p>Chúc mừng! Gian hàng <strong>${String(data.storeName ?? '')}</strong> của bạn đã được CVC phê duyệt và xuất bản công khai tại <code>/gian-hang/${String(data.slug ?? '')}</code>.</p>${data.note ? `<p>Ghi chú: ${String(data.note)}</p>` : ''}`,
      emailText: `Gian hàng "${String(data.storeName ?? '')}" đã được CVC phê duyệt công khai.`,
    }),
  },
  'supplier.store_rejected': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Gian hàng chưa được duyệt',
      body: `Hồ sơ gian hàng "${String(data.storeName ?? '')}" bị từ chối: ${String(data.reason ?? 'Cần rà soát lại nội dung')}.`,
      emailSubject: `CVC — Gian hàng "${String(data.storeName ?? '')}" chưa được phê duyệt`,
      emailHtml: `<p>Yêu cầu duyệt gian hàng <strong>${String(data.storeName ?? '')}</strong> chưa được chấp thuận.</p><p><strong>Lý do:</strong> ${String(data.reason ?? 'Cần rà soát lại nội dung')}</p>`,
      emailText: `Gian hàng "${String(data.storeName ?? '')}" chưa được duyệt. Lý do: ${String(data.reason ?? '')}.`,
    }),
  },
  'supplier.store_changes_requested': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'CVC yêu cầu chỉnh sửa nội dung gian hàng',
      body: `Gian hàng "${String(data.storeName ?? '')}" cần chỉnh sửa trước khi xuất bản: ${String(data.reason ?? '')}.`,
      emailSubject: `CVC — Yêu cầu chỉnh sửa gian hàng "${String(data.storeName ?? '')}"`,
      emailHtml: `<p>CVC đề nghị bạn cập nhật thêm thông tin cho gian hàng <strong>${String(data.storeName ?? '')}</strong> trước khi phê duyệt:</p><p><strong>Nội dung cần sửa:</strong> ${String(data.reason ?? '')}</p>`,
      emailText: `Gian hàng "${String(data.storeName ?? '')}" cần chỉnh sửa: ${String(data.reason ?? '')}.`,
    }),
  },
  'supplier.store_suspended': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => ({
      title: 'Gian hàng của bạn đã bị tạm ngưng hiển thị',
      body: `Gian hàng "${String(data.storeName ?? '')}" đã tạm ẩn khỏi danh mục công khai. Lý do: ${String(data.reason ?? 'Vi phạm quy chế gian hàng')}.`,
      emailSubject: `CVC — Tạm ngưng hiển thị gian hàng "${String(data.storeName ?? '')}"`,
      emailHtml: `<p>Gian hàng <strong>${String(data.storeName ?? '')}</strong> đã bị tạm ngưng hiển thị công khai.</p><p><strong>Lý do:</strong> ${String(data.reason ?? 'Vi phạm quy chế gian hàng')}</p><p>Vui lòng liên hệ bộ phận hỗ trợ CVC để giải trình và mở lại.</p>`,
      emailText: `Gian hàng "${String(data.storeName ?? '')}" đã bị tạm ngưng hiển thị. Lý do: ${String(data.reason ?? '')}.`,
    }),
  },
  'supplier.store_restored': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Gian hàng của bạn đã được khôi phục hiển thị',
      body: `Gian hàng "${String(data.storeName ?? '')}" đã hoạt động trở lại trên trang công khai.`,
      emailSubject: `CVC — Đã khôi phục gian hàng "${String(data.storeName ?? '')}"`,
      emailHtml: `<p>Gian hàng <strong>${String(data.storeName ?? '')}</strong> của bạn đã được mở lại và hiển thị công khai bình thường.</p>`,
      emailText: `Gian hàng "${String(data.storeName ?? '')}" đã được khôi phục hiển thị công khai.`,
    }),
  },
  'supplier.store_reported': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      title: 'Báo cáo vi phạm gian hàng mới',
      body: `Gian hàng "${String(data.storeName ?? '')}" vừa bị báo cáo (${String(data.reason ?? 'OTHER')}). Vui lòng kiểm tra hàng đợi báo cáo.`,
      emailSubject: `CVC — Báo cáo vi phạm gian hàng "${String(data.storeName ?? '')}"`,
      emailHtml: `<p>Gian hàng <strong>${String(data.storeName ?? '')}</strong> (<code>${String(data.slug ?? '')}</code>) vừa nhận báo cáo vi phạm loại <strong>${String(data.reason ?? 'OTHER')}</strong>.</p><p>${String(data.details ?? '')}</p>`,
      emailText: `Gian hàng "${String(data.storeName ?? '')}" vừa nhận báo cáo vi phạm (${String(data.reason ?? 'OTHER')}).`,
    }),
  },
  'deal.contact_flagged': {
    channels: ['in_app'],
    render: (data) => ({
      title: 'Cảnh báo dấu hiệu chia sẻ liên hệ trực tiếp trong Deal Room',
      body: `Phòng thương lượng ${String(data.roomId ?? '')} có tin nhắn nghi chứa thông tin liên hệ trực tiếp (${String(data.matches ?? '')}). Vui lòng kiểm tra.`,
    }),
  },
  // F46 / C6 — Supplier bank account verification queue alert for Admin Ops/Finance.
  'supplier.bank_verification_needed': {
    channels: ['in_app', 'email'],
    mandatory: true,
    render: (data) => {
      const subject = `CVC — Cần xác minh tài khoản ngân hàng Nhà cung cấp "${String(data.supplierName ?? '')}"`;
      return {
        title: 'Nhà cung cấp cập nhật tài khoản ngân hàng chờ xác minh',
        body: `Nhà cung cấp "${String(data.supplierName ?? '')}" vừa khai báo/cập nhật tài khoản nhận tiền (${String(data.bankName ?? '')} · ****${String(data.accountNoLast4 ?? '')}). Cần Admin kiểm tra và xác minh.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Yêu cầu xác minh tài khoản nhận tiền của Nhà cung cấp',
          leadHtml: `Nhà cung cấp <strong>${escHtml(data.supplierName)}</strong> vừa gửi hoặc cập nhật thông tin tài khoản ngân hàng nhận thanh toán. Vui lòng vào trang Quản trị Nhà cung cấp để đối chiếu hồ sơ pháp lý và xác minh.`,
          rows: [
            ['Nhà cung cấp', data.supplierName],
            ['Ngân hàng', data.bankName],
            [
              '4 số cuối tài khoản',
              data.accountNoLast4 ? `****${String(data.accountNoLast4)}` : undefined,
            ],
            ['Loại tiền', data.bankCurrency],
          ],
          mandatory: true,
          data,
        }),
        emailText: `Nhà cung cấp "${String(data.supplierName ?? '')}" vừa cập nhật tài khoản ngân hàng (${String(data.bankName ?? '')}) và đang chờ Admin xác minh trên CVC.`,
      };
    },
  },
  'retail.allocation_ready': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const subject = `CVC — Có đợt phân bổ hàng bán giùm mới về ${String(data.storeName ?? 'điểm bán')}`;
      return {
        title: 'Có đợt phân bổ hàng bán giùm mới',
        body: `Điểm bán ${String(data.storeName ?? '')} có phiếu điều phối hàng mới. Vui lòng kiểm đếm thực nhận và xác nhận trên hệ thống.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Thông báo điều phối hàng Bán giùm về điểm bán',
          leadHtml: `CVC vừa tạo đợt điều phối hàng mới về <strong>${escHtml(data.storeName ?? 'điểm bán của bạn')}</strong>. Vui lòng kiểm đếm số lượng thực tế khi nhận hàng và xác nhận trên màn hình Điều phối hàng hóa.`,
          rows: [['Điểm bán', data.storeName]],
          data,
        }),
        emailText: `Có đợt phân bổ hàng bán giùm mới về ${String(data.storeName ?? 'điểm bán')}. Vui lòng kiểm đếm và xác nhận trên CVC.`,
      };
    },
  },
  'inspection.assigned': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const subject = `CVC — Phân công lịch kiểm tra thực địa tại ${String(data.storeName ?? 'điểm bán')}`;
      return {
        title: 'Bạn được phân công lịch kiểm tra thực địa',
        body: `Phiếu kiểm kê thực địa tại ${String(data.storeName ?? 'điểm bán')} đã sẵn sàng để kiểm đếm đối chiếu tồn kho.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Phân công kiểm tra thực địa điểm bán',
          leadHtml: `Bạn vừa được phân công thực hiện kiểm kê thực địa tại <strong>${escHtml(data.storeName ?? 'điểm bán')}</strong>. Vui lòng mở ứng dụng Kiểm tra thực địa để nhập số lượng đếm thực tế và ảnh hiện trường.`,
          rows: [['Điểm bán', data.storeName]],
          data,
        }),
        emailText: `Bạn được phân công kiểm tra thực địa tại ${String(data.storeName ?? 'điểm bán')}.`,
      };
    },
  },
  // H5.2 — VN Intake Lead reassigns an intake sheet to a VN intake officer.
  'sourcing.intake_assigned': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const requestNo = String(data.requestNo ?? '');
      const productName = String(data.productName ?? '');
      const subject = `CVC — Bạn được phân công xử lý phiếu tìm nguồn ${requestNo}`;
      return {
        title: `Bạn được phân công phiếu tiếp nhận ${requestNo}`,
        body: `Trưởng nhóm vừa phân công cho bạn xử lý phiếu "${productName || requestNo}". Vui lòng kiểm tra checklist 4 mục trong hạn SLA 48h.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Phân công xử lý phiếu tiếp nhận tìm nguồn',
          leadHtml: `Bạn vừa được phân công phụ trách phiếu yêu cầu tìm nguồn <strong>${escHtml(requestNo)}</strong>. Vui lòng mở Cổng Tiếp nhận Việt Nam để rà soát thông tin và hoàn tất checklist 4 mục trong SLA 48h.`,
          rows: [
            ['Mã phiếu', data.requestNo],
            ['Sản phẩm', data.productName],
            ['Ghi chú phân công', data.note],
          ],
          data,
        }),
        emailText: `Bạn được phân công xử lý phiếu tiếp nhận tìm nguồn ${requestNo} (${productName}).`,
      };
    },
  },
  // H5.2 — VN Intake dispatches a PII-free bilingual sourcing task to CN01..CN09.
  'sourcing.cn_task_dispatched': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const requestNo = String(data.requestNo ?? '');
      const teamCode = String(data.teamCode ?? '');
      const productNameZh = String(data.productNameZh ?? data.productNameVi ?? '');
      const subject = `CVC [${teamCode}] — 新寻源任务 / Phiếu tìm nguồn mới ${requestNo}`;
      return {
        title: `[${teamCode}] 新寻源任务 / Phiếu tìm nguồn mới ${requestNo}`,
        body: `Đội ${teamCode} vừa nhận phiếu tìm nguồn "${productNameZh || requestNo}". Vui lòng bấm Nhận việc (接单处理) và báo giá trong SLA 48h.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: `[${teamCode}] 新寻源需求单 / Phiếu chuyển tìm nguồn mới`,
          leadHtml: `Bộ phận Tiếp nhận Việt Nam vừa gửi phiếu tìm nguồn <strong>${escHtml(requestNo)}</strong> sang đội <strong>${escHtml(teamCode)}</strong>.`,
          rows: [
            ['Mã phiếu / 单号', data.requestNo],
            ['Đội phụ trách / 组别', data.teamCode],
            ['Sản phẩm / 产品名称', data.productNameZh ?? data.productNameVi],
          ],
          data,
        }),
        emailText: `[${teamCode}] Phiếu tìm nguồn mới ${requestNo}: ${productNameZh}.`,
      };
    },
  },
  // H5.3 — CN team asks VN intake team a technical clarification question.
  'sourcing.thread_vn': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      emailSubject: 'CVC · Tin nhắn nội bộ VN ↔ TQ',
      title: 'Tin nội bộ từ ' + String(data.teamCode),
      body: 'Mở hội thoại phiếu ' + String(data.requestNo),
    }),
  },
  'sourcing.thread_cn': {
    channels: ['in_app', 'email'],
    render: (data) => ({
      emailSubject: 'CVC · 越南团队发来新消息',
      title: '越南团队发来新消息',
      body: '查看需求单 ' + String(data.requestNo),
    }),
  },
  'sourcing.cn_clarification_asked': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const requestNo = String(data.requestNo ?? '');
      const teamCode = String(data.teamCode ?? '');
      const question = 'Mở phiếu để xem câu hỏi kỹ thuật.';
      const subject = `CVC — Đội ${teamCode} cần làm rõ thông số phiếu ${requestNo}`;
      return {
        title: `Đội ${teamCode} hỏi lại thông số phiếu ${requestNo}`,
        body: question.slice(0, 220),
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: `Câu hỏi làm rõ thông số từ Đội Tìm nguồn ${escHtml(teamCode)}`,
          leadHtml: `Nhân viên đội <strong>${escHtml(teamCode)}</strong> vừa gửi câu hỏi làm rõ kỹ thuật cho phiếu <strong>${escHtml(requestNo)}</strong>.`,
          rows: [
            ['Mã phiếu', data.requestNo],
            ['Đội Trung Quốc', data.teamCode],
            ['Nội dung câu hỏi', question],
          ],
          data,
        }),
        emailText: `Đội ${teamCode} hỏi lại thông số phiếu ${requestNo}: ${question}`,
      };
    },
  },
  // H5.3 — VN intake team replies to CN team's technical clarification.
  'sourcing.vn_clarification_replied': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const requestNo = String(data.requestNo ?? '');
      const reply = '请打开需求单查看回复。 Mở phiếu để xem phản hồi.';
      const subject = `CVC — 越南团队已回复参数疑问 / Phản hồi làm rõ ${requestNo}`;
      return {
        title: `越南团队已回复 / Bộ phận VN đã phản hồi ${requestNo}`,
        body: reply.slice(0, 220),
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: `越南团队已回复参数说明 / Phản hồi kỹ thuật cho ${escHtml(requestNo)}`,
          leadHtml: `越南接单团队已回复单号 <strong>${escHtml(requestNo)}</strong> 的技术参数疑问。`,
          rows: [
            ['单号 / Mã phiếu', data.requestNo],
            ['回复内容 / Nội dung', reply],
          ],
          data,
        }),
        emailText: `[${requestNo}] ${reply}`,
      };
    },
  },
  // H5.3 — CN team submits 1..N vetted supplier quote options back to VN team.
  'sourcing.cn_results_submitted': {
    channels: ['in_app', 'email'],
    render: (data) => {
      const requestNo = String(data.requestNo ?? '');
      const teamCode = String(data.teamCode ?? '');
      const optionCount = String(data.optionCount ?? '1');
      const subject = `CVC — Đội ${teamCode} đã gửi ${optionCount} phương án báo giá cho phiếu ${requestNo}`;
      return {
        title: `Đội ${teamCode} đã trả ${optionCount} phương án NCC cho ${requestNo}`,
        body: `Phiếu ${requestNo} vừa nhận ${optionCount} phương án nhà cung cấp & báo giá CNY từ đội ${teamCode}. Vui lòng kiểm duyệt để gửi khách.`,
        emailSubject: subject,
        emailHtml: buildEmailLayout({
          subject,
          heading: 'Đội Tìm nguồn Trung Quốc đã bàn giao kết quả báo giá',
          leadHtml: `Đội <strong>${escHtml(teamCode)}</strong> vừa hoàn tất tìm nguồn và gửi <strong>${escHtml(optionCount)} phương án nhà cung cấp</strong> về bộ phận Việt Nam cho phiếu <strong>${escHtml(requestNo)}</strong>.`,
          rows: [
            ['Mã phiếu', data.requestNo],
            ['Đội Trung Quốc', data.teamCode],
            ['Số phương án NCC', data.optionCount],
          ],
          data,
        }),
        emailText: `Đội ${teamCode} đã gửi ${optionCount} phương án báo giá CNY cho phiếu ${requestNo}.`,
      };
    },
  },
};
