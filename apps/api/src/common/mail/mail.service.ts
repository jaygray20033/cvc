import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EmailDeliveryCategory, EmailDeliveryStatus, Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import Redis from 'ioredis';

import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { SystemSettingsService } from '../../settings/system-settings.service';
import { AuditService } from '../audit/audit.service';
import type { AccessPayload } from '../decorators/current-user.decorator';
import { EMAIL_PROVIDER, type EmailProvider } from './email-provider';
import type { ListAdminEmailsInput } from './mail.dto';
import { appendUnsubscribeFooterText, renderResponsiveEmailLayout } from './mail.templates';
import { isReservedCnRecipient } from './reserved-recipient';

export interface SendMailInput {
  to: string;
  subject: string;
  html: string;
  text: string;
  userId?: string;
  event?: string;
  category?: EmailDeliveryCategory;
  mandatory?: boolean;
  sensitive?: boolean;
  unsubscribeUrl?: string | null;
}

export interface MailQueueJobPayload {
  requireCommittedLog?: boolean;
  logId: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  category: EmailDeliveryCategory;
  mandatory: boolean;
  sensitive: boolean;
  event?: string | null;
  unsubscribeUrl?: string | null;
}

const MAIL_QUEUE_NAME = 'mail';
const MAIL_JOB_ATTEMPTS = 3;
const MAIL_JOB_BACKOFF = { type: 'exponential' as const, delay: 1000 };
const SENSITIVE_SUBJECT_RE =
  /\b(otp)\b|xác minh email|verify email|đặt lại mật khẩu|reset password|mời đặt mật khẩu/i;

export function vnDayKey(now = new Date()): string {
  const vnTime = new Date(now.getTime() + 7 * 3_600_000);
  return vnTime.toISOString().slice(0, 10);
}

function vnMinuteKey(now = new Date()): string {
  const vnTime = new Date(now.getTime() + 7 * 3_600_000);
  return vnTime.toISOString().slice(0, 16);
}

function nextVnDayStart(now = new Date()): Date {
  const vnNow = new Date(now.getTime() + 7 * 3_600_000);
  const nextMidnightVnUtcMs =
    Date.UTC(vnNow.getUTCFullYear(), vnNow.getUTCMonth(), vnNow.getUTCDate() + 1, 0, 5, 0) -
    7 * 3_600_000;
  return new Date(nextMidnightVnUtcMs);
}

// P5.19 — Single transactional MailService across CVC.
// Wraps content in the shared responsive HTML layout, enqueues onto BullMQ `mail`
// with priority (mandatory=1 vs optional=10), enforces daily & per-minute SMTP
// quotas (deferring optional notifications to tomorrow while always letting OTP,
// security, money, signing, claims & 45-day returns pass immediately), and writes
// `EmailDeliveryLog` without EVER storing OTP/token bodies.
@Injectable()
export class MailService implements OnModuleDestroy {
  private readonly logger = new Logger(MailService.name);
  private readonly connection: Redis;
  private readonly queue: Queue;
  private readonly production: boolean;

  constructor(
    @Inject(EMAIL_PROVIDER) private readonly provider: EmailProvider,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly settings: SystemSettingsService,
    private readonly audit: AuditService,
    config: ConfigService,
  ) {
    this.production = config.get<boolean>('app.isProduction', false);
    this.connection = new Redis(config.get<string>('redis.url', 'redis://localhost:6379'), {
      maxRetriesPerRequest: null,
    });
    this.queue = new Queue(MAIL_QUEUE_NAME, {
      connection: this.connection,
      defaultJobOptions: {
        attempts: MAIL_JOB_ATTEMPTS,
        backoff: MAIL_JOB_BACKOFF,
        removeOnComplete: true,
        removeOnFail: { count: 2000 },
      },
    });
  }

