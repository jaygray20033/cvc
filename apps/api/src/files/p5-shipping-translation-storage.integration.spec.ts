import { createHash, randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { S3Service } from '../common/storage/s3.service';
import { TRANSLATION_PROVIDER, type TranslationProvider } from '../deal-rooms/translation.provider';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { SystemSettingsService } from '../settings/system-settings.service';
import { ShipmentsService } from '../shipments/shipments.service';
import { StorageBackupService } from './storage-backup.service';

const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const EMAIL_PREFIX = 'p521-23-';
const SUPPLIER_PREFIX = 'P521 Supplier ';
const ORDER_PREFIX = 'P521-ORD-';

interface TestUser {
  id: string;
  email: string;
  name: string;
  accessToken: string;
}

describeDb(
  'Manual Shipping (P5.21), Manual Translation (P5.22/B3) & Self-hosted S3 Storage (P5.23)',
  () => {
    jest.setTimeout(120_000);

    let app: INestApplication;
    let prisma: PrismaService;
    let tokens: TokenService;
    let redis: RedisService;
    let settings: SystemSettingsService;
    let s3: S3Service;
    let backupService: StorageBackupService;
    let shipmentsService: ShipmentsService;
    let translationProvider: TranslationProvider;

    let superAdmin: TestUser;
    let sales: TestUser;
    let buyer: TestUser;
    let supplierUser: TestUser;
    let outsider: TestUser;
    let supplierId: string;
    const createdFileIds: string[] = [];

    function makeEmail(tag: string): string {
      return `${EMAIL_PREFIX}${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
    }

    async function createUser(
      tag: string,
      displayName: string,
      roles: string[],
    ): Promise<TestUser> {
      const email = makeEmail(tag);
      const user = await prisma.user.create({
        data: {
          email,
          passwordHash: 'x',
          emailVerifiedAt: new Date(),
          status: 'ACTIVE',
          profile: { create: { displayName } },
        },
      });
      await prisma.userRole.createMany({
        data: roles.map((role) => ({ userId: user.id, role })),
      });
      const sessionId = randomUUID();
      await prisma.session.create({
        data: {
          id: sessionId,
          userId: user.id,
          familyId: randomUUID(),
          refreshHash: tokens.hashToken(randomUUID()),
          activeRole: roles[0],
          expiresAt: new Date(Date.now() + 3_600_000),
        },
      });
      return {
        id: user.id,
        email,
        name: displayName,
        accessToken: tokens.accessToken({
          sub: user.id,
          email,
          sid: sessionId,
          role: roles[0],
        }),
      };
    }

    const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.accessToken}` });
    const api = () => request(app.getHttpServer());

    async function uploadAndWaitClean(
      user: TestUser,
      purpose: string,
      mime: string,
      bytes: Buffer,
    ) {
      const presign = await api()
        .post('/api/v1/files/presign')
        .set(auth(user))
        .send({ purpose, mime, sizeBytes: bytes.length });
      expect(presign.status).toBe(200);
      const fileId = presign.body.fileId as string;
      createdFileIds.push(fileId);

      const put = await fetch(presign.body.uploadUrl as string, {
        method: 'PUT',
        body: bytes,
        headers: { 'Content-Type': mime },
      });
      expect(put.status).toBe(200);

      const confirm = await api().post(`/api/v1/files/${fileId}/confirm`).set(auth(user));
      expect(confirm.status).toBe(200);

      let row = await prisma.fileObject.findUniqueOrThrow({ where: { id: fileId } });
      for (let i = 0; i < 40; i += 1) {
        const variantsDone = !row.isPublic || row.variants !== null;
        if (row.scanStatus === 'CLEAN' && variantsDone) break;
        await new Promise((r) => setTimeout(r, 250));
        row = await prisma.fileObject.findUniqueOrThrow({ where: { id: fileId } });
      }
      expect(row.scanStatus).toBe('CLEAN');
      return row;
    }

    async function cleanup() {
      const rooms = await prisma.dealRoom.findMany({
        where: { order: { orderNo: { startsWith: ORDER_PREFIX } } },
        select: { id: true },
      });
      if (rooms.length > 0) {
        await prisma.dealRoom.deleteMany({ where: { id: { in: rooms.map((r) => r.id) } } });
      }
      await prisma.order.deleteMany({ where: { orderNo: { startsWith: ORDER_PREFIX } } });
      await prisma.supplier.deleteMany({ where: { name: { startsWith: SUPPLIER_PREFIX } } });
      if (createdFileIds.length > 0) {
        const files = await prisma.fileObject.findMany({
          where: { id: { in: createdFileIds } },
        });
        for (const f of files) {
          await s3.deleteObject(f.bucket, f.s3Key).catch(() => undefined);
          if (f.thumbnailKey) {
            await s3.deleteObject(f.bucket, f.thumbnailKey).catch(() => undefined);
          }
        }
        await prisma.fileObject
          .deleteMany({ where: { id: { in: createdFileIds } } })
          .catch(() => undefined);
      }
      await prisma.user.deleteMany({ where: { email: { startsWith: EMAIL_PREFIX } } });
    }

    beforeAll(async () => {
      const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
      app = module.createNestApplication();
      app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
      await app.init();

      prisma = app.get(PrismaService);
      tokens = app.get(TokenService);
      redis = app.get(RedisService);
      settings = app.get(SystemSettingsService);
      s3 = app.get(S3Service);
      backupService = app.get(StorageBackupService);
      shipmentsService = app.get(ShipmentsService);
      translationProvider = app.get<TranslationProvider>(TRANSLATION_PROVIDER);

      superAdmin = await createUser('super', 'Admin CVC', ['admin', 'admin_super']);
      sales = await createUser('sales', 'Nguyễn Minh Sales', ['sales']);
      buyer = await createUser('buyer', 'Trần Khách Mua', ['buyer']);
      supplierUser = await createUser('sup', 'Lý Xưởng Quảng Châu', ['supplier']);
      outsider = await createUser('out', 'Người Ngoài', ['buyer']);

      const supplier = await prisma.supplier.create({
        data: { name: `${SUPPLIER_PREFIX}${Date.now()}`, status: 'ACTIVE' },
      });
      supplierId = supplier.id;
      await prisma.supplierAccount.create({
        data: { userId: supplierUser.id, supplierId, isPrimary: true },
      });

      // Ensure P5.22 default `translate.provider = 'off'`.
      await settings.set('translate.provider', 'off', { sub: superAdmin.id, role: 'admin' });
    });

    afterAll(async () => {
      await settings.set('translate.provider', 'off', { sub: superAdmin.id, role: 'admin' });
      await cleanup();
      await app.close();
    });

    it('P5.21: runs end-to-end manual sample & order shipping with presets, receipt photo presign, stale reminder & buyer receipt without external APIs', async () => {
      const presets = await api().get('/api/v1/shipments/presets').set(auth(buyer));
      expect(presets.status).toBe(200);
      expect(presets.body.provider).toBe('manual');
      expect(presets.body.manualTrackingOnly).toBe(true);
      expect(presets.body.carriers.length).toBeGreaterThanOrEqual(6);
      expect(presets.body.shippingStops.length).toBeGreaterThanOrEqual(5);
      expect(presets.body.sampleStops.length).toBe(4);

      // 1) Sample shipping auto-builds carrier lookup URL & exposes sampleStops.
      const sampleOrder = await prisma.order.create({
        data: {
          orderNo: `${ORDER_PREFIX}SMP-${Date.now().toString(36).toUpperCase()}`,
          buyerId: buyer.id,
          supplierId,
          status: 'SAMPLING',
          stageIndex: 1,
          totalAmount: 5_000_000,
          currency: 'VND',
        },
      });
      const requestedSample = await api()
        .post(`/api/v1/orders/${sampleOrder.id}/samples`)
        .set(auth(buyer))
        .send({ note: 'Gửi mẫu kiểm chất vải' });
      expect(requestedSample.status).toBe(201);
      const sampleId = requestedSample.body.id as string;

      await api()
        .post(`/api/v1/samples/${sampleId}/upload`)
        .set(auth(supplierUser))
        .send({ note: 'Ảnh mẫu hoàn thiện' });

      const shippedSample = await api()
        .post(`/api/v1/samples/${sampleId}/ship`)
        .set(auth(supplierUser))
        .send({ carrier: 'SF Express', trackingNo: 'SF99887766' });
      expect(shippedSample.status).toBe(200);
      expect(shippedSample.body.trackingUrl).toContain('SF99887766');

      const sampleDetail = await api().get(`/api/v1/samples/${sampleId}`).set(auth(buyer));
      expect(sampleDetail.status).toBe(200);
      expect(sampleDetail.body.stopSuggestions).toHaveLength(4);

      // 2) Full order manual shipment with receipt photo, milestones, stale reminder & receipt confirm.
      const sharp = (await import('sharp')).default;
      const receiptPng = await sharp({
        create: { width: 480, height: 360, channels: 3, background: { r: 245, g: 245, b: 245 } },
      })
        .png()
        .toBuffer();
      const receiptFile = await uploadAndWaitClean(
        supplierUser,
        'shipping_proof',
        'image/png',
        receiptPng,
      );

      const shipOrder = await prisma.order.create({
        data: {
          orderNo: `${ORDER_PREFIX}SHP-${Date.now().toString(36).toUpperCase()}`,
          buyerId: buyer.id,
          supplierId,
          status: 'SHIPPING',
          stageIndex: 6,
          totalAmount: 20_000_000,
          currency: 'VND',
        },
      });

      // Buyer cannot create a shipment (403); outsider gets 404.
      expect(
        (
          await api()
            .post(`/api/v1/orders/${shipOrder.id}/shipments`)
            .set(auth(buyer))
            .send({ carrier: 'GHN', trackingNo: 'GHN001' })
        ).status,
      ).toBe(403);
      expect(
        (
          await api()
            .post(`/api/v1/orders/${shipOrder.id}/shipments`)
            .set(auth(outsider))
            .send({ carrier: 'GHN', trackingNo: 'GHN001' })
        ).status,
      ).toBe(404);

      const createdShipment = await api()
        .post(`/api/v1/orders/${shipOrder.id}/shipments`)
        .set(auth(supplierUser))
        .send({
          carrier: 'GHN',
          trackingNo: 'GHN888999',
          proofFileObjectId: receiptFile.id,
        });
      expect(createdShipment.status).toBe(201);
      const shipmentId = createdShipment.body.id as string;
      expect(createdShipment.body.trackingUrl).toBe('https://donhang.ghn.vn/?order_code=GHN888999');
      expect(createdShipment.body.hasProof).toBe(true);

      // Buyer downloads receipt photo via presigned URL; outsider gets 404.
      const proofDl = await api().get(`/api/v1/shipments/${shipmentId}/proof`).set(auth(buyer));
      expect(proofDl.status).toBe(200);
      expect(proofDl.body.url).toContain('X-Amz-');
      expect(
        (await api().get(`/api/v1/shipments/${shipmentId}/proof`).set(auth(outsider))).status,
      ).toBe(404);

      // Sales appends manual milestone (backdated 6 days to trigger stale reminder).
      const sixDaysAgo = new Date(Date.now() - 6 * 86_400_000);
      const stopRes = await api()
        .post(`/api/v1/shipments/${shipmentId}/stops`)
        .set(auth(sales))
        .send({
          type: 'INTERNATIONAL_TRANSIT',
          description: 'Hàng đang qua cửa khẩu Hữu Nghị',
          location: 'Lạng Sơn',
          occurredAt: sixDaysAgo.toISOString(),
        });
      expect(stopRes.status).toBe(201);
      expect(stopRes.body.status).toBe('IN_TRANSIT');

      const staleSweep = await shipmentsService.remindStale(new Date());
      expect(staleSweep.reminded).toBeGreaterThanOrEqual(1);

      // Sales marks DELIVERED, then buyer confirms receipt -> order moves to RECEIVED.
      const deliveredRes = await api()
        .post(`/api/v1/shipments/${shipmentId}/stops`)
        .set(auth(sales))
        .send({
          type: 'DELIVERED',
          description: 'Đã giao tận kho khách hàng',
        });
      expect(deliveredRes.status).toBe(201);
      expect(deliveredRes.body.status).toBe('DELIVERED');

      const confirmed = await api()
        .post(`/api/v1/orders/${shipOrder.id}/confirm-receipt`)
        .set(auth(buyer))
        .send({ note: 'Đã nhận đủ kiện hàng nguyên niêm phong' });
      expect(confirmed.status).toBe(200);
      expect(confirmed.body.status).toBe('RECEIVED');
    });

    it('P5.22 / Phase 5B-B3: disables auto-translate by default (zero outbound calls) and displays original + manual translations with author label', async () => {
      const order = await prisma.order.create({
        data: {
          orderNo: `${ORDER_PREFIX}TR-${Date.now().toString(36).toUpperCase()}`,
          buyerId: buyer.id,
          supplierId,
          status: 'NEGOTIATING',
          stageIndex: 0,
          totalAmount: 10_000_000,
          currency: 'VND',
        },
      });
      const room = await prisma.dealRoom.create({
        data: {
          orderId: order.id,
          title: 'Phòng đàm phán P5.22',
          supportOwnerId: sales.id,
          members: {
            create: [
              { userId: buyer.id, role: 'buyer' },
              { userId: supplierUser.id, role: 'supplier' },
              { userId: sales.id, role: 'sales' },
            ],
          },
        },
      });

      const sentMsg = await api()
        .post(`/api/v1/deal-rooms/${room.id}/messages`)
        .set(auth(supplierUser))
        .send({ body: '最小起订量 500 件，交货期 12 天' });
      expect(sentMsg.status).toBe(201);
      const messageId = sentMsg.body.id as string;

      // Spy on TranslationProvider.translate to prove ZERO calls when provider='off'.
      const translateSpy = jest.spyOn(translationProvider, 'translate');
      const quotaKey = `translate:quota:${buyer.id}:${new Date().toISOString().slice(0, 10)}`;
      await redis.del(quotaKey);

      const autoBlocked = await api()
        .post(`/api/v1/messages/${messageId}/translate?lang=vi`)
        .set(auth(buyer));
      expect(autoBlocked.status).toBe(409);
      expect(autoBlocked.body.code).toBe('TRANSLATION_PROVIDER_OFF');
      expect(translateSpy).not.toHaveBeenCalled();
      expect(await redis.get(quotaKey)).toBeNull();
      translateSpy.mockRestore();

      // Outsider gets 404 on both manual write and list.
      expect(
        (
          await api()
            .put(`/api/v1/messages/${messageId}/translations/vi`)
            .set(auth(outsider))
            .send({ text: 'Hack' })
        ).status,
      ).toBe(404);
      expect(
        (await api().get(`/api/v1/messages/${messageId}/translations`).set(auth(outsider))).status,
      ).toBe(404);

      // Non-sender buyer inside the room gets 403 when trying to enter manual translation.
      const buyerForbidden = await api()
        .put(`/api/v1/messages/${messageId}/translations/vi`)
        .set(auth(buyer))
        .send({ text: 'Bản dịch khách tự sửa' });
      expect(buyerForbidden.status).toBe(403);
      expect(buyerForbidden.body.code).toBe('MANUAL_TRANSLATION_FORBIDDEN');

      // Sender (supplier) enters manual English translation; CVC sales enters manual Vietnamese translation.
      const senderManual = await api()
        .put(`/api/v1/messages/${messageId}/translations/en`)
        .set(auth(supplierUser))
        .send({ text: 'MOQ 500 pcs, lead time 12 days' });
      expect(senderManual.status).toBe(200);
      expect(senderManual.body.source).toBe('manual');
      expect(senderManual.body.autoTranslated).toBe(false);
      expect(senderManual.body.originalText).toBe('最小起订量 500 件，交货期 12 天');
      expect(senderManual.body.label).toBe(`Bản dịch do ${supplierUser.name} nhập`);

      const translateAsSales = () =>
        api()
          .put(`/api/v1/messages/${messageId}/translations/vi`)
          .set(auth(sales))
          .send({ text: 'Chưa vào phòng' });
      await translateAsSales().expect(404);
      const support = `/api/v1/deal-rooms/${room.id}/support`;
      const call = await api()
        .post(support)
        .set(auth(supplierUser))
        .send({ requestKey: randomUUID() })
        .expect(201);
      const path = support + '/' + call.body.callId;
      await api()
        .post(path + '/join')
        .set(auth(sales))
        .expect(201);
      const salesManual = await api()
        .put(`/api/v1/messages/${messageId}/translations/vi`)
        .set(auth(sales))
        .send({ text: 'MOQ 500 chiếc, giao hàng 12 ngày <script>alert(1)</script>' });
      expect(salesManual.status).toBe(200);
      expect(salesManual.body.text).not.toContain('<script>');
      expect(salesManual.body.text).toContain('&lt;script&gt;');
      expect(salesManual.body.label).toBe(`Bản dịch do ${sales.name} nhập`);

      await api()
        .post(path + '/leave')
        .set(auth(sales))
        .expect(201);
      await translateAsSales().expect(404);

      // Deal Room message feed preserves original text + returns manual translations + hides auto-translate button.
      const feed = await api().get(`/api/v1/deal-rooms/${room.id}/messages`).set(auth(buyer));
      expect(feed.status).toBe(200);
      expect(feed.body.translationConfig).toEqual({
        provider: 'off',
        autoTranslateEnabled: false,
      });
      const msgInFeed = (
        feed.body.messages as Array<{
          id: string;
          body: string;
          translations: Array<{ lang: string; label: string; text: string; source: string }>;
        }>
      ).find((m) => m.id === messageId)!;
      expect(msgInFeed.body).toBe('最小起订量 500 件，交货期 12 天');
      expect(msgInFeed.translations).toHaveLength(2);
      expect(msgInFeed.translations.find((t) => t.lang === 'vi')?.label).toBe(
        `Bản dịch do ${sales.name} nhập`,
      );
      expect(msgInFeed.translations.find((t) => t.lang === 'en')?.label).toBe(
        `Bản dịch do ${supplierUser.name} nhập`,
      );
    });

    it('P5.23: generates multi-size avif/webp in cvc-public, blocks public access to cvc-private, sweeps stale uploads & restores encrypted private-bucket backup', async () => {
      const sharp = (await import('sharp')).default;
      const s3Endpoint = process.env.S3_ENDPOINT ?? 'http://seaweedfs:9000';

      // 1) Upload a 1200x900 product image -> goes to `cvc-public` and generates sm/md/lg avif+webp.
      const productPng = await sharp({
        create: { width: 1200, height: 900, channels: 3, background: { r: 24, g: 120, b: 210 } },
      })
        .png()
        .toBuffer();
      const publicFile = await uploadAndWaitClean(
        superAdmin,
        'product_image',
        'image/png',
        productPng,
      );
      expect(publicFile.bucket).toBe(s3.publicBucket);
      expect(publicFile.isPublic).toBe(true);
      expect(publicFile.variants).toBeTruthy();

      const metaRes = await api().get(`/api/v1/files/${publicFile.id}`).set(auth(superAdmin));
      expect(metaRes.status).toBe(200);
      expect(metaRes.body.variants.sm.avifKey).toContain('.sm.avif');
      expect(metaRes.body.variants.md.webpKey).toContain('.md.webp');
      expect(metaRes.body.variants.lg.avifKey).toContain('.lg.avif');
      expect(metaRes.body.variants.srcSetAvif).toContain('400w');
      expect(metaRes.body.variants.srcSetWebp).toContain('1600w');

      // Public API endpoint serves AVIF & WebP without auth and sets immutable Cache-Control.
      const avifRes = await api()
        .get(`/api/v1/files/public/${publicFile.id}/sm.avif`)
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(avifRes.status).toBe(200);
      expect(avifRes.headers['content-type']).toContain('image/avif');
      expect(avifRes.headers['cache-control']).toBe('public, max-age=31536000, immutable');
      const avifMeta = await sharp(avifRes.body as Buffer).metadata();
      expect(avifMeta.format).toBe('heif');
      expect(avifMeta.width).toBe(400);

      // Direct anonymous GET on SeaweedFS `cvc-public` succeeds (for Nginx proxy_pass).
      const directPublic = await fetch(
        `${s3Endpoint}/${s3.publicBucket}/${metaRes.body.variants.sm.webpKey as string}`,
      );
      expect(directPublic.status).toBe(200);

      // 2) Upload a sensitive KYC document -> goes to `cvc-private` and CANNOT be accessed publicly.
      const kycSecretBytes = Buffer.from(
        `%PDF-1.4\n% KYC-PRIVATE-${Date.now()}-${randomUUID()}\n%%EOF\n`,
        'utf8',
      );
      const kycExpectedSha = createHash('sha256').update(kycSecretBytes).digest('hex');
      const privateFile = await uploadAndWaitClean(buyer, 'kyc', 'application/pdf', kycSecretBytes);
      expect(privateFile.bucket).toBe(s3.privateBucket);
      expect(privateFile.isPublic).toBe(false);

      // Public route returns 404 on private file IDs.
      expect((await api().get(`/api/v1/files/public/${privateFile.id}`)).status).toBe(404);
      // Direct unauthenticated S3 GET on `cvc-private` is strictly blocked (403).
      const directPrivate = await fetch(`${s3Endpoint}/${s3.privateBucket}/${privateFile.s3Key}`);
      expect(directPrivate.status).toBe(403);

      // 3) Lifecycle policy: stale UPLOADING object (> 24h) is swept from both S3 & MySQL.
      const staleKey = `files/${buyer.id}/stale-${Date.now()}`;
      await s3.uploadObject(
        s3.privateBucket,
        staleKey,
        Buffer.from('abandoned'),
        'application/pdf',
      );
      const staleRow = await prisma.fileObject.create({
        data: {
          ownerType: 'user',
          ownerId: buyer.id,
          bucket: s3.privateBucket,
          s3Key: staleKey,
          purpose: 'general',
          declaredMime: 'application/pdf',
          sizeBytes: 9,
          status: 'UPLOADING',
          createdAt: new Date(Date.now() - 26 * 3_600_000),
        },
      });
      const sweepRes = await api()
        .post('/api/v1/admin/storage/cleanup-stale')
        .set(auth(superAdmin));
      expect(sweepRes.status).toBe(200);
      expect(sweepRes.body.cleaned).toBeGreaterThanOrEqual(1);
      expect(await s3.exists(s3.privateBucket, staleKey)).toBe(false);
      expect(await prisma.fileObject.findUnique({ where: { id: staleRow.id } })).toBeNull();

      // 4) Off-host AES-256-GCM encrypted backup -> delete from cvc-private -> restore & verify SHA-256!
      const backup = await backupService.createPrivateBucketBackup({
        encrypt: true,
        prefix: `files/${buyer.id}/`,
      });
      expect(backup.encrypted).toBe(true);
      expect(backup.objectCount).toBeGreaterThanOrEqual(1);
      expect(backup.archive.subarray(0, 8).toString('binary')).toBe('CVCBK01\x01');

      // Wrong passphrase MUST fail decryption.
      await expect(
        backupService.restorePrivateBucketBackup(backup.archive, {
          passphrase: 'wrong-passphrase-must-fail-1234',
        }),
      ).rejects.toThrow();

      // Simulate catastrophic object loss in `cvc-private`, then restore from backup.
      await s3.deleteObject(s3.privateBucket, privateFile.s3Key);
      expect(await s3.exists(s3.privateBucket, privateFile.s3Key)).toBe(false);

      const restored = await backupService.restorePrivateBucketBackup(backup.archive, {
        overwrite: true,
      });
      expect(restored.restoredCount).toBeGreaterThanOrEqual(1);
      expect(restored.verifiedSha256Count).toBe(restored.restoredCount);

      const restoredBytes = await s3.getObjectBuffer(s3.privateBucket, privateFile.s3Key);
      expect(createHash('sha256').update(restoredBytes).digest('hex')).toBe(kycExpectedSha);
    });
  },
);
