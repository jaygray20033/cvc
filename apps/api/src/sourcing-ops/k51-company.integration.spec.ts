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
            purpose: 'general',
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
      const files = [
        await file('license'),
        await file('card'),
        await file('profile', f.cn.id, 'application/pdf'),
        await file('factory'),
      ];
      await submit({ companyFiles: [{ ...files[3], group: 'profile' }] }).expect(422);
      await submit({ companyFiles: [{ ...files[2], group: 'factory' }] }).expect(422);
      await submit({ companyFiles: [await file('license', f.vn.id)] }).expect(422);
      await submit({
        companyFiles: [await file('factory', f.cn.id, 'image/png', 16 * 1024 * 1024)],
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
  }, 90000);
});
