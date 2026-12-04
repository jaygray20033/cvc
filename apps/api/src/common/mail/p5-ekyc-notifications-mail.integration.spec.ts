import { randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AppModule } from '../../app.module';
import { TokenService } from '../../auth/token.service';
import { normalizeCvcMailFrom } from '../../config/configuration';
import { validateEnv } from '../../config/env.validation';
import { VcontractContractProvider } from '../../contracts/vcontract-contract.provider';
import { EKYC_PROVIDER, type EkycProvider } from '../../kyc/ekyc-provider';
import { NotificationsService } from '../../notifications/notifications.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { SystemSettingsService } from '../../settings/system-settings.service';
import { AuditService } from '../audit/audit.service';
import { SmtpEmailProvider } from './email-provider';
import { MailService, vnDayKey } from './mail.service';

// P5.17 / P5.18 / P5.19 integration & adapter verification:
// - P5.17: ManualEkycProvider active by default, zero external eKYC SDK/keys required,
//   GET /me/kyc/sla exposes manual mode.
// - P5.18: Only `in_app` + `email` channels exist; NotificationPreference API rejects
//   `sms`/`zns`/`push`; vContract sets `isSendSms: false`; mandatory events (signing,
//   proofs, payments/withdrawals, claims, 45-day returns, security) always send both
//   in-app and email even when user opted out.
// - P5.19: `MAIL_*` env config (TLS 465 `secure: true`, CVC display-name normalization,
//   legacy `SMTP_*` fallback), queued SMTP delivery to Mailpit, responsive HTML layout +
//   signed token unsubscribe link, OTP log redaction (never stores OTP in DB logs),
//   daily SMTP quota (warning at warnRatio + deferring optional emails to tomorrow while
//   mandatory OTP/security/money emails pass immediately), and admin failed-emails API + retry.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const MAILPIT_URL = process.env.MAILPIT_URL ?? 'http://mailpit:8025';
const EMAIL_PREFIX = 'p5179-test-';
const PASSWORD = 'Sup3r-Secret-Pass!9';

interface TestUser {
  id: string;
  email: string;
  accessToken: string;
}

interface MailpitMessageDetail {
  ID: string;
  Subject: string;
  HTML: string;
  Text: string;
  From?: { Name?: string; Address?: string };
}

let app: INestApplication;
let prisma: PrismaService;
let redis: RedisService;
let tokens: TokenService;
let mailService: MailService;
let notificationsService: NotificationsService;
let settingsService: SystemSettingsService;
let ekycProvider: EkycProvider;

let buyer: TestUser;
let superAdmin: TestUser;

function makeEmail(): string {
  return `${EMAIL_PREFIX}${Date.now()}-${Math.floor(Math.random() * 1e9)}@example.com`;
}

async function createUser(roles: string[], rawPassword?: string): Promise<TestUser> {
  const email = makeEmail();
  const user = await prisma.user.create({
    data: {
      email,
      passwordHash: rawPassword ?? 'x',
      emailVerifiedAt: new Date(),
      status: 'ACTIVE',
    },
  });
  await prisma.userRole.createMany({ data: roles.map((role) => ({ userId: user.id, role })) });
  const sessionId = randomUUID();
  await prisma.session.create({
    data: {
      id: sessionId,
      userId: user.id,
      familyId: randomUUID(),
      refreshHash: tokens.hashToken(randomUUID()),
      activeRole: roles[0],
      expiresAt: new Date(Date.now() + 3600_000),
    },
  });
  return {
    id: user.id,
    email,
    accessToken: tokens.accessToken({ sub: user.id, email, sid: sessionId, role: roles[0] }),
  };
}

