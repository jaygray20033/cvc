// Plain-text/HTML builders for auth emails (Vietnamese user-facing copy).
// Kept as pure functions so they are trivial to test; real i18n templates
// land with the notification engine (P2.18).

export function verifyEmailHtml(verifyUrl: string, ttlHours: number): string {
  return [
    '<p>Xin chào,</p>',
    `<p>Bạn vừa đăng ký tài khoản tại CVC. Nhấn vào đường dẫn dưới đây để xác minh email (hạn ${ttlHours} giờ):</p>`,
    `<p><a href="${verifyUrl}">Xác minh email</a></p>`,
    `<p>Nếu nút không hoạt động, mở đường dẫn sau: <code>${verifyUrl}</code></p>`,
    '<p>Nếu bạn không đăng ký tài khoản, hãy bỏ qua email này.</p>',
    '<p>Trân trọng,<br/>CVC</p>',
  ].join('\n');
}

export function verifyEmailText(verifyUrl: string, ttlHours: number): string {
  return `Bạn vừa đăng ký tài khoản tại CVC. Mở đường dẫn sau để xác minh email (hạn ${ttlHours} giờ): ${verifyUrl}\nNếu bạn không đăng ký, hãy bỏ qua email này.`;
}

export function otpHtml(code: string, minutes: number): string {
  return [
    '<p>Xin chào,</p>',
    `<p>Mã OTP đăng nhập CVC của bạn là:</p>`,
    `<p style="font-size:24px;letter-spacing:4px"><strong>${code}</strong></p>`,
    `<p>Mã có hiệu lực ${minutes} phút. Không chia sẻ mã này với bất kỳ ai.</p>`,
    '<p>Nếu bạn không yêu cầu mã, hãy bỏ qua email này.</p>',
    '<p>Trân trọng,<br/>CVC</p>',
  ].join('\n');
}

export function otpText(code: string, minutes: number): string {
  return `Mã OTP đăng nhập CVC của bạn là ${code} (hạn ${minutes} phút). Không chia sẻ mã này với bất kỳ ai.`;
}

export function resetPasswordHtml(resetUrl: string, ttlMinutes: number): string {
  return [
    '<p>Xin chào,</p>',
    `<p>Bạn (hoặc ai đó) vừa yêu cầu đặt lại mật khẩu tài khoản CVC. Mở đường dẫn dưới đây để đặt mật khẩu mới (hạn ${ttlMinutes} phút):</p>`,
    `<p><a href="${resetUrl}">Đặt lại mật khẩu</a></p>`,
    `<p>Nếu nút không hoạt động, mở đường dẫn sau: <code>${resetUrl}</code></p>`,
    '<p>Nếu bạn không yêu cầu, hãy bỏ qua email này — mật khẩu hiện tại vẫn còn hiệu lực.</p>',
    '<p>Trân trọng,<br/>CVC</p>',
  ].join('\n');
}

export function resetPasswordText(resetUrl: string, ttlMinutes: number): string {
  return `Bạn (hoặc ai đó) vừa yêu cầu đặt lại mật khẩu tài khoản CVC. Mở đường dẫn sau để đặt mật khẩu mới (hạn ${ttlMinutes} phút): ${resetUrl}\nNếu bạn không yêu cầu, hãy bỏ qua email này.`;
}

export function passwordChangedHtml(changedAt: string): string {
  return [
    '<p>Xin chào,</p>',
    `<p>Mật khẩu tài khoản CVC của bạn vừa được thay đổi lúc ${changedAt}. Tất cả phiên đăng nhập đã bị đăng xuất.</p>`,
    '<p>Nếu không phải bạn thay đổi, hãy đặt lại mật khẩu ngay và liên hệ bộ phận hỗ trợ.</p>',
    '<p>Trân trọng,<br/>CVC</p>',
  ].join('\n');
}

export function passwordChangedText(changedAt: string): string {
  return `Mật khẩu tài khoản CVC của bạn vừa được thay đổi lúc ${changedAt}. Tất cả phiên đăng nhập đã bị đăng xuất. Nếu không phải bạn thay đổi, hãy đặt lại mật khẩu ngay và liên hệ bộ phận hỗ trợ.`;
}

// KYC review result emails (P2.13). status: PENDING/NEED_MORE/APPROVED/REJECTED.
export function kycStatusHtml(status: string, reason?: string): string {
  const lines: Record<string, string[]> = {
    APPROVED: [
      '<p>Xin chào,</p>',
      '<p>Hồ sơ KYC của bạn đã được <strong>duyệt</strong>. Bạn có thể tiếp tục sử dụng đầy đủ tính năng của CVC.</p>',
    ],
    NEED_MORE: [
      '<p>Xin chào,</p>',
      `<p>CVC cần bạn bổ sung thêm giấy tờ: <strong>${reason ?? ''}</strong></p>`,
      '<p>Vui lòng đăng nhập và tải lại giấy tờ theo yêu cầu.</p>',
    ],
    REJECTED: [
      '<p>Xin chào,</p>',
      `<p>Hồ sơ KYC của bạn <strong>chưa được duyệt</strong>. Lý do: <strong>${reason ?? ''}</strong></p>`,
      '<p>Bạn có thể nộp lại hồ sơ sau khi hoàn chỉnh.</p>',
    ],
    PENDING: [
      '<p>Xin chào,</p>',
      '<p>Bạn vừa nộp hồ sơ KYC. CVC sẽ xem xét và phản hồi trong thời gian sớm nhất.</p>',
    ],
  };
  return [...(lines[status] ?? lines.PENDING), '<p>Trân trọng,<br/>CVC</p>'].join('\n');
}