  async send(
    input: SendMailInput,
    tx?: Prisma.TransactionClient,
  ): Promise<{
    logId: string;
    status: EmailDeliveryStatus;
    deferred: boolean;
    scheduledFor: Date | null;
  }> {
    if (isReservedCnRecipient(input.to, this.production)) {
      throw new ConflictException('Địa chỉ này không nhận thư từ hệ thống.');
    }
    const inferredOtp = /\botp\b/i.test(input.subject);
    const inferredSensitive =
      input.sensitive ?? (input.category === 'OTP' || SENSITIVE_SUBJECT_RE.test(input.subject));
    const category: EmailDeliveryCategory =
      input.category ??
      (inferredOtp
        ? 'OTP'
        : inferredSensitive
          ? 'SECURITY'
          : input.mandatory
            ? 'MANDATORY'
            : 'OPTIONAL');
    const mandatory = Boolean(input.mandatory || inferredSensitive || category !== 'OPTIONAL');
    const unsubscribeUrl = !mandatory ? (input.unsubscribeUrl ?? null) : null;

    const wrappedHtml = input.html.trimStart().toLowerCase().startsWith('<!doctype html')
      ? input.html
      : renderResponsiveEmailLayout({
          title: input.subject,
          bodyHtml: input.html,
          mandatory,
          unsubscribeUrl,
        });
    const wrappedText = appendUnsubscribeFooterText(input.text, mandatory, unsubscribeUrl);

    const now = new Date();
    const [dailyLimit, perMinuteLimit, sentToday, sentThisMinute] = await Promise.all([
      this.settings.get<number>('mail.dailyLimit'),
      this.settings.get<number>('mail.perMinuteLimit'),
      this.redis.count(`mail:daily:count:${vnDayKey(now)}`),
      this.redis.count(`mail:minute:count:${vnMinuteKey(now)}`),
    ]);

    let delayMs = 0;
    let scheduledFor: Date | null = null;
    if (!mandatory && sentToday >= dailyLimit) {
      scheduledFor = nextVnDayStart(now);
      delayMs = Math.max(60_000, scheduledFor.getTime() - now.getTime());
    } else if (!mandatory && sentThisMinute >= perMinuteLimit) {
      delayMs = 60_000;
      scheduledFor = new Date(now.getTime() + delayMs);
    }

    const initialStatus: EmailDeliveryStatus = delayMs > 0 ? 'DEFERRED' : 'QUEUED';
    const db = tx ?? this.prisma;
    const logRow = await db.emailDeliveryLog.create({
      data: {
        userId: input.userId ?? null,
        toEmail: input.to.slice(0, 191),
        subject: input.subject.slice(0, 255),
        event: input.event ?? null,
        category,
        mandatory,
        sensitive: inferredSensitive,
        status: initialStatus,
        scheduledFor,
        // Never persist OTP or secret verification/reset bodies!
        bodyHtml: inferredSensitive ? null : wrappedHtml,
        bodyText: inferredSensitive ? null : wrappedText,
      },
    });

    const payload: MailQueueJobPayload = {
      ...(tx ? { requireCommittedLog: true } : {}),
      logId: logRow.id,
      to: input.to,
      subject: input.subject,
      html: wrappedHtml,
      text: wrappedText,
      category,
      mandatory,
      sensitive: inferredSensitive,
      event: input.event ?? null,
      unsubscribeUrl,
    };

    const job = await this.queue.add('mail.deliver', payload, {
      priority: mandatory ? 1 : 10,
      ...(delayMs > 0 ? { delay: delayMs } : {}),
      attempts: MAIL_JOB_ATTEMPTS,
      backoff: MAIL_JOB_BACKOFF,
      removeOnComplete: true,
    });

    if (job?.id) {
      await db.emailDeliveryLog
        .update({ where: { id: logRow.id }, data: { jobId: String(job.id) } })
        .catch(() => undefined);
    }

    if (delayMs > 0) {
      this.logger.warn(
        {
          logId: logRow.id,
          to: input.to,
          category,
          sentToday,
          dailyLimit,
          scheduledFor: scheduledFor?.toISOString(),
        },
        'optional email deferred due to SMTP rate/daily quota',
      );
    }

    return {
      logId: logRow.id,
      status: initialStatus,
      deferred: delayMs > 0,
      scheduledFor,
    };
  }

