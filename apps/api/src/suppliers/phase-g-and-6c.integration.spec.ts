import { randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { S3Service } from '../common/storage/s3.service';
import { StorageBackupService } from '../files/storage-backup.service';
import { PrismaService } from '../prisma/prisma.service';

// Phase G (G2–G8, G12) & Phase 6C (F62) Full Backend Integration Suite
// Runs against real MySQL + Redis + SeaweedFS S3 (`RUN_DB_TESTS=1`).

const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

// Minimal valid 1x1 PNG & minimal valid PDF headers for magic-byte inspection
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);
const TINY_PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'utf8');

interface TestActor {
  id: string;
  email: string;
  accessToken: string;
}

describeDb(
  'Phase G (Storefronts G2–G8, G12) & Phase 6C (F62 Notifications/Support) Integration',
  () => {
    let app: INestApplication;
    let prisma: PrismaService;
    let tokens: TokenService;
    let s3: S3Service;
    let storageBackup: StorageBackupService;

    let adminActor: TestActor;
    let supplierActorA: TestActor;
    let supplierActorB: TestActor;
    let buyerActorA: TestActor;
    let buyerActorB: TestActor;
    let salesActor: TestActor;

    let supplierIdA: string;
    let supplierIdB: string;
    let categoryId: string;
    let categorySlug: string;
    let productAId: string;
    let productASku: string;
    let storeAId: string;
    let storeASlug: string;

    async function createActor(roles: string[], adminGroups: string[] = []): Promise<TestActor> {
      const email = `pg6c-${randomUUID().slice(0, 8)}@cvc.vn`;
      const user = await prisma.user.create({
        data: {
          email,
          passwordHash: 'argon2id-test-hash',
          emailVerifiedAt: new Date(),
          status: 'ACTIVE',
        },
      });
      const allRoles = [...new Set([...roles, ...adminGroups])];
      await prisma.userRole.createMany({
        data: allRoles.map((role) => ({ userId: user.id, role })),
      });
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
        accessToken: tokens.accessToken({
          sub: user.id,
          email,
          sid: sessionId,
          role: roles[0],
        }),
      };
    }

    async function uploadReadyFile(
      owner: TestActor,
      purpose: 'store_image' | 'store_doc' | 'general',
      mime: 'image/png' | 'application/pdf',
      bytes: Buffer,
    ): Promise<string> {
      const presignRes = await request(app.getHttpServer())
        .post('/api/v1/files/presign')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ purpose, mime, sizeBytes: bytes.length });
      expect([200, 201]).toContain(presignRes.status);
      const fileId = presignRes.body.fileId as string;

      const fileRow = await prisma.fileObject.findUniqueOrThrow({ where: { id: fileId } });
      await s3.uploadObject(fileRow.bucket, fileRow.s3Key, bytes, mime);

      const confirmRes = await request(app.getHttpServer())
        .post(`/api/v1/files/${fileId}/confirm`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({});
      expect([200, 201]).toContain(confirmRes.status);

      // Mark scanStatus CLEAN so immediate download tests don't wait on async ClamAV worker
      await prisma.fileObject.update({
        where: { id: fileId },
        data: { scanStatus: 'CLEAN' },
      });
      return fileId;
    }

    const auth = (actor: TestActor) => ({ Authorization: `Bearer ${actor.accessToken}` });
    const api = () => request(app.getHttpServer());

    beforeAll(async () => {
      const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
      app = mod.createNestApplication();
      app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
      await app.init();

      prisma = app.get(PrismaService);
      tokens = app.get(TokenService);
      s3 = app.get(S3Service);
      storageBackup = app.get(StorageBackupService);

      adminActor = await createActor(
        ['admin'],
        ['admin_super', 'admin_ops', 'admin_finance', 'admin_support'],
      );
      supplierActorA = await createActor(['supplier']);
      supplierActorB = await createActor(['supplier']);
      buyerActorA = await createActor(['buyer']);
      buyerActorB = await createActor(['buyer']);
      salesActor = await createActor(['sales']);

      const supA = await prisma.supplier.create({
        data: {
          name: `Xưởng Áo Mưa Minh Châu ${randomUUID().slice(0, 4)}`,
          province: 'Zhejiang',
          country: 'CN',
          contactName: 'Mr. Chen Secret',
          contactPhone: '+8613800138000',
          address: '88 Secret Factory Road, Ningbo',
          taxId: 'CN-TAX-SECRET-999',
          status: 'ACTIVE',
        },
      });
      supplierIdA = supA.id;
      await prisma.supplierAccount.create({
        data: {
          userId: supplierActorA.id,
          supplierId: supplierIdA,
          isPrimary: true,
          status: 'ACTIVE',
        },
      });

      const supB = await prisma.supplier.create({
        data: {
          name: `Xưởng Dệt Kim Đông Hải ${randomUUID().slice(0, 4)}`,
          province: 'Guangdong',
          country: 'CN',
          status: 'ACTIVE',
        },
      });
      supplierIdB = supB.id;
      await prisma.supplierAccount.create({
        data: {
          userId: supplierActorB.id,
          supplierId: supplierIdB,
          isPrimary: true,
          status: 'ACTIVE',
        },
      });

      categorySlug = `ao-mua-${randomUUID().slice(0, 6)}`;
      const cat = await prisma.category.create({
        data: { name: `Áo mưa xuất khẩu ${categorySlug}`, slug: categorySlug },
      });
      categoryId = cat.id;

      // Create approved published product for Supplier A and Supplier B in the SAME category
      productASku = `NCC-AM-${randomUUID().slice(0, 6).toUpperCase()}`;
      const prodA = await prisma.product.create({
        data: {
          sku: productASku,
          name: 'Áo mưa bộ vải dù siêu nhẹ',
          categoryId,
          moq: 200,
          leadTimeDays: 14,
          priceRef: 55000,
          status: 'PUBLISHED',
          publishedAt: new Date(),
        },
      });
      productAId = prodA.id;
      await prisma.supplierProduct.create({
        data: {
          supplierId: supplierIdA,
          productId: productAId,
          costPrice: 14.5,
          currency: 'CNY',
          moq: 200,
          approvedAt: new Date(),
          listingStatus: 'APPROVED',
          storeVisible: true,
        },
      });

      const prodB = await prisma.product.create({
        data: {
          sku: `NCC-DH-${randomUUID().slice(0, 6).toUpperCase()}`,
          name: 'Áo khoác dù chống thấm',
          categoryId,
          moq: 150,
          status: 'PUBLISHED',
          publishedAt: new Date(),
        },
      });
      await prisma.supplierProduct.create({
        data: {
          supplierId: supplierIdB,
          productId: prodB.id,
          costPrice: 22,
          currency: 'CNY',
          moq: 150,
          approvedAt: new Date(),
          listingStatus: 'APPROVED',
          storeVisible: true,
        },
      });
    }, 60_000);

    afterAll(async () => {
      await app?.close();
    });

    it('G3/G7: strips XSS, blocks direct contact info, enforces media caps/MIME & prevents IDOR between suppliers', async () => {
      // 1. Contact info in description is rejected with 422
      const contactAttempt = await api()
        .put('/api/v1/supplier/store')
        .set(auth(supplierActorA))
        .send({
          name: 'Gian hàng Minh Châu',
          description:
            'Liên hệ trực tiếp Zalo 0909123456 hoặc email sales@factory.cn để giá rẻ hơn',
        });
      expect(contactAttempt.status).toBe(422);
      expect(contactAttempt.body.code).toBe('STOREFRONT_CONTACT_INFO_FORBIDDEN');

      // 2. Clean update strips <script> XSS tags and records TermsConsent
      const cleanSave = await api()
        .put('/api/v1/supplier/store')
        .set(auth(supplierActorA))
        .send({
          name: '<script>alert(1)</script>Gian hàng Áo Mưa Minh Châu',
          tagline: 'Chuyên sản xuất áo mưa vải dù PU cao cấp xuất khẩu',
          description:
            'Nhà máy quy mô 12 chuyền ép seam chống thấm đạt chuẩn ISO 9001, phục vụ đơn hàng OEM/ODM.',
          province: 'Zhejiang',
          country: 'CN',
          establishedYear: 2016,
          factoryScale: '300 công nhân',
          moqSummary: 'Từ 200 bộ',
          leadTimeSummary: '14 ngày',
          industrySummary: 'Áo mưa & Đồ bảo hộ đi mưa',
          certificatesSummary: 'ISO 9001 · OEKO-TEX',
          displayedProductIds: [productAId],
          acceptTerms: true,
        });
      expect(cleanSave.status).toBe(200);
      expect(cleanSave.body.name).toBe('Gian hàng Áo Mưa Minh Châu');
      expect(cleanSave.body.termsAcceptedAt).toBeTruthy();
      storeAId = cleanSave.body.id;
      storeASlug = cleanSave.body.slug;

      // Draft storefront MUST NOT appear on public APIs yet
      const prematurePublic = await api().get(`/api/v1/public/stores/${storeASlug}`);
      expect(prematurePublic.status).toBe(404);
      const prodBeforeApprove = await api().get(`/api/v1/public/products/${productASku}`);
      expect(prodBeforeApprove.status).toBe(200);
      expect(prodBeforeApprove.body.store).toBeNull();

      // 3. Upload GALLERY image + CERTIFICATE PDF + safe YouTube VIDEO embed
      const imgFileId = await uploadReadyFile(supplierActorA, 'store_image', 'image/png', TINY_PNG);
      const pdfFileId = await uploadReadyFile(
        supplierActorA,
        'store_doc',
        'application/pdf',
        TINY_PDF,
      );

      const addGallery = await api()
        .post('/api/v1/supplier/store/media')
        .set(auth(supplierActorA))
        .send({ type: 'GALLERY', fileObjectId: imgFileId, caption: 'Dây chuyền ép nhiệt' });
      expect(addGallery.status).toBe(201);
      const mediaId = addGallery.body.media[0].id as string;

      // Wrong MIME for CERTIFICATE (passing PNG instead of PDF) -> 400
      const badCert = await api()
        .post('/api/v1/supplier/store/media')
        .set(auth(supplierActorA))
        .send({ type: 'CERTIFICATE', fileObjectId: imgFileId });
      expect(badCert.status).toBe(400);

      const goodCert = await api()
        .post('/api/v1/supplier/store/media')
        .set(auth(supplierActorA))
        .send({ type: 'CERTIFICATE', fileObjectId: pdfFileId, caption: 'ISO 9001 PDF' });
      expect(goodCert.status).toBe(201);

      // Unsafe external video URL -> 400; YouTube embed -> 201
      const badVideo = await api()
        .post('/api/v1/supplier/store/media')
        .set(auth(supplierActorA))
        .send({ type: 'VIDEO', videoUrl: 'https://evil-contact-site.example.com/chat' });
      expect(badVideo.status).toBe(400);

      const goodVideo = await api()
        .post('/api/v1/supplier/store/media')
        .set(auth(supplierActorA))
        .send({ type: 'VIDEO', videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' });
      expect(goodVideo.status).toBe(201);

      // 4. IDOR: Supplier B cannot update or delete Supplier A's media
      const idorDelete = await api()
        .delete(`/api/v1/supplier/store/media/${mediaId}`)
        .set(auth(supplierActorB));
      expect(idorDelete.status).toBe(404);
    });

    it('G4/G5/G8: approves storefront, serves strict zero-leak public APIs, isolates live vs draft edits, and sorts/expires sponsorships', async () => {
      const submitRes = await api()
        .post('/api/v1/supplier/store/submit')
        .set(auth(supplierActorA))
        .send({ acceptTerms: true });
      expect(submitRes.status).toBe(200);
      expect(submitRes.body.status).toBe('PENDING_REVIEW');

      // Admin approves via /api/v1/admin/stores/:id/approve
      const approveRes = await api()
        .post(`/api/v1/admin/stores/${storeAId}/approve`)
        .set(auth(adminActor))
        .send({
          verifiedBadge: true,
          checklist: {
            noDirectContact: true,
            noWatermarkOrCopy: true,
            authenticInfo: true,
            validCertificates: true,
          },
        });
      expect(approveRes.status).toBe(200);

      // Public detail & accent-insensitive search ("ao mua minh chau") work with ZERO sensitive leaks
      const pubList = await api().get('/api/v1/public/stores?q=ao+mua+minh+chau');
      expect(pubList.status).toBe(200);
      expect(pubList.body.items.some((s: { slug: string }) => s.slug === storeASlug)).toBe(true);

      const pubDetail = await api().get(`/api/v1/public/stores/${storeASlug}`);
      expect(pubDetail.status).toBe(200);
      expect(pubDetail.body.name).toBe('Gian hàng Áo Mưa Minh Châu');
      expect(pubDetail.body.verifiedBadge).toBe(true);

      const pubProducts = await api().get(`/api/v1/public/stores/${storeASlug}/products`);
      expect(pubProducts.status).toBe(200);
      expect(pubProducts.body.items).toHaveLength(1);

      for (const payload of [pubList.body, pubDetail.body, pubProducts.body]) {
        const raw = JSON.stringify(payload).toLowerCase();
        expect(raw).not.toContain('supplierid');
        expect(raw).not.toContain('costprice');
        expect(raw).not.toContain('priceref');
        expect(raw).not.toContain('contactphone');
        expect(raw).not.toContain('13800138000');
        expect(raw).not.toContain('cn-tax-secret-999');
        expect(raw).not.toContain('secret factory road');
      }

      // Product detail now exposes `store: { slug, name, verifiedBadge }` per G5 update to P4.2
      const prodAfterApprove = await api().get(`/api/v1/public/products/${productASku}`);
      expect(prodAfterApprove.status).toBe(200);
      expect(prodAfterApprove.body.store).toEqual({
        slug: storeASlug,
        name: 'Gian hàng Áo Mưa Minh Châu',
        verifiedBadge: true,
      });

      // Live vs Draft isolation: Supplier A edits name -> staged in draftData while live stays online!
      const editWhileLive = await api()
        .put('/api/v1/supplier/store')
        .set(auth(supplierActorA))
        .send({
          name: 'Gian hàng Áo Mưa Minh Châu Phiên Bản Mới',
        });
      expect(editWhileLive.status).toBe(200);
      expect(editWhileLive.body.status).toBe('APPROVED');
      expect(editWhileLive.body.hasPendingDraft).toBe(true);

      const stillLivePublic = await api().get(`/api/v1/public/stores/${storeASlug}`);
      expect(stillLivePublic.status).toBe(200);
      expect(stillLivePublic.body.name).toBe('Gian hàng Áo Mưa Minh Châu');

      const diffRes = await api()
        .get(`/api/v1/admin/stores/${storeAId}/diff`)
        .set(auth(adminActor));
      expect(diffRes.status).toBe(200);
      expect(diffRes.body.changes).toEqual(
        expect.arrayContaining([
          {
            field: 'name',
            liveValue: 'Gian hàng Áo Mưa Minh Châu',
            draftValue: 'Gian hàng Áo Mưa Minh Châu Phiên Bản Mới',
          },
        ]),
      );

      // G8 Sponsorship: active window -> isSponsored true; expired window -> auto-expires to false
      await api()
        .patch(`/api/v1/admin/stores/${storeAId}/sponsor`)
        .set(auth(adminActor))
        .send({
          isSponsored: true,
          sponsoredOrder: 1,
          sponsoredStartsAt: new Date(Date.now() - 60_000).toISOString(),
          sponsoredEndsAt: new Date(Date.now() + 3600_000).toISOString(),
        });
      const activeSponsorDetail = await api().get(`/api/v1/public/stores/${storeASlug}`);
      expect(activeSponsorDetail.body.isSponsored).toBe(true);

      await api()
        .patch(`/api/v1/admin/stores/${storeAId}/sponsor`)
        .set(auth(adminActor))
        .send({
          isSponsored: true,
          sponsoredOrder: 1,
          sponsoredStartsAt: new Date(Date.now() - 7200_000).toISOString(),
          sponsoredEndsAt: new Date(Date.now() - 60_000).toISOString(),
        });
      const expiredSponsorDetail = await api().get(`/api/v1/public/stores/${storeASlug}`);
      expect(expiredSponsorDetail.body.isSponsored).toBe(false);
    });

    it('G6/G7/G12: routes targeted storefront RFQs exclusively to invited supplier, flags Deal Room contact info non-blockingly, handles emergency takedown & backs up cvc-public', async () => {
      // 1. Targeted RFQ from storefront -> visible to Supplier A, invisible (404) to uninvited Supplier B in same category!
      const rfqRes = await api().post('/api/v1/sourcing-requests').set(auth(buyerActorA)).send({
        title: 'Đặt 1.500 bộ áo mưa in logo theo gian hàng',
        quantity: 1500,
        categoryId,
        sourceStoreSlug: storeASlug,
      });
      expect(rfqRes.status).toBe(201);
      expect(rfqRes.body.isTargeted).toBe(true);
      expect(rfqRes.body.sourceStore?.slug).toBe(storeASlug);
      const targetedRfqId = rfqRes.body.id as string;

      const supAList = await api().get('/api/v1/supplier/requests').set(auth(supplierActorA));
      expect(supAList.status).toBe(200);
      expect(supAList.body.items.some((r: { id: string }) => r.id === targetedRfqId)).toBe(true);

      const supBList = await api().get('/api/v1/supplier/requests').set(auth(supplierActorB));
      expect(supBList.status).toBe(200);
      expect(supBList.body.items.some((r: { id: string }) => r.id === targetedRfqId)).toBe(false);

      const supBQuoteAttempt = await api()
        .post(`/api/v1/supplier/requests/${targetedRfqId}/quotes`)
        .set(auth(supplierActorB))
        .send({ unitPrice: 15, currency: 'CNY', moq: 200, leadTimeDays: 10 });
      expect(supBQuoteAttempt.status).toBe(404);

      // 2. Deal Room non-blocking contact flag (G7)
      const room = await prisma.dealRoom.create({
        data: {
          title: 'Test G7 Contact Flag Room',
          supportOwnerId: salesActor.id,
          status: 'OPEN',
          members: {
            create: [
              { userId: buyerActorA.id, role: 'buyer' },
              { userId: supplierActorA.id, role: 'supplier' },
              { userId: salesActor.id, role: 'sales' },
            ],
          },
        },
      });
      const msgSend = await api()
        .post(`/api/v1/deal-rooms/${room.id}/messages`)
        .set(auth(buyerActorA))
        .send({ body: 'Mã vận đơn hoặc số của tôi 0912345678 nhé' });
      expect(msgSend.status).toBe(201);
      expect(msgSend.body.contactWarning).toBeUndefined();

      const roomPath = `/api/v1/deal-rooms/${room.id}`;
      const readAsSales = () =>
        api()
          .get(roomPath + '/messages')
          .set(auth(salesActor));
      await readAsSales().expect(404);
      const call = await api()
        .post(roomPath + '/support')
        .set(auth(supplierActorA))
        .send({ requestKey: randomUUID() })
        .expect(201);
      const support = roomPath + '/support/' + call.body.callId;
      await readAsSales().expect(404);
      await api()
        .post(support + '/join')
        .set(auth(salesActor))
        .expect(201);
      const salesRoomRead = await readAsSales().expect(200);
      expect(salesRoomRead.body.messages[0].contactWarning).toBeDefined();
      await api()
        .post(support + '/leave')
        .set(auth(salesActor))
        .expect(201);
      await readAsSales().expect(404);

      // 3. Public violation report -> Admin resolves & suspends -> vanishes immediately (404)
      const reportRes = await api().post(`/api/v1/public/stores/${storeASlug}/report`).send({
        reason: 'DIRECT_CONTACT',
        details: 'Phát hiện số điện thoại ẩn trong góc ảnh',
      });
      expect(reportRes.status).toBe(201);

      const adminReports = await api()
        .get('/api/v1/admin/store-reports?status=OPEN')
        .set(auth(adminActor));
      expect(adminReports.status).toBe(200);
      const foundReport = adminReports.body.items.find(
        (r: { id: string }) => r.id === reportRes.body.id,
      );
      expect(foundReport).toBeDefined();

      const resolveRes = await api()
        .post(`/api/v1/admin/store-reports/${reportRes.body.id}/resolve`)
        .set(auth(adminActor))
        .send({
          decision: 'RESOLVED',
          suspendStore: true,
          resolutionNote: 'Tạm khóa gian hàng để gỡ ảnh vi phạm',
        });
      expect(resolveRes.status).toBe(200);

      const afterSuspend = await api().get(`/api/v1/public/stores/${storeASlug}`);
      expect(afterSuspend.status).toBe(404);

      // 4. G12: Backup & restore public bucket (`cvc-public`) with AES-256-GCM + SHA-256 verification
      const bk = await storageBackup.createPublicBucketBackup({
        passphrase: 'test-g12-backup-passphrase',
      });
      expect(bk.encrypted).toBe(true);
      expect(bk.objectCount).toBeGreaterThanOrEqual(1);
      const restored = await storageBackup.restorePublicBucketBackup(bk.archive, {
        passphrase: 'test-g12-backup-passphrase',
        overwrite: true,
      });
      expect(restored.bucket).toContain('public');
      expect(restored.verifiedSha256Count).toBe(bk.objectCount);
    });

    it('F62: enforces strict per-user authz on notifications & support ticket attachments + hides internal staff notes', async () => {
      // Create notification for Buyer A
      const notifA = await prisma.notification.create({
        data: {
          userId: buyerActorA.id,
          event: 'order.status_changed',
          title: 'Đơn hàng chuyển bước',
          body: 'Chi tiết đơn của Buyer A',
        },
      });

      // Buyer B never sees Buyer A's notification and gets 403 when trying to mark it read
      const listB = await api().get('/api/v1/notifications').set(auth(buyerActorB));
      expect(listB.status).toBe(200);
      expect(listB.body.items.some((n: { id: string }) => n.id === notifA.id)).toBe(false);

      const crossMark = await api()
        .post(`/api/v1/notifications/${notifA.id}/read`)
        .set(auth(buyerActorB));
      expect([403, 404]).toContain(crossMark.status);

      // Category filter & preferences
      const catList = await api()
        .get('/api/v1/notifications?category=order&unreadOnly=true')
        .set(auth(buyerActorA));
      expect(catList.status).toBe(200);
      expect(catList.body.items.some((n: { id: string }) => n.id === notifA.id)).toBe(true);

      // Support Ticket with attachment + Admin internal note isolation
      const attFileId = await uploadReadyFile(buyerActorA, 'general', 'image/png', TINY_PNG);
      const ticketRes = await api()
        .post('/api/v1/support/tickets')
        .set(auth(buyerActorA))
        .send({
          subject: 'Cần kiểm tra chứng từ thanh toán',
          category: 'PAYMENT',
          priority: 'HIGH',
          message: 'Đính kèm ảnh chụp màn hình giao dịch',
          attachmentFileIds: [attFileId],
        });
      expect(ticketRes.status).toBe(201);
      const ticketId = ticketRes.body.id as string;
      const attachmentId = ticketRes.body.messages[0].attachments[0].id as string;

      // Owner can download attachment; Buyer B gets 404 (IDOR protection)
      const ownerDl = await api()
        .get(`/api/v1/support/tickets/${ticketId}/attachments/${attachmentId}/download`)
        .set(auth(buyerActorA));
      expect(ownerDl.status).toBe(200);
      expect(ownerDl.body.url).toContain('http');

      const strangerDl = await api()
        .get(`/api/v1/support/tickets/${ticketId}/attachments/${attachmentId}/download`)
        .set(auth(buyerActorB));
      expect(strangerDl.status).toBe(404);

      // Admin adds internal note -> hidden from Buyer A, visible to Admin
      const internalReply = await api()
        .post(`/api/v1/admin/support/tickets/${ticketId}/messages`)
        .set(auth(adminActor))
        .send({
          body: 'Ghi chú nội bộ: kiểm tra sao kê VCB ngày 05/12',
          internal: true,
        });
      expect(internalReply.status).toBe(201);

      const buyerDetail = await api()
        .get(`/api/v1/support/tickets/${ticketId}`)
        .set(auth(buyerActorA));
      expect(buyerDetail.status).toBe(200);
      expect(JSON.stringify(buyerDetail.body)).not.toContain('kiểm tra sao kê VCB');
    });
  },
);
