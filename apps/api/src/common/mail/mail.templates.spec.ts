import {
  appendUnsubscribeFooterText,
  otpHtml,
  otpText,
  passwordChangedHtml,
  renderResponsiveEmailLayout,
  resetPasswordHtml,
  verifyEmailHtml,
} from './mail.templates';

describe('mail templates', () => {
  it('verification email carries the one-time link and validity window', () => {
    const html = verifyEmailHtml('https://app/verify-email?token=abc123', 24);
    expect(html).toContain('https://app/verify-email?token=abc123');
    expect(html).toContain('24');
  });

  it('OTP email carries the 6-digit code and expiry, but nothing else sensitive', () => {
    const text = otpText('012345', 5);
    expect(text).toContain('012345');
    expect(text).toContain('5 phút');
    expect(otpHtml('012345', 5)).toContain('012345');
  });

  it('reset email carries the reset link and short validity', () => {
    const html = resetPasswordHtml('https://app/reset-password?token=xyz789', 60);
    expect(html).toContain('https://app/reset-password?token=xyz789');
    expect(html).toContain('60');
  });

  it('password-changed notice tells the user and asks to act if unauthorized', () => {
    const html = passwordChangedHtml('2026-11-13T00:00:00.000Z');
    expect(html).toContain('2026-11-13');
    expect(html).toContain('đăng xuất');
  });

  it('wraps body in responsive CVC HTML layout with signed unsubscribe link only for optional emails (P5.19)', () => {
    const optionalHtml = renderResponsiveEmailLayout({
      title: 'CVC — Thông báo lô hàng',
      bodyHtml: '<p>Nội dung thử nghiệm</p>',
      mandatory: false,
      unsubscribeUrl: 'https://cvc.example/api/v1/notifications/unsubscribe?token=signed123',
    });
    expect(optionalHtml).toContain('<!DOCTYPE html>');
    expect(optionalHtml).toContain('max-width:600px');
    expect(optionalHtml).toContain('Tắt thông báo email không bắt buộc');
    expect(optionalHtml).toContain('token=signed123');

    const mandatoryHtml = renderResponsiveEmailLayout({
      title: 'CVC — Bảo mật',
      bodyHtml: '<p>Cảnh báo bảo mật</p>',
      mandatory: true,
      unsubscribeUrl: 'https://cvc.example/api/v1/notifications/unsubscribe?token=signed123',
    });
    expect(mandatoryHtml).toContain('bắt buộc từ hệ thống CVC');
    expect(mandatoryHtml).not.toContain('token=signed123');

    expect(
      appendUnsubscribeFooterText('Xin chào', false, 'https://cvc.example/unsub?token=abc'),
    ).toContain('https://cvc.example/unsub?token=abc');
    expect(
      appendUnsubscribeFooterText('Xin chào', true, 'https://cvc.example/unsub?token=abc'),
    ).toBe('Xin chào');
  });
});