export function kycStatusText(status: string, reason?: string): string {
  const messages: Record<string, string> = {
    APPROVED: 'Hồ sơ KYC của bạn đã được duyệt.',
    NEED_MORE: `CVC cần bạn bổ sung thêm giấy tờ: ${reason ?? ''}.`,
    REJECTED: `Hồ sơ KYC của bạn chưa được duyệt. Lý do: ${reason ?? ''}. Bạn có thể nộp lại hồ sơ sau khi hoàn chỉnh.`,
    PENDING: 'Bạn vừa nộp hồ sơ KYC. CVC sẽ xem xét và phản hồi sớm nhất.',
  };
  return messages[status] ?? messages.PENDING;
}

export function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// P5.19 / C6: shared responsive HTML layout compatible with Gmail & Outlook.
export function renderResponsiveEmailLayout(options: {
  title: string;
  bodyHtml: string;
  mandatory?: boolean;
  unsubscribeUrl?: string | null;
}): string {
  const safeTitle = escapeHtmlAttr(options.title);
  const footerNote = options.mandatory
    ? '<p style="margin:0;color:#64748b;font-size:12px;line-height:1.5;">Đây là email giao dịch / bảo mật bắt buộc từ hệ thống CVC nên không thể tắt.</p>'
    : options.unsubscribeUrl
      ? `<p style="margin:0;color:#64748b;font-size:12px;line-height:1.5;">Bạn nhận được email này theo tùy chọn thông báo trên CVC. <a href="${escapeHtmlAttr(options.unsubscribeUrl)}" style="color:#0f766e;text-decoration:underline;">Tắt thông báo email không bắt buộc</a>.</p>`
      : '<p style="margin:0;color:#64748b;font-size:12px;line-height:1.5;">Thông báo tự động từ nền tảng CVC — Tìm nguồn hàng · Mua hộ · Bán giùm.</p>';

  return [
    '<!DOCTYPE html>',
    '<html lang="vi">',
    '<head>',
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0" />',
    `<title>${safeTitle}</title>`,
    '</head>',
    '<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Arial,sans-serif;color:#0f172a;">',
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f1f5f9;padding:24px 12px;">',
    '  <tr>',
    '    <td align="center">',
    '      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;background-color:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;">',
    '        <tr>',
    '          <td style="background-color:#0f172a;padding:18px 24px;">',
    '            <span style="color:#ffffff;font-size:18px;font-weight:700;letter-spacing:0.5px;">CVC</span>',
    '            <span style="color:#94a3b8;font-size:13px;margin-left:8px;">Tìm nguồn hàng · Mua hộ · Bán giùm</span>',
    '          </td>',
    '        </tr>',
    '        <tr>',
    '          <td style="padding:24px;font-size:15px;line-height:1.6;color:#1e293b;">',
    options.bodyHtml,
    '          </td>',
    '        </tr>',
    '        <tr>',
    '          <td style="padding:16px 24px;background-color:#f8fafc;border-top:1px solid #e2e8f0;">',
    `            ${footerNote}`,
    '          </td>',
    '        </tr>',
    '      </table>',
    '    </td>',
    '  </tr>',
    '</table>',
    '</body>',
    '</html>',
  ].join('\n');
}

export function appendUnsubscribeFooterText(
  text: string,
  mandatory: boolean,
  unsubscribeUrl?: string | null,
): string {
  if (mandatory || !unsubscribeUrl) return text;
  return `${text}\n\n---\nTắt nhận thông báo email không bắt buộc: ${unsubscribeUrl}`;
}

export function renderUnsubscribeConfirmationHtml(): string {
  return renderResponsiveEmailLayout({
    title: 'Đã tắt thông báo email không bắt buộc — CVC',
    mandatory: false,
    bodyHtml: [
      '<h2 style="margin:0 0 12px 0;font-size:18px;color:#0f172a;">Đã cập nhật tùy chọn nhận email</h2>',
      '<p style="margin:0 0 12px 0;">Bạn đã tắt nhận các email thông báo <strong>không bắt buộc</strong> từ CVC.</p>',
      '<p style="margin:0;color:#475569;font-size:14px;">Lưu ý: các email quan trọng và bắt buộc (mã OTP, bảo mật tài khoản, thanh toán/rút tiền, ký hợp đồng, khiếu nại và hoàn hàng 45 ngày) vẫn được gửi bình thường để bảo vệ quyền lợi của bạn.</p>',
    ].join('\n'),
  });
}
