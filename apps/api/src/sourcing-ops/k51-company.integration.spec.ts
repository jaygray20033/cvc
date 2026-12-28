import sharp from 'sharp';

import { FilesService } from '../files/files.service';
import { hasWarehouseEvidence } from './sourcing-data-access';
import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';
describeSourcingDb('K5.1 company details', () => {
  it('checks required fields, file groups and ownership before committing one private company profile', async () => {
    const f = await createSourcingFixture();
    try {
      const { id, taskPath } = await f.prepareQuote();
      const option = {
        ...f.company(),
        legalNameZh: f.supplierName,
        legalNameEn: 'Lamp Factory',
        sourceChannel: '1688',
        product: f.product,
        ...f.pricing,
        unitPriceCny: '5.25',
        quantity: 200,
      };
      const submit = (fields: object) =>
        f.api
          .post(taskPath + '/submit-results')
          .set(f.cn.auth)
          .send({
            expectedVersion: f.versions.get(taskPath),
            sourcingChannelsUsed: ['1688'],
            options: [{ ...option, ...fields }],
          });
      for (const key of [
        'companyAddress',
        'mainProducts',
        'city',
        'province',
        'companyType',
        'contactName',
        'contactWechat',
        'legalNameZh',
        'unifiedSocialCreditCode',
      ])
        await submit({ [key]: ' ' }).expect(400);
      await submit({ unifiedSocialCreditCode: '12345678901234567!' }).expect(400);
      async function file(
        group: string,
        ownerId = f.cn.id,
        declaredMime = 'image/png',
        sizeBytes = 140,
      ) {
        const row = await f.prisma.fileObject.create({
          data: {
            ownerId,
            ownerType: 'user',
            purpose: group === 'license' ? 'general' : 'cn_company',
            detectedMime: declaredMime,
            status: 'READY',
            scanStatus: 'CLEAN',
            declaredMime,
            sizeBytes,
            bucket: 'cvc-private',
            s3Key: 'k51/' + f.key + '/' + group + ownerId + sizeBytes,
          },
        });
        return { group, id: row.id, name: group };
      }
      const uploaded = new Map<string, string>();
      for (const [mime, max] of [
        ['application/pdf', 150],
        ['image/png', 25],
      ] as const) {
        const presign = (bytes: number) =>
          f.api
            .post('/api/v1/files/presign')
            .set(f.cn.auth)
            .send({ purpose: 'cn_company', mime, sizeBytes: bytes });
        await presign(max * 1024 * 1024 + 1).expect(400);
        const result = await presign(max * 1024 * 1024);
        expect([200, 201]).toContain(result.status);
        expect(result.body.isPublic).toBe(false);
        if (process.env.RUN_COMPANY_STORAGE === '1') {
          const { uploadUrl, fileId } = result.body;
          expect(new URL(uploadUrl).origin).toBe('http://k92-s3:8333');
          const bytes = Buffer.alloc(max * 1024 * 1024, 32);
          if (mime === 'image/png') {
            const png = await sharp({
              create: { width: 400, height: 80, channels: 3, background: 'white' },
            })
              .composite([
                {
                  input: Buffer.from(
                    '<svg width="400" height="80"><text x="15" y="40">Hai Chau Textile Factory</text></svg>',
                  ),
                },
              ])
              .png()
              .toBuffer();
            png.copy(bytes);
          } else {
            bytes.write('%PDF-1.4\n% QA company profile\n');
            bytes.write('%%EOF', bytes.length - 5);
          }
          const put = await fetch(uploadUrl, {
            method: 'PUT',
            body: bytes,
            headers: { 'Content-Type': mime },
          });
          expect(put.status).toBe(200);
          await f.api
            .post('/api/v1/files/' + fileId + '/confirm')
            .set(f.cn.auth)
            .expect(200);
          await f.app.get(FilesService).postProcessById(fileId);
          const saved = await f.prisma.fileObject.findUniqueOrThrow({ where: { id: fileId } });
          expect(saved).toMatchObject({
            scanStatus: 'CLEAN',
            status: 'READY',
            isPublic: false,
            detectedMime: mime,
          });
          uploaded.set(mime, fileId);
        }
      }
      const files = [
        await file('license'),
        await file('card'),
        uploaded.has('application/pdf')
          ? { group: 'profile', name: 'Factory.pdf', id: uploaded.get('application/pdf')! }
          : await file('profile', f.cn.id, 'application/pdf', 25 * 1024 * 1024),
        {
          ...(uploaded.has('image/png')
            ? { group: 'factory', id: uploaded.get('image/png')! }
            : await file('factory', f.cn.id, 'image/png', 15 * 1024 * 1024)),
          name: 'Hải Châu Textile 海洲工厂.png',
        },
      ];
      await submit({ companyFiles: [{ ...files[3], group: 'profile' }] }).expect(422);
      await submit({ companyFiles: [{ ...files[2], group: 'factory' }] }).expect(422);
      await submit({ companyFiles: [await file('license', f.vn.id)] }).expect(422);
      await submit({
        companyFiles: [await file('factory', f.cn.id, 'image/png', 26 * 1024 * 1024)],
      }).expect(422);
      await submit({ companyFiles: files, quoteAttachmentFileIds: [files[2].id] }).expect(422);
      await submit({
        companyFiles: Array.from({ length: 11 }, (_, i) => ({ ...files[1], id: String(i) })),
      }).expect(400);
      expect(await f.prisma.warehouseQuoteHistory.count({ where: { rfqId: id } })).toBe(0);
      await submit({
        companyFiles: files,
        contactWechat: '',
        contactPhone: '13800000001',
        unifiedSocialCreditCode:
          ' ' + 'Ｑ' + option.unifiedSocialCreditCode.slice(1).toLowerCase() + ' ',
      }).expect(200);
      const q = await f.prisma.warehouseQuoteHistory.findFirstOrThrow({
        where: { rfqId: id },
        include: { warehouseSupplier: true },
      });
      expect(q.companyFiles).toEqual(files);
      expect(q.warehouseSupplier).toMatchObject({
        companyType: option.companyType,
        companyAddress: option.companyAddress,
        legalNameEn: option.legalNameEn,
        mainProducts: 'LED',
        businessLicenseFileId: files[0].id,
        businessCardFileId: files[1].id,
        unifiedSocialCreditCode: option.unifiedSocialCreditCode,
        legalVerificationStatus: 'PENDING',
      });
      for (const item of files) expect(await hasWarehouseEvidence(f.prisma, [item.id])).toBe(true);
      const path = '/api/v1/staff/sourcing-warehouse/suppliers/' + q.warehouseSupplierId;
      const detail = async () => (await f.api.get(path).set(f.cn.auth).expect(200)).body;
      expect((await detail()).quotes[0].companyFiles).toEqual(files);
      const url = path + '/media/' + files[2].id;
      const proposals = '/api/v1/staff/vn-intake/' + id + '/proposal-candidates';
      const candidates = async () => (await f.api.get(proposals).set(f.vn.auth).expect(200)).body;
      expect((await candidates())[0].companyFiles).toEqual(files);
      await f.api.get(url).set(f.vn.auth).expect(200);
      await f.api.get(proposals).set(f.buyer.auth).expect(403);
      const stage = (index: number) =>
        f.api.post(
          '/api/v1/staff/vn-intake/' +
            id +
            '/quotes/' +
            q.id +
            '/materials/' +
            files[index].id +
            '/prepare-company',
        );
      for (const index of [0, 1]) await stage(index).set(f.vn.auth).expect(404);
      await stage(2).set(f.buyer.auth).expect(403);
      if (process.env.RUN_COMPANY_STORAGE === '1') {
        const copy = (await stage(2).set(f.vn.auth).expect(200)).body;
        expect(copy.id).not.toBe(files[2].id);
        expect((await stage(2).set(f.vn.auth).expect(200)).body).toEqual(copy);
        expect((await candidates())[0].reviewFiles).toContainEqual(
          expect.objectContaining({ id: copy.id, decision: 'PENDING' }),
        );
        await f.api
          .post(
            '/api/v1/staff/vn-intake/' +
              id +
              '/quotes/' +
              q.id +
              '/materials/' +
              copy.id +
              '/review',
          )
          .set(f.vn.auth)
          .send({
            sequence: 1,
            decision: 'SHARED',
            checks: { contact: true, cost: true, source: true, identity: true, internal: true },
          })
          .expect(403);
      }
      await f.prisma.warehouseAccess.create({
        data: { userId: f.vn.id, contacts: false, costs: true, exportExcel: false },
      });
      await stage(3).set(f.vn.auth).expect(403);
      expect((await candidates())[0].companyFiles).toBeNull();
      await f.api.get(url).set(f.vn.auth).expect(403);
      await f.api.get(url).set(f.cn.auth).expect(200);
      await f.api.get(url).set(f.buyer.auth).expect(403);
      await f.prisma.warehouseAccess.create({
        data: { userId: f.cn.id, contacts: false, costs: true, exportExcel: false },
      });
      expect((await detail()).quotes[0].companyFiles).toBeNull();
      await f.api.get(url).set(f.cn.auth).expect(403);
    } finally {
      await f.close();
    }
  }, 180000);
});