async function waitForMail(
  email: string,
  subjectIncludes: string,
  tries = 20,
): Promise<MailpitMessageDetail> {
  for (let attempt = 0; attempt < tries; attempt += 1) {
    const list = (await fetch(`${MAILPIT_URL}/api/v1/messages?limit=200`).then((r) =>
      r.json(),
    )) as {
      messages?: Array<{
        ID: string;
        Subject?: string;
        To?: Array<{ Address?: string }>;
      }>;
    };
    for (const msg of list.messages ?? []) {
      const matchesRecipient = (msg.To ?? []).some((t) => t.Address === email);
      const matchesSubject = (msg.Subject ?? '')
        .toLowerCase()
        .includes(subjectIncludes.toLowerCase());
      if (matchesRecipient && matchesSubject) {
        return (await fetch(`${MAILPIT_URL}/api/v1/message/${msg.ID}`).then((r) =>
          r.json(),
        )) as MailpitMessageDetail;
      }
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for mail to ${email} containing "${subjectIncludes}"`);
}

async function resetQuotaAndTestData(): Promise<void> {
  const dayKey = vnDayKey();
  await redis.reset(`mail:daily:count:${dayKey}`);
  await redis.reset(`mail:daily:warned:${dayKey}`);
  await redis.deleteByPattern('mail:minute:count:*');

  await prisma.systemSetting.deleteMany({
    where: { key: { in: ['mail.dailyLimit', 'mail.dailyWarnRatio', 'mail.perMinuteLimit'] } },
  });

  const users = await prisma.user.findMany({
    where: { email: { startsWith: EMAIL_PREFIX } },
    select: { id: true, email: true },
  });
  const userIds = users.map((u) => u.id);

  await prisma.emailDeliveryLog.deleteMany({
    where: {
      OR: [
        { toEmail: { startsWith: EMAIL_PREFIX } },
        ...(userIds.length > 0 ? [{ userId: { in: userIds } }] : []),
      ],
    },
  });

  if (userIds.length > 0) {
    await prisma.otpRequest.deleteMany({ where: { email: { startsWith: EMAIL_PREFIX } } });
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.notificationPreference.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
}

describeDb('Manual eKYC, email/in-app notifications & queued SMTP Gmail (P5.17–P5.19)', () => {
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();

    prisma = app.get(PrismaService);
    redis = app.get(RedisService);
    tokens = app.get(TokenService);
    mailService = app.get(MailService);
    notificationsService = app.get(NotificationsService);
    settingsService = app.get(SystemSettingsService);
    ekycProvider = app.get<EkycProvider>(EKYC_PROVIDER);

    await resetQuotaAndTestData();
    buyer = await createUser(['buyer']);
    superAdmin = await createUser(['admin', 'admin_super']);
  }, 120_000);

  afterAll(async () => {
    await resetQuotaAndTestData();
    await app.close();
  });

  const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.accessToken}` });
  const api = () => request(app.getHttpServer());

  it('keeps ManualEkycProvider with zero external eKYC vendor dependency (P5.17)', async () => {
    expect(ekycProvider.name).toBe('manual');
    expect(ekycProvider.isConfigured()).toBe(false);
    await expect(
      ekycProvider.verify({
        userId: buyer.id,
        documentImageUrls: ['https://example.invalid/front.jpg'],
        selfieImageUrl: 'https://example.invalid/selfie.jpg',
      }),
    ).resolves.toEqual({
      passed: false,
      reason: 'MANUAL_REVIEW_REQUIRED',
    });

    const slaRes = await api().get('/api/v1/me/kyc/sla').set(auth(buyer)).expect(200);
    expect(slaRes.body).toMatchObject({
      slaHours: 48,
      provider: 'manual',
      manualReviewOnly: true,
    });
  });

  it('validates MAIL_* env config (port 465 TLS, CVC display name, no SMS/ZNS keys required) & vContract isSendSms=false (P5.18, P5.19)', async () => {
    const baseEnv = {
      NODE_ENV: 'production',
      DATABASE_URL: 'mysql://cvc:cvc@mysql:3306/cvc',
      REDIS_URL: 'redis://redis:6379',
      JWT_ACCESS_SECRET: 'prod-access-secret-1234567890',
      JWT_REFRESH_SECRET: 'prod-refresh-secret-1234567890',
      ENCRYPTION_KEY: 'prod-encryption-key-1234567890',
      S3_ENDPOINT: 'http://seaweedfs:9000',
      S3_BUCKET_PUBLIC: 'cvc-public',
      S3_BUCKET_PRIVATE: 'cvc-private',
      S3_ACCESS_KEY: 'minioadmin',
      S3_SECRET_KEY: 'minioadmin',
      MAIL_HOST: 'smtp.gmail.com',
      MAIL_PORT: '465',
      MAIL_USER: 'ops@gmail.com',
      MAIL_PASS: 'abcd efgh ijkl mnop',
      MAIL_FROM: 'LegacyProject <ops@gmail.com>',
    };

    const parsed = validateEnv(baseEnv);
    expect(parsed.mail).toEqual({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      user: 'ops@gmail.com',
      pass: 'abcd efgh ijkl mnop',
      from: 'CVC <ops@gmail.com>',
    });
    expect(normalizeCvcMailFrom('ops@gmail.com')).toBe('CVC <ops@gmail.com>');
    expect(normalizeCvcMailFrom('CVC Thông Báo <ops@gmail.com>')).toBe(
      'CVC Thông Báo <ops@gmail.com>',
    );

    // Changing MAIL_* requires zero code changes; missing both MAIL_HOST & SMTP_HOST fails fast
    expect(() => validateEnv({ ...baseEnv, MAIL_HOST: '', SMTP_HOST: '' })).toThrow(/MAIL_HOST/);

    // Verify vContract adapter sets isSendSms: false so Viettel never sends SMS on new customer provisioning
    const capturedPayloads: unknown[] = [];
    const mockClient = {
      uploadFile: async () => '/tmp/contract.pdf',
      inputContract: async (payload: unknown) => {
        capturedPayloads.push(payload);
        return { ok: true };
      },
    };
    const vcontract = new VcontractContractProvider(mockClient as never);
    await vcontract.submit({
      contractId: 'ctr-p518-id',
      requestCode: 'REQ-P518',
      contractCode: 'CTR-P518',
      contractType: 'PARTICIPATION',
      contractName: 'Hợp đồng mua hộ P5.18',
      contractTypeCode: 'PARTICIPATION_CODE',
      pdf: Buffer.from('%PDF-1.4'),
      pdfFileName: 'contract.pdf',
      creatorInfo: { name: 'CVC', documentNumber: '0100000000' },
      customers: [],
      partners: [],
      autoStart: true,
      isConfirmMOIT: true,
    });
    const sentPayload = capturedPayloads[0] as {
      contractList: Array<{ isSendSms: boolean }>;
    };
    expect(sentPayload.contractList[0].isSendSms).toBe(false);
  });

  it('exposes only in-app + email preferences, embeds signed unsubscribe link, and forces mandatory events (P5.18, P5.19)', async () => {
    // 1. Preferences endpoint exposes ONLY inApp & email and rejects legacy sms/zns/push
    const prefsRes = await api()
      .get('/api/v1/me/notification-preferences')
      .set(auth(buyer))
      .expect(200);
    expect(prefsRes.body.availableChannels).toEqual(['in_app', 'email']);
    expect(prefsRes.body.sms).toBeUndefined();
    expect(prefsRes.body.zns).toBeUndefined();
    expect(prefsRes.body.push).toBeUndefined();

    await api()
      .put('/api/v1/me/notification-preferences')
      .set(auth(buyer))
      .send({ sms: true })
      .expect(400);

    // 2. Non-mandatory notification delivers responsive HTML + signed unsubscribe link to Mailpit
    await notificationsService.emit('campaign.updated', buyer.id, {
      campaignName: 'Lô Áo Mưa P5.19',
    });

    const optionalMail = await waitForMail(buyer.email, 'Lô hàng bạn tham gia vừa được cập nhật');
    expect(optionalMail.HTML).toContain('<!DOCTYPE html>');
    expect(optionalMail.HTML).toContain('/api/v1/notifications/unsubscribe?token=');
    expect(optionalMail.From?.Name).toContain('CVC');

    const tokenMatch = /\/api\/v1\/notifications\/unsubscribe\?token=([^"&\s<>]+)/.exec(
      optionalMail.Text,
    );
    expect(tokenMatch?.[1]).toBeTruthy();
    const unsubToken = decodeURIComponent(tokenMatch![1]);

    // Tampered token is rejected
    await api()
      .get(`/api/v1/notifications/unsubscribe?token=${encodeURIComponent(`${unsubToken}tampered`)}`)
      .expect(400);

    // Clicking the signed unsubscribe link disables optional emails without needing JWT
    const unsubHtml = await api()
      .get(`/api/v1/notifications/unsubscribe?token=${encodeURIComponent(unsubToken)}`)
      .set('Accept', 'text/html')
      .expect(200);
    expect(unsubHtml.headers['content-type']).toContain('text/html');
    expect(unsubHtml.text).toContain('Đã cập nhật tùy chọn nhận email');

    const prefsAfterUnsub = await api()
      .get('/api/v1/me/notification-preferences')
      .set(auth(buyer))
      .expect(200);
    expect(prefsAfterUnsub.body.email).toBe(false);

    // 3. Even when both email=false AND inApp=false, mandatory events (signing, claims, 45-day return, payment, security) ALWAYS send both!
    await api()
      .put('/api/v1/me/notification-preferences')
      .set(auth(buyer))
      .send({ email: false, inApp: false })
      .expect(200);

    await notificationsService.emit('contract.sent', buyer.id, {
      contractName: 'Hợp đồng Tìm nguồn P5.18',
      contractCode: 'CTR-MANDATORY-1',
    });
    await notificationsService.emit('claim.filed', buyer.id, {
      orderNo: 'CVC-ORD-518',
      claimNo: 'CLM-518',
      type: 'SHORTAGE',
      amount: '1500000',
      currency: 'VND',
    });
    await notificationsService.emit('participation.return_approved', buyer.id, {
      returnId: 'RET-45D-1',
      campaignName: 'Lô Hoàn 45 Ngày',
      amount: '5150000',
    });

    const contractMail = await waitForMail(buyer.email, 'Hợp đồng đang chờ bạn ký');
    expect(contractMail.HTML).toContain('bắt buộc từ hệ thống CVC');
    expect(contractMail.HTML).not.toContain('/api/v1/notifications/unsubscribe?token=');

    await waitForMail(buyer.email, 'Khiếu nại mới CLM-518');
    await waitForMail(buyer.email, 'Yêu cầu hoàn hàng đã duyệt');

    const mandatoryInAppCount = await prisma.notification.count({
      where: {
        userId: buyer.id,
        event: { in: ['contract.sent', 'claim.filed', 'participation.return_approved'] },
      },
    });
    expect(mandatoryInAppCount).toBe(3);
  }, 60_000);

  it('redacts OTP from logs, enforces daily quota (deferring optional while prioritizing mandatory OTP), and supports admin failed-email retry (P5.19)', async () => {
    const otpUser = await createUser(['buyer'], PASSWORD);
    const dayKey = vnDayKey();
    await redis.reset(`mail:daily:count:${dayKey}`);
    await redis.reset(`mail:daily:warned:${dayKey}`);

    // Configure low daily limit (2 emails/day, warnRatio = 0.5 -> warns at >= 1)
    const adminActor = { sub: superAdmin.id, role: 'admin' };
    await settingsService.set('mail.dailyLimit', 2, adminActor);
    await settingsService.set('mail.dailyWarnRatio', 0.5, adminActor);

    // 1. Send OTP via Auth endpoint -> delivered to Mailpit, NEVER stores OTP code in EmailDeliveryLog!
    await api().post('/api/v1/auth/otp/request').send({ email: otpUser.email }).expect(200);

    const otpMail = await waitForMail(otpUser.email, 'Mã OTP đăng nhập');
    const otpCodeMatch = /\b(\d{6})\b/.exec(otpMail.Text);
    expect(otpCodeMatch?.[1]).toBeTruthy();
    const otpCode = otpCodeMatch![1];

    const otpLog = await prisma.emailDeliveryLog.findFirstOrThrow({
      where: { toEmail: otpUser.email, category: 'OTP' },
      orderBy: { createdAt: 'desc' },
    });
    expect(otpLog.sensitive).toBe(true);
    expect(otpLog.mandatory).toBe(true);
    expect(otpLog.status).toBe('SENT');
    expect(otpLog.bodyHtml).toBeNull();
    expect(otpLog.bodyText).toBeNull();
    expect(JSON.stringify(otpLog)).not.toContain(otpCode);

    // Quota warning (`mail.quota_warning`) fired once for superAdmin when crossing 50% (1/2)
    expect(
      await prisma.notification.count({
        where: { userId: superAdmin.id, event: 'mail.quota_warning' },
      }),
    ).toBeGreaterThanOrEqual(1);

    // 2. Send a 2nd email to reach 2/2 daily limit
    await notificationsService.emit('campaign.registration_closed', otpUser.id, {
      campaignName: 'Lô Đầy Quota',
    });
    await waitForMail(otpUser.email, 'đã đóng đăng ký');

    // 3. Now sentToday == 2 == dailyLimit:
    //    - An OPTIONAL notification email MUST be deferred (`DEFERRED`) until tomorrow!
    //    - A MANDATORY security/OTP email MUST still bypass deferral and send immediately!
    const optionalResult = await mailService.send({
      to: otpUser.email,
      userId: otpUser.id,
      event: 'showroom.visit_reminder',
      category: 'OPTIONAL',
      mandatory: false,
      subject: 'CVC — Nhắc lịch tham quan (sẽ được hoãn sang ngày mai)',
      html: '<p>Nhắc lịch tham quan showroom.</p>',
      text: 'Nhắc lịch tham quan showroom.',
    });
    expect(optionalResult.deferred).toBe(true);
    expect(optionalResult.status).toBe('DEFERRED');
    expect(optionalResult.scheduledFor).not.toBeNull();

    const mandatoryOverQuota = await mailService.send({
      to: otpUser.email,
      userId: otpUser.id,
      event: 'security.password_changed',
      category: 'SECURITY',
      mandatory: true,
      subject: 'CVC — Cảnh báo bảo mật khẩn (vượt quota vẫn gửi ngay)',
      html: '<p>Mật khẩu của bạn vừa thay đổi.</p>',
      text: 'Mật khẩu của bạn vừa thay đổi.',
    });
    expect(mandatoryOverQuota.deferred).toBe(false);
    await waitForMail(otpUser.email, 'vượt quota vẫn gửi ngay');

    // Restore normal daily limit before testing failed email & admin retry
    await settingsService.set('mail.dailyLimit', 450, adminActor);

    // 4. Simulate an SMTP transport failure -> lands in /api/v1/admin/emails/failed -> admin retries -> delivers to Mailpit!
    const brokenConfig = new ConfigService({
      mail: {
        host: '127.0.0.1',
        port: 1, // unreachable port -> immediate ECONNREFUSED
        secure: false,
        user: '',
        pass: '',
        from: 'CVC <no-reply@cvc.local>',
      },
      redis: { url: process.env.REDIS_URL ?? 'redis://redis:6379' },
    });
    const brokenProvider = new SmtpEmailProvider(brokenConfig);
    const isolatedBrokenMail = new MailService(
      brokenProvider,
      prisma,
      redis,
      settingsService,
      app.get(AuditService),
      brokenConfig,
    );

    const failedLog = await prisma.emailDeliveryLog.create({
      data: {
        userId: otpUser.id,
        toEmail: otpUser.email,
        subject: 'CVC — Thông báo lỗi SMTP cần phát lại',
        event: 'payment.approved',
        category: 'MANDATORY',
        mandatory: true,
        sensitive: false,
        status: 'QUEUED',
        bodyHtml: '<p>Thanh toán đã duyệt (thử phát lại).</p>',
        bodyText: 'Thanh toán đã duyệt (thử phát lại).',
      },
    });

    await expect(
      isolatedBrokenMail.processQueuedJob(
        {
          logId: failedLog.id,
          to: otpUser.email,
          subject: failedLog.subject,
          html: failedLog.bodyHtml!,
          text: failedLog.bodyText!,
          category: 'MANDATORY',
          mandatory: true,
          sensitive: false,
          event: 'payment.approved',
        },
        2, // final attempt (attemptsMade=2 of maxAttempts=3)
        3,
      ),
    ).rejects.toThrow();
    await isolatedBrokenMail.onModuleDestroy();

    // Admin inspects stats & failed emails page
    const statsRes = await api()
      .get('/api/v1/admin/emails/stats')
      .set(auth(superAdmin))
      .expect(200);
    expect(statsRes.body.sentToday).toBeGreaterThanOrEqual(3);
    expect(statsRes.body.counts.failed).toBeGreaterThanOrEqual(1);

    const failedList = await api()
      .get('/api/v1/admin/emails/failed')
      .set(auth(superAdmin))
      .expect(200);
    const failedEntry = (
      failedList.body.items as Array<{
        id: string;
        status: string;
        canRetry: boolean;
        lastError: string;
      }>
    ).find((row) => row.id === failedLog.id);
    expect(failedEntry).toBeDefined();
    expect(failedEntry?.status).toBe('FAILED');
    expect(failedEntry?.canRetry).toBe(true);
    expect(failedEntry?.lastError).toBeTruthy();

    // Sensitive failed rows cannot be retried (body never stored)
    const sensitiveFailed = await prisma.emailDeliveryLog.create({
      data: {
        userId: otpUser.id,
        toEmail: otpUser.email,
        subject: 'CVC – Mã OTP đăng nhập',
        event: 'auth.otp',
        category: 'OTP',
        mandatory: true,
        sensitive: true,
        status: 'FAILED',
        attempts: 3,
        lastError: 'Connection refused',
        failedAt: new Date(),
      },
    });
    const retryOtpRes = await api()
      .post(`/api/v1/admin/emails/${sensitiveFailed.id}/retry`)
      .set(auth(superAdmin));
    expect(retryOtpRes.status).toBe(409);
    expect(retryOtpRes.body.code).toBe('EMAIL_SENSITIVE_NO_RETRY');

    // Non-sensitive failed row succeeds when admin clicks retry!
    await api()
      .post(`/api/v1/admin/emails/${failedLog.id}/retry`)
      .set(auth(superAdmin))
      .expect(200);

    await waitForMail(otpUser.email, 'Thông báo lỗi SMTP cần phát lại');
    const recoveredRow = await prisma.emailDeliveryLog.findUniqueOrThrow({
      where: { id: failedLog.id },
    });
    expect(recoveredRow.status).toBe('SENT');
    expect(recoveredRow.sentAt).not.toBeNull();
  }, 60_000);
});
