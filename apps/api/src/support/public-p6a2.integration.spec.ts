import { randomUUID } from 'node:crypto';

import { CURRENT_TERMS_VERSION } from '@cvc/shared';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';

// Phase 6A.2 backend support integration tests:
// - F16: Versioned legal terms consent proof on register & /me/terms-consent
// - F17: Public contact form anti-spam honeypot -> SupportTicket + Public Showroom slots/visits
// - F18: Dynamic /public/sitemap.xml with friendly /san-pham/<slug>--<SKU> URLs
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const DAY_MS = 86_400_000;

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function vnDateKey(daysAhead: number): string {
  const shifted = new Date(Date.now() + daysAhead * DAY_MS + 7 * 3600_000);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(
    shifted.getUTCDate(),
  )}`;
}

function vnAt(daysAhead: number, hour: number): string {
  return new Date(`${vnDateKey(daysAhead)}T${pad(hour)}:00:00+07:00`).toISOString();
}

describeDb('Phase 6A.2 — Terms consent proof, public contact/showroom & sitemap', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tokens: TokenService;

  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
    prisma = module.get(PrismaService);
    tokens = module.get(TokenService);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('F16: rejects explicit acceptTerms=false and persists versioned consent proof on register + /me/terms-consent', async () => {
    const email = `p6a2-consent-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;

    const rejected = await api().post('/api/v1/auth/register').send({
      email,
      password: 'StrongPassword123!',
      acceptTerms: false,
    });
    expect(rejected.status).toBe(400);
    expect(rejected.body.code).toBe('TERMS_REQUIRED');

    const ok = await api()
      .post('/api/v1/auth/register')
      .set('User-Agent', 'P6A2-Consent-Agent/1.0')
      .send({
        email,
        password: 'StrongPassword123!',
        acceptTerms: true,
        termsVersion: CURRENT_TERMS_VERSION,
      });
    expect(ok.status).toBe(200);
    expect(ok.body.termsVersion).toBe(CURRENT_TERMS_VERSION);
    expect(ok.body.termsAcceptedAt).toBeTruthy();

    const user = await prisma.user.findUniqueOrThrow({
      where: { email },
      include: { termsConsents: true },
    });
    expect(user.termsVersion).toBe(CURRENT_TERMS_VERSION);
    expect(user.termsAcceptedAt).not.toBeNull();
    expect(user.termsConsents).toHaveLength(1);
    expect(user.termsConsents[0].version).toBe(CURRENT_TERMS_VERSION);
    expect(user.termsConsents[0].userAgent).toContain('P6A2-Consent-Agent/1.0');

    const auditRow = await prisma.auditLog.findFirst({
      where: { entityType: 'User', entityId: user.id, action: 'user.terms_accepted' },
    });
    expect(auditRow).not.toBeNull();

    // Activate session and verify /me + /me/terms-consent for a newer version
    const sid = randomUUID();
    await prisma.user.update({
      where: { id: user.id },
      data: { status: 'ACTIVE', emailVerifiedAt: new Date() },
    });
    await prisma.session.create({
      data: {
        id: sid,
        userId: user.id,
        familyId: randomUUID(),
        refreshHash: tokens.hashToken(randomUUID()),
        activeRole: 'buyer',
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    const bearer = tokens.accessToken({ sub: user.id, email, sid, role: 'buyer' });

    const meRes = await api().get('/api/v1/me').set('Authorization', `Bearer ${bearer}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.termsVersion).toBe(CURRENT_TERMS_VERSION);

    const reConsent = await api()
      .post('/api/v1/me/terms-consent')
      .set('Authorization', `Bearer ${bearer}`)
      .send({ termsVersion: '2027.01.1', documentScope: 'PURCHASING_RISK' });
    expect(reConsent.status).toBe(200);
    expect(reConsent.body.termsVersion).toBe('2027.01.1');

    const allConsents = await prisma.termsConsent.findMany({
      where: { userId: user.id },
      orderBy: { acceptedAt: 'asc' },
    });
    expect(allConsents.map((c) => c.version)).toEqual([CURRENT_TERMS_VERSION, '2027.01.1']);
  });

  it('F17: blocks honeypot spam on /public/contact and creates a SupportTicket for valid requests', async () => {
    const guestEmail = `p6a2-guest-${Date.now()}@example.com`;

    const spam = await api().post('/api/v1/public/contact').send({
      name: 'Spam Bot',
      email: guestEmail,
      subject: 'Buy cheap links',
      message: 'Automated spam payload filling hidden website field.',
      website: 'https://malicious.example.com',
    });
    expect(spam.status).toBe(400);
    expect(spam.body.code).toBe('SPAM_DETECTED');

    const countAfterSpam = await prisma.supportTicket.count({ where: { guestEmail } });
    expect(countAfterSpam).toBe(0);

    const valid = await api().post('/api/v1/public/contact').send({
      name: 'Nguyễn Minh Khách',
      email: guestEmail,
      phone: '+84901234567',
      category: 'ORDER',
      subject: 'Tư vấn tìm nguồn hàng áo mưa',
      message: 'Tôi muốn tìm hiểu quy trình đặt mẫu thử cho lô 2.000 bộ áo mưa.',
      website: '',
    });
    expect(valid.status).toBe(201);
    expect(valid.body.ticketNo).toMatch(/^SP-\d{8}-[A-F0-9]{6}$/);

    const ticket = await prisma.supportTicket.findUniqueOrThrow({
      where: { id: valid.body.id },
      include: { messages: true },
    });
    expect(ticket.userId).toBeNull();
    expect(ticket.guestName).toBe('Nguyễn Minh Khách');
    expect(ticket.guestEmail).toBe(guestEmail);
    expect(ticket.subject).toBe('Tư vấn tìm nguồn hàng áo mưa');
    expect(ticket.messages).toHaveLength(1);
    expect(ticket.messages[0].body).toContain('2.000 bộ áo mưa');
  });

  it('F17 & F18: lists public showroom slots, books guest visit with spam guard, and serves sitemap.xml', async () => {
    const date = vnDateKey(3);
    const slotsRes = await api().get(`/api/v1/public/showroom/slots?date=${date}`);
    expect(slotsRes.status).toBe(200);
    expect(Array.isArray(slotsRes.body.slots)).toBe(true);
    expect(slotsRes.body.slots.length).toBeGreaterThan(0);

    const phone = `+8498${String(Math.floor(1000000 + Math.random() * 8999999))}`;
    const spamVisit = await api()
      .post('/api/v1/public/showroom/visits')
      .send({
        contactName: 'Bot Visitor',
        contactPhone: phone,
        scheduledAt: vnAt(3, 10),
        partySize: 2,
        purpose: 'Spam showroom visit',
        website: 'http://spam.test',
      });
    expect(spamVisit.status).toBe(400);
    expect(spamVisit.body.code).toBe('SPAM_DETECTED');

    const visitRes = await api()
      .post('/api/v1/public/showroom/visits')
      .send({
        contactName: 'Trần Thu Thương',
        contactPhone: phone,
        contactEmail: `visitor-${Date.now()}@example.com`,
        scheduledAt: vnAt(3, 10),
        partySize: 2,
        purpose: 'Xem mẫu hàng gia dụng và trao đổi đăng ký điểm bán giùm',
        website: '',
      });
    expect(visitRes.status).toBe(201);
    expect(visitRes.body.status).toBe('SCHEDULED');
    expect(visitRes.body.contact?.name).toBe('Trần Thu Thương');

    const sitemap = await api().get('/api/v1/public/sitemap.xml');
    expect(sitemap.status).toBe(200);
    expect(sitemap.headers['content-type']).toContain('application/xml');
    expect(sitemap.text).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(sitemap.text).toContain('/market</loc>');
    expect(sitemap.text).toContain('/services</loc>');
    expect(sitemap.text).toContain('/legal/purchasing-risk</loc>');
  });
});