  // Executed by BullMQ worker (`mail` / `mail.deliver`).
  async processQueuedJob(
    payload: MailQueueJobPayload,
    attemptsMade = 0,
    maxAttempts = MAIL_JOB_ATTEMPTS,
  ): Promise<{ sent: boolean; deferred?: boolean; messageId?: string }> {
    // A worker may pick up a contact email before the intake transaction commits.
    // Retry via BullMQ without sending if the row is still invisible or rolled back.
    if (
      payload.requireCommittedLog &&
      !(await this.prisma.emailDeliveryLog.findUnique({
        where: { id: payload.logId },
        select: { id: true },
      }))
    )
      throw new Error('Email transaction not committed');
    if (isReservedCnRecipient(payload.to, this.production)) {
      await this.prisma.emailDeliveryLog.update({
        where: { id: payload.logId },
        data: { status: 'FAILED', failedAt: new Date(), lastError: 'Reserved recipient' },
      });
      return { sent: false };
    }
    const now = new Date();
    const dayKey = vnDayKey(now);
    const [dailyLimit, warnRatio] = await Promise.all([
      this.settings.get<number>('mail.dailyLimit'),
      this.settings.get<number>('mail.dailyWarnRatio'),
    ]);

    if (!payload.mandatory) {
      const currentSent = await this.redis.count(`mail:daily:count:${dayKey}`);
      if (currentSent >= dailyLimit) {
        const nextDay = nextVnDayStart(now);
        const delayMs = Math.max(60_000, nextDay.getTime() - now.getTime());
        await this.prisma.emailDeliveryLog
          .update({
            where: { id: payload.logId },
            data: { status: 'DEFERRED', scheduledFor: nextDay },
          })
          .catch(() => undefined);
        await this.queue.add('mail.deliver', payload, {
          priority: 10,
          delay: delayMs,
          attempts: MAIL_JOB_ATTEMPTS,
          backoff: MAIL_JOB_BACKOFF,
          removeOnComplete: true,
        });
        return { sent: false, deferred: true };
      }
    }

    const headers: Record<string, string> = {};
    if (!payload.mandatory && payload.unsubscribeUrl) {
      headers['List-Unsubscribe'] = `<${payload.unsubscribeUrl}>`;
      headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
    }

    try {
      const res = await this.provider.send({
        to: payload.to,
        subject: payload.subject,
        html: payload.html,
        text: payload.text,
        headers: Object.keys(headers).length > 0 ? headers : undefined,
      });

      const [newDailyCount] = await Promise.all([
        this.redis.incrementWithTtl(`mail:daily:count:${dayKey}`, 48 * 3600),
        this.redis.incrementWithTtl(`mail:minute:count:${vnMinuteKey(now)}`, 120),
      ]);

      await this.prisma.emailDeliveryLog
        .update({
          where: { id: payload.logId },
          data: {
            status: 'SENT',
            attempts: attemptsMade + 1,
            sentAt: now,
            failedAt: null,
            lastError: null,
            messageId: res.messageId?.slice(0, 191) ?? null,
          },
        })
        .catch(() => undefined);

      this.logger.log(
        {
          logId: payload.logId,
          to: payload.to,
          subject: payload.subject,
          category: payload.category,
          mandatory: payload.mandatory,
          sentToday: newDailyCount,
        },
        'email sent',
      );

      const warnThreshold = Math.max(1, Math.ceil(dailyLimit * warnRatio));
      if (newDailyCount >= warnThreshold && payload.event !== 'mail.quota_warning') {
        await this.emitQuotaWarningOnce(dayKey, newDailyCount, dailyLimit);
      }

      return { sent: true, messageId: res.messageId };
    } catch (error) {
      const errMsg = (error instanceof Error ? error.message : String(error)).slice(0, 500);
      const isFinalAttempt = attemptsMade + 1 >= maxAttempts;

      await this.prisma.emailDeliveryLog
        .update({
          where: { id: payload.logId },
          data: {
            attempts: attemptsMade + 1,
            lastError: errMsg,
            ...(isFinalAttempt ? { status: 'FAILED', failedAt: now } : {}),
          },
        })
        .catch(() => undefined);

      // Never log message body (may contain OTP or verification token).
      this.logger.error(
        {
          logId: payload.logId,
          to: payload.to,
          category: payload.category,
          attempt: attemptsMade + 1,
          maxAttempts,
          err: errMsg,
        },
        'email send failed',
      );
      throw error;
    }
  }

  // ---- Admin APIs (P5.19: daily quota stats, failed emails page & retry) ----

  async getStats(now = new Date()) {
    const dayKey = vnDayKey(now);
    const [dailyLimit, warnRatio, perMinuteLimit, sentToday, grouped] = await Promise.all([
      this.settings.get<number>('mail.dailyLimit'),
      this.settings.get<number>('mail.dailyWarnRatio'),
      this.settings.get<number>('mail.perMinuteLimit'),
      this.redis.count(`mail:daily:count:${dayKey}`),
      this.prisma.emailDeliveryLog.groupBy({
        by: ['status'],
        _count: { _all: true },
      }),
    ]);

    const byStatus = Object.fromEntries(grouped.map((r) => [r.status, r._count._all]));
    const warnThreshold = Math.max(1, Math.ceil(dailyLimit * warnRatio));

    return {
      dayKey,
      provider: this.provider.name,
      sentToday,
      dailyLimit,
      warnRatio,
      warnThreshold,
      nearQuota: sentToday >= warnThreshold,
      quotaExhaustedForOptional: sentToday >= dailyLimit,
      remainingOptional: Math.max(0, dailyLimit - sentToday),
      perMinuteLimit,
      counts: {
        queued: byStatus.QUEUED ?? 0,
        deferred: byStatus.DEFERRED ?? 0,
        sent: byStatus.SENT ?? 0,
        failed: byStatus.FAILED ?? 0,
      },
    };
  }

