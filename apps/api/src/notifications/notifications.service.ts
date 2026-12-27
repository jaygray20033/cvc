import { createHmac, timingSafeEqual } from 'node:crypto';

import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';

import { ErrorCode } from '../common/errors/error-codes';
import { MailService } from '../common/mail/mail.service';
import { escapeHtmlAttr } from '../common/mail/mail.templates';
import { assertOwned } from '../common/policies/ownership';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { SystemSettingsService } from '../settings/system-settings.service';
import { hiddenSourcingNotices, mayDeliver, noticeData } from '../sourcing-ops/sourcing-notice';
import {
  ACTIVE_NOTIFICATION_CHANNELS,
  NOTIFICATION_CHANNELS,
  type NotificationChannel,
} from './notification-channel';
import { NOTIFICATION_TEMPLATES } from './notification-templates';
import type { UpdatePreferencesInput } from './notifications.dto';

interface UnsubscribeTokenPayload {
  uid: string;
  exp: number;
  p: 'unsub_email';
}

// Notification engine (P2.18 / P5.18 / P5.19).
// Delivers exclusively via `in_app` + `email` (no SMS/ZNS per D13).
// Mandatory events (signing, payment proofs, payments/withdrawals, claims,
// 45-day returns, security) ALWAYS bypass user opt-outs and global optional
// email toggle, whereas non-mandatory emails include a signed token unsubscribe
// link. Extra plug-in channels registered on `NOTIFICATION_CHANNELS` are
// invoked through the kept `NotificationChannel` interface.
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly signingSecret: string;
  private readonly apiUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly realtime: RealtimeService,
    private readonly settings: SystemSettingsService,
    @Inject(NOTIFICATION_CHANNELS) private readonly extraChannels: NotificationChannel[],
    config: ConfigService,
  ) {
    this.signingSecret = config.get<string>('jwt.accessSecret', 'cvc-unsub-fallback-secret');
    this.apiUrl = config.get<string>('app.apiUrl', 'http://localhost:3000').replace(/\/+$/, '');
  }

  async emit(event: string, userId: string, data: Record<string, unknown> = {}): Promise<void> {
    const deliver = await this.stage(this.prisma, event, userId, data);
    await deliver();
  }

  async stageCustomerQuestion(
    tx: Prisma.TransactionClient,
    input: {
      buyerId: string;
      requestId: string;
      requestNo: string;
      channel: 'EMAIL' | 'WEB_CHAT';
      contactEmail: string | null;
      question: string;
    },
  ) {
    const { buyerId: userId, requestId, requestNo, question } = input;
    const event = 'sourcing.customer_question';
    const title = 'CVC — Cần bổ sung thông tin phiếu ' + requestNo;
    const prefs = await tx.notificationPreference.findUnique({ where: { userId } });
    const unavailable = new UnprocessableEntityException({
      code: 'CONTACT_CHANNEL_DISABLED',
      message: 'Kênh này chưa khả dụng. Phiếu chưa chuyển sang chờ.',
    });
    if (!(await mayDeliver(tx, userId, event, { requestId }))) throw unavailable;
    if (input.channel === 'EMAIL') {
      if (
        !input.contactEmail ||
        prefs?.email === false ||
        !(await this.settings.get<boolean>('notifications.emailEnabled'))
      )
        throw unavailable;
      try {
        await this.mail.send(
          {
            userId,
            event,
            to: input.contactEmail,
            subject: title,
            text: question,
            html: '<p>' + escapeHtmlAttr(question).replace(/\n/g, '<br>') + '</p>',
            category: 'OPTIONAL',
          },
          tx,
        );
      } catch {
        throw new UnprocessableEntityException({
          code: 'CONTACT_EMAIL_NOT_QUEUED',
          message: 'Chưa xếp hàng được email. Phiếu chưa chuyển sang chờ.',
        });
      }
      return;
    }
    if (prefs?.inApp === false) throw unavailable;
    const data = { requestId, requestNo };
    const row = await tx.notification.create({
      data: { userId, event, title, body: question, data },
    });
    return async () => {
      if (!(await mayDeliver(this.prisma, userId, event, data))) return;
      this.realtime.toUser(userId, 'notification.new', {
        id: row.id,
        event,
        title,
        body: question,
        data,
        isMandatory: false,
        createdAt: row.createdAt,
      });
    };
  }

  async stage(
    db: Prisma.TransactionClient,
    event: string,
    userId: string,
    data: Record<string, unknown>,
  ) {
    data = noticeData(event, data);
    if (!(await mayDeliver(db, userId, event, data))) return async () => {};
    const template = NOTIFICATION_TEMPLATES[event];
    const mandatory = Boolean(template?.mandatory);
    const unsubscribeUrl = mandatory ? null : this.buildUnsubscribeUrl(userId);
    const rendered = template
      ? template.render({ ...data, unsubscribeUrl })
      : {
          title: 'Thông báo từ CVC',
          body: JSON.stringify(data).slice(0, 400),
          emailSubject: 'CVC — Thông báo',
        };

    const prefs =
      db === this.prisma
        ? await this.getPreferences(userId)
        : ((await db.notificationPreference.findUnique({ where: { userId } })) ?? {
            inApp: true,
            email: true,
          });

    // In-app row unless the user opted out of in_app for this non-mandatory event.
    const inAppAllowed = mandatory || prefs.inApp;
    const row = inAppAllowed
      ? await db.notification.create({
          data: {
            userId,
            event,
            title: rendered.title,
            body: rendered.body,
            data: data as object,
          },
        })
      : null;
    return async () => {
      if (!(await mayDeliver(this.prisma, userId, event, data))) return;
      if (row) {
        this.realtime.toUser(userId, 'notification.new', {
          id: row.id,
          event,
          title: rendered.title,
          body: rendered.body,
          data,
          isMandatory: mandatory,
          createdAt: row.createdAt,
        });
      }

      // Email channel (`MailService` enqueues onto BullMQ with quota & priority).
      const globalEmailEnabled = mandatory
        ? true
        : await this.settings.get<boolean>('notifications.emailEnabled');
      const emailAllowed =
        Boolean(template?.channels.includes('email')) &&
        globalEmailEnabled &&
        (mandatory || prefs.email);

      if (emailAllowed && rendered.emailSubject) {
        try {
          await this.sendEmail({
            userId,
            event,
            mandatory,
            subject: rendered.emailSubject,
            html: rendered.emailHtml ?? `<p>${rendered.body}</p>`,
            text: rendered.emailText ?? rendered.body,
          });
        } catch (error) {
          this.logger.error(
            { err: error instanceof Error ? error.message : String(error), event },
            'notification email failed',
          );
        }
      }

      // Future plug-in channels via `NotificationChannel` seam (Backlog).
      for (const channel of this.extraChannels) {
        try {
          await channel.send({
            userId,
            event,
            mandatory,
            title: rendered.title,
            body: rendered.body,
            data,
            emailSubject: rendered.emailSubject,
            emailHtml: rendered.emailHtml,
            emailText: rendered.emailText,
          });
        } catch (error) {
          this.logger.error(
            {
              channel: channel.name,
              event,
              err: error instanceof Error ? error.message : String(error),
            },
            'extra notification channel failed',
          );
        }
      }
    };
  }

  // P5.5 — external signers (e.g. a foreign supplier) have no platform account,
  // so contract reminders/rejections can only reach them by email.
  async emitToEmail(
    email: string,
    event: string,
    data: Record<string, unknown> = {},
  ): Promise<void> {
    const template = NOTIFICATION_TEMPLATES[event];
    if (!template?.channels.includes('email')) return;
    const mandatory = Boolean(template.mandatory);
    const rendered = template.render(data);
    if (!rendered.emailSubject) return;
    try {
      await this.mail.send({
        to: email,
        subject: rendered.emailSubject,
        html: rendered.emailHtml ?? `<p>${rendered.body}</p>`,
        text: rendered.emailText ?? rendered.body,
        event,
        mandatory,
        category: mandatory ? 'MANDATORY' : 'OPTIONAL',
      });
    } catch (error) {
      this.logger.error(
        { email, event, err: error instanceof Error ? error.message : String(error) },
        'external notification email failed',
      );
    }
  }

  // GET /notifications — own list with unread count, optional unreadOnly & category filters.
  async list(
    userId: string,
    page: number,
    limit: number,
    filters: { unreadOnly?: boolean; category?: string } = {},
  ) {
    const categoryPrefixes: Record<string, string[]> = {
      security: ['security.', 'kyc.', 'auth.'],
      order: [
        'sourcing.',
        'deal.',
        'order.',
        'sample.',
        'contract.',
        'shipment.',
        'claim.',
        'inspection.',
      ],
      campaign: ['campaign.', 'participation.', 'return.'],
      finance: ['payment.', 'withdrawal.', 'settlement.', 'payout.', 'invoice.', 'fx.'],
      retail: ['retail.', 'allocation.', 'pos.'],
      support: ['support.'],
      store: ['supplier.'],
    };

    const prefixes = filters.category ? categoryPrefixes[filters.category] : undefined;
    const hidden = await hiddenSourcingNotices(this.prisma, userId);
    const visible = { userId, ...(hidden.length ? { id: { notIn: hidden } } : {}) };
    const where = {
      ...visible,
      ...(filters.unreadOnly ? { readAt: null } : {}),
      ...(prefixes && prefixes.length > 0
        ? { OR: prefixes.map((prefix) => ({ event: { startsWith: prefix } })) }
        : {}),
    };

    const [rawItems, total, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.notification.count({ where }),
      this.prisma.notification.count({ where: { ...visible, readAt: null } }),
    ]);

    const items = rawItems.map((item) => {
      const raw = (item.data ?? {}) as Record<string, unknown>;
      const data = noticeData(item.event, raw);
      const template = NOTIFICATION_TEMPLATES[item.event];
      const preview = data !== raw && template ? template.render(data) : null;
      return {
        ...item,
        ...(preview ? { title: preview.title, body: preview.body, data } : {}),
        isMandatory: Boolean(template?.mandatory),
      };
    });

    return { items, total, unreadCount, page, limit };
  }

  async markRead(userId: string, notificationId: string) {
    const notification = await this.prisma.notification.findUnique({
      where: { id: notificationId },
    });
    if (!notification) {
      throw new NotFoundException({
        code: ErrorCode.NotFound,
        message: 'Không tìm thấy thông báo.',
      });
    }
    assertOwned(userId, notification.userId, 'thông báo');
    if (
      !(await mayDeliver(
        this.prisma,
        userId,
        notification.event,
        (notification.data ?? {}) as Record<string, unknown>,
      ))
    )
      throw new NotFoundException();
    const readAt = notification.readAt ?? new Date();
    if (!notification.readAt) {
      const changed = await this.prisma.notification.updateMany({
        where: { id: notificationId, userId, readAt: null },
        data: { readAt },
      });
      if (!changed.count) return { message: 'Đã đánh dấu đã đọc.' };
      const unreadCount = await this.prisma.notification.count({
        where: {
          userId,
          readAt: null,
          id: { notIn: await hiddenSourcingNotices(this.prisma, userId) },
        },
      });
      this.realtime.toUser(userId, 'notification.read', {
        id: notificationId,
        all: false,
        readAt,
        unreadCount,
      });
    }
    return { message: 'Đã đánh dấu đã đọc.' };
  }

  async markAllRead(userId: string) {
    const readAt = new Date();
    const res = await this.prisma.notification.updateMany({
      where: {
        userId,
        readAt: null,
        id: { notIn: await hiddenSourcingNotices(this.prisma, userId) },
      },
      data: { readAt },
    });
    if (res.count > 0) {
      this.realtime.toUser(userId, 'notification.read', {
        all: true,
        readAt,
        unreadCount: 0,
      });
    }
    return { message: `Đã đọc ${res.count} thông báo.` };
  }

  async getPreferences(userId: string) {
    const prefSelect = {
      userId: true,
      email: true,
      inApp: true,
      updatedAt: true,
    } as const;
    let row =
      typeof this.prisma.notificationPreference.findUnique === 'function'
        ? await this.prisma.notificationPreference.findUnique({
            where: { userId },
            select: prefSelect,
          })
        : null;
    if (!row) {
      try {
        row = await this.prisma.notificationPreference.upsert({
          where: { userId },
          create: { userId },
          update: {},
          select: prefSelect,
        });
      } catch {
        row = await this.prisma.notificationPreference.findUniqueOrThrow({
          where: { userId },
          select: prefSelect,
        });
      }
    }
    return {
      ...row,
      availableChannels: [...ACTIVE_NOTIFICATION_CHANNELS],
      mandatoryAlwaysSent: true,
    };
  }

  async updatePreferences(userId: string, input: UpdatePreferencesInput) {
    const row = await this.prisma.notificationPreference.upsert({
      where: { userId },
      create: { userId, ...input },
      update: { ...input },
      select: {
        userId: true,
        email: true,
        inApp: true,
        updatedAt: true,
      },
    });
    return {
      ...row,
      availableChannels: [...ACTIVE_NOTIFICATION_CHANNELS],
      mandatoryAlwaysSent: true,
    };
  }

  // ---- Signed token unsubscribe for non-mandatory emails (P5.19) ----

  createUnsubscribeToken(userId: string, ttlDays = 90): string {
    const payload: UnsubscribeTokenPayload = {
      uid: userId,
      exp: Math.floor(Date.now() / 1000) + ttlDays * 86_400,
      p: 'unsub_email',
    };
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = createHmac('sha256', this.signingSecret)
      .update(`cvc-unsub:${encoded}`)
      .digest('base64url');
    return `${encoded}.${sig}`;
  }

  verifyUnsubscribeToken(token: string): string {
    const dotIndex = token.indexOf('.');
    if (dotIndex <= 0 || dotIndex >= token.length - 1) {
      throw this.invalidUnsubscribeToken();
    }
    const encoded = token.slice(0, dotIndex);
    const providedSig = token.slice(dotIndex + 1);
    const expectedSig = createHmac('sha256', this.signingSecret)
      .update(`cvc-unsub:${encoded}`)
      .digest('base64url');

    const providedBuf = Buffer.from(providedSig, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
      throw this.invalidUnsubscribeToken();
    }

    let parsed: UnsubscribeTokenPayload;
    try {
      parsed = JSON.parse(
        Buffer.from(encoded, 'base64url').toString('utf8'),
      ) as UnsubscribeTokenPayload;
    } catch {
      throw this.invalidUnsubscribeToken();
    }

    if (
      !parsed ||
      parsed.p !== 'unsub_email' ||
      typeof parsed.uid !== 'string' ||
      parsed.uid.length === 0 ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < Math.floor(Date.now() / 1000)
    ) {
      throw this.invalidUnsubscribeToken();
    }
    return parsed.uid;
  }

  async unsubscribeEmailByToken(token: string) {
    const userId = this.verifyUnsubscribeToken(token);
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (!user) throw this.invalidUnsubscribeToken();

    const updated = await this.updatePreferences(userId, { email: false });
    return {
      ...updated,
      message:
        'Đã tắt thông báo email không bắt buộc. Các email quan trọng (OTP, bảo mật, tiền, ký hợp đồng, khiếu nại, hoàn 45 ngày) vẫn được gửi bình thường.',
    };
  }

  private invalidUnsubscribeToken() {
    return new BadRequestException({
      code: 'INVALID_UNSUBSCRIBE_TOKEN',
      message: 'Liên kết tắt thông báo email không hợp lệ hoặc đã hết hạn.',
    });
  }

  private buildUnsubscribeUrl(userId: string): string {
    const token = this.createUnsubscribeToken(userId);
    return `${this.apiUrl}/api/v1/notifications/unsubscribe?token=${encodeURIComponent(token)}`;
  }

  private async sendEmail(params: {
    userId: string;
    event: string;
    mandatory: boolean;
    subject: string;
    html: string;
    text: string;
  }): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: params.userId },
      select: { email: true },
    });
    if (!user) return;

    const category = params.event.startsWith('security.')
      ? 'SECURITY'
      : params.mandatory
        ? 'MANDATORY'
        : 'OPTIONAL';

    await this.mail.send({
      to: user.email,
      userId: params.userId,
      event: params.event,
      category,
      mandatory: params.mandatory,
      unsubscribeUrl: params.mandatory ? null : this.buildUnsubscribeUrl(params.userId),
      subject: params.subject,
      html: params.html,
      text: params.text,
    });
  }
}
