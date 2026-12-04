import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { type Transporter } from 'nodemailer';

export interface RawEmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
}

export interface EmailSendResult {
  messageId?: string;
}

// P5.19 — Pluggable SMTP / email provider adapter.
// Dev/test points to Mailpit (`MAIL_HOST=mailpit, MAIL_PORT=1025`);
// staging/production points to Gmail SMTP (`MAIL_HOST=smtp.gmail.com, MAIL_PORT=465`
// with implicit TLS `secure: true` from connection start) or Google Workspace/custom SMTP.
export interface EmailProvider {
  readonly name: string;
  send(message: RawEmailMessage): Promise<EmailSendResult>;
}

export const EMAIL_PROVIDER = Symbol('EMAIL_PROVIDER');

@Injectable()
export class SmtpEmailProvider implements EmailProvider {
  readonly name = 'smtp';
  private readonly transporter: Transporter;
  private readonly from: string;

  constructor(config: ConfigService) {
    const host = config.get<string>('mail.host', 'localhost');
    const port = config.get<number>('mail.port', 1025);
    const secure = config.get<boolean>('mail.secure', port === 465);
    const user = config.get<string>('mail.user', '');
    const pass = config.get<string>('mail.pass', '');
    this.from = config.get<string>('mail.from', 'CVC <no-reply@cvc.local>');

    this.transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: user && pass ? { user, pass } : undefined,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
  }

  async send(message: RawEmailMessage): Promise<EmailSendResult> {
    const info = await this.transporter.sendMail({
      from: this.from,
      to: message.to,
      subject: message.subject,
      html: message.html,
      text: message.text,
      headers: message.headers,
    });
    return { messageId: typeof info?.messageId === 'string' ? info.messageId : undefined };
  }
}