  async listLogs(query: ListAdminEmailsInput) {
    const where: Prisma.EmailDeliveryLogWhereInput = {};
    if (query.status) where.status = query.status;
    if (query.category) where.category = query.category;
    if (query.to) where.toEmail = { contains: query.to };

    const [total, rows] = await Promise.all([
      this.prisma.emailDeliveryLog.count({ where }),
      this.prisma.emailDeliveryLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          userId: true,
          toEmail: true,
          subject: true,
          event: true,
          category: true,
          mandatory: true,
          sensitive: true,
          status: true,
          attempts: true,
          lastError: true,
          messageId: true,
          scheduledFor: true,
          sentAt: true,
          failedAt: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
    ]);

    return {
      items: rows.map((row) => ({
        ...row,
        canRetry: (row.status === 'FAILED' || row.status === 'DEFERRED') && !row.sensitive,
      })),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async retryFailed(actor: AccessPayload, logId: string) {
    const row = await this.prisma.emailDeliveryLog.findUnique({ where: { id: logId } });
    if (!row) {
      throw new NotFoundException({
        code: 'EMAIL_LOG_NOT_FOUND',
        message: 'Không tìm thấy bản ghi gửi email.',
      });
    }
    if (row.status !== 'FAILED' && row.status !== 'DEFERRED') {
      throw new ConflictException({
        code: 'EMAIL_NOT_RETRYABLE',
        message: 'Chỉ phát lại được các email đang ở trạng thái Lỗi (FAILED) hoặc Hoãn (DEFERRED).',
      });
    }
    if (row.sensitive || !row.bodyHtml || !row.bodyText) {
      throw new ConflictException({
        code: 'EMAIL_SENSITIVE_NO_RETRY',
        message:
          'Email nhạy cảm (OTP / liên kết bảo mật) không lưu nội dung để phát lại; người dùng vui lòng yêu cầu mã mới.',
      });
    }

    const updated = await this.prisma.emailDeliveryLog.update({
      where: { id: row.id },
      data: {
        status: 'QUEUED',
        failedAt: null,
        scheduledFor: null,
        lastError: null,
      },
      select: {
        id: true,
        toEmail: true,
        subject: true,
        event: true,
        category: true,
        mandatory: true,
        sensitive: true,
        status: true,
        attempts: true,
      },
    });

    const job = await this.queue.add(
      'mail.deliver',
      {
        logId: row.id,
        to: row.toEmail,
        subject: row.subject,
        html: row.bodyHtml,
        text: row.bodyText,
        category: row.category,
        mandatory: row.mandatory,
        sensitive: false,
        event: row.event,
      } satisfies MailQueueJobPayload,
      {
        priority: row.mandatory ? 1 : 10,
        attempts: MAIL_JOB_ATTEMPTS,
        backoff: MAIL_JOB_BACKOFF,
        removeOnComplete: true,
      },
    );

    if (job?.id) {
      await this.prisma.emailDeliveryLog
        .update({ where: { id: row.id }, data: { jobId: String(job.id) } })
        .catch(() => undefined);
    }

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'mail.retry',
      entityType: 'EmailDeliveryLog',
      entityId: row.id,
      after: { toEmail: row.toEmail, subject: row.subject, category: row.category },
    });

    return updated;
  }

  private async emitQuotaWarningOnce(
    dayKey: string,
    sentToday: number,
    dailyLimit: number,
  ): Promise<void> {
    const claimed = await this.redis.setNx(
      `mail:daily:warned:${dayKey}`,
      String(sentToday),
      48 * 3_600_000,
    );
    if (!claimed) return;

    this.logger.warn(
      { dayKey, sentToday, dailyLimit },
      'daily SMTP email quota warning threshold reached',
    );

    const adminRoles = await this.prisma.userRole.findMany({
      where: { role: { in: ['admin_super', 'admin_ops'] } },
      select: { userId: true },
    });
    const adminIds = [...new Set(adminRoles.map((r) => r.userId))];
    if (adminIds.length === 0) return;

    const title = 'Cảnh báo: số lượng email gửi trong ngày sắp chạm hạn mức SMTP';
    const body = `Hôm nay (${dayKey}) hệ thống đã gửi ${sentToday}/${dailyLimit} email. Các email không bắt buộc sẽ tự động hoãn sang ngày mai khi chạm ngưỡng.`;

    await this.prisma.notification.createMany({
      data: adminIds.map((userId) => ({
        userId,
        event: 'mail.quota_warning',
        title,
        body,
        data: { dayKey, sentToday, dailyLimit },
      })),
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close();
    await this.connection.quit();
  }
}
