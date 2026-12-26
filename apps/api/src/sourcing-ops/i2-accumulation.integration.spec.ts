import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';

describeSourcingDb('I2.2 atomic accumulation', () => {
  it('J5.3 captures the factory dossier and exact quote, then enriches it without losing evidence', async () => {
    const f = await createSourcingFixture();
    const files: string[] = [];
    const document = async (ownerId: string) => {
      const file = await f.prisma.fileObject.create({
        data: {
          ownerType: 'user',
          ownerId,
          bucket: 'private',
          s3Key: 'j53-' + f.key + '-' + files.length,
          declaredMime: 'application/pdf',
          purpose: 'general',
          sizeBytes: 1,
          status: 'READY',
          scanStatus: 'CLEAN',
        },
      });
      files.push(file.id);
      return file.id;
    };
    try {
      const { id, taskPath } = await f.prepareQuote();
      const submit = (path: string, options: object[]) =>
        f.api
          .post(path + '/submit-results')
          .set(f.cn.auth)
          .send({ expectedVersion: f.versions.get(path), sourcingChannelsUsed: ['1688'], options });
      const foreign = await document(f.vn.id);
      const license = await document(f.cn.id);
      const card = await document(f.cn.id);
      const attachment = await document(f.cn.id);
      const profile = {
        ...f.company(),
        legalNameZh: f.supplierName,
        displayNameVi: 'Xưởng ' + f.key,
        province: '广东',
        city: '中山',
        industrialCluster: '古镇',
        establishedYear: 2010,
        factoryScale: '80 人',
        certificationsSummary: 'ISO 9001',
        websiteUrl: 'https://example.com/' + f.key,
        contactName: '王',
        contactPhone: '13800000000',
        contactWechat: 'wx-' + f.key,
        businessLicenseFileId: license,
        businessCardFileId: card,
      };
      const tiers = [{ minQty: 100, maxQty: 900, unitPriceCny: '12.0001' }];
      const option = {
        ...profile,
        sourceChannel: '1688',
        unifiedSocialCreditCode: f.company().unifiedSocialCreditCode.toLowerCase(),
        product: f.product,
        ...f.pricing,
        unitPriceCny: '12.0001',
        quantity: 200,
        unit: '个',
        moq: 50,
        leadTimeDays: 12,
        validUntil: '2028-01-31',
        tieredPrices: tiers,
        quoteAttachmentFileIds: [attachment, attachment],
      };
      await submit(taskPath, [option, option]).expect(400);
      await submit(taskPath, [{ ...option, unitPriceCny: '100000000000000' }]).expect(400);
      await submit(taskPath, [
        { ...option, tieredPrices: [{ ...tiers[0], unitPriceCny: '0.0000' }] },
      ]).expect(400);
      await submit(taskPath, [{ ...option, tieredPrices: [{ ...tiers[0], maxQty: 20 }] }]).expect(
        400,
      );
      await submit(taskPath, [{ ...option, businessCardFileId: foreign }]).expect(422);
      expect(await f.prisma.warehouseQuoteHistory.count({ where: { rfqId: id } })).toBe(0);
      await submit(taskPath, [option]).expect(200);
      const quote = await f.prisma.warehouseQuoteHistory.findFirstOrThrow({
        where: { rfqId: id },
        include: { warehouseSupplier: true, warehouseProduct: true, cnTask: true },
      });
      const evidence = f.vnPath(id) + '/quotes/' + quote.id + '/files/' + attachment;
      await f.api.get(evidence).set(f.vn.auth).expect(200);
      await f.api.get(evidence).set(f.buyer.auth).expect(403);
      expect(quote).toMatchObject({
        quotedByUserId: f.cn.id,
        currency: 'CNY',
        sourceChannel: '1688',
        quantity: 200,
        unit: '个',
        moq: 50,
        leadTimeDays: 12,
        validUntil: new Date('2028-01-31'),
        quoteAttachmentFileIds: [attachment],
        tieredPrices: tiers,
        warehouseSupplier: {
          ...profile,
          unifiedSocialCreditCode: f.company().unifiedSocialCreditCode,
          firstSourceChannel: '1688',
        },
        warehouseProduct: {
          nameVi: f.sheet.normalizedProductNameVi,
          nameZh: f.sheet.normalizedProductNameZh,
          categoryId: f.category.id,
          canonicalSpecs: f.sheet.normalizedSpecs,
          defaultUnit: '个',
        },
      });
      expect(f.cnPath(quote.cnTask!.id)).toBe(taskPath);
      expect(quote.quotedAt).toEqual(quote.cnTask!.completedAt);
      const supplierId = quote.warehouseSupplierId;
      await f.prisma.warehouseSupplier.update({
        where: { id: supplierId },
        data: { legalVerificationStatus: 'FLAGGED' },
      });
      const next = await f.prepareQuote();
      const update = {
        existingWarehouseSupplierId: supplierId,
        sourceChannel: 'DIRECT_RECONTACT',
        businessCardFileId: null,
        businessLicenseFileId: null,
        legalVerificationConfirmed: true,
        contactPhone: '13900000000',
        displayNameVi: 'Xưởng mới ' + f.key,
        product: f.product,
        ...f.pricing,
        unitPriceCny: '10.0002',
        quantity: 800,
        unit: '个',
      };
      await submit(next.taskPath, [update]).expect(200);
      const saved = await f.prisma.warehouseSupplier.findUniqueOrThrow({
        where: { id: supplierId },
        include: { quoteHistories: true },
      });
      expect(saved).toMatchObject({
        ...profile,
        contactPhone: update.contactPhone,
        displayNameVi: update.displayNameVi,
        legalVerificationStatus: 'FLAGGED',
        firstSourceChannel: '1688',
      });
      expect(saved.quoteHistories).toHaveLength(2);
      const original = saved.quoteHistories.find((q) => q.rfqId === id)!;
      expect(original.unitPriceCny.toString()).toBe('12.0001');
      expect(original).toMatchObject({
        id: quote.id,
        tieredPrices: tiers,
        quoteAttachmentFileIds: [attachment],
        quantity: 200,
      });
      expect(saved.quoteHistories.find((q) => q.rfqId === next.id)?.unitPriceCny.toString()).toBe(
        '10.0002',
      );
    } finally {
      // Immutable handoff reviews retain their evidence until the isolated DB is retired.
      await f.close();
    }
  }, 60000);

  it('preserves original sources, price history and distinct legal identities', async () => {
    const f = await createSourcingFixture();
    try {
      const { taskPath } = await f.prepareQuote();
      const code = f.company().unifiedSocialCreditCode;
      const basic = {
        ...f.company(),
        legalNameZh: f.supplierName,
        quantity: 200,
        product: f.product,
        ...f.pricing,
        unitPriceCny: '17.9801',
        leadTimeDays: 8,
        moq: 20,
        validUntil: '2027-01-31',
        legalVerificationConfirmed: true,
      };
      const send = (path: string, options: object[]) =>
        f.api
          .post(path + '/submit-results')
          .set(f.cn.auth)
          .send({
            expectedVersion: f.versions.get(path),
            sourcingChannelsUsed: ['1688', 'ALIBABA', 'INTERNAL_DB'],
            options,
          });
      await send(taskPath, [{ ...basic, sourceChannel: '1688', validUntil: '2027-02-30' }]).expect(
        400,
      );
      await send(taskPath, [
        { ...basic, sourceChannel: '1688', unifiedSocialCreditCode: code },
        { ...basic, sourceChannel: 'ALIBABA', unifiedSocialCreditCode: 'B' + code.slice(1) },
      ]).expect(200);
      const original = await f.prisma.warehouseSupplier.findUniqueOrThrow({
        where: { unifiedSocialCreditCode: code },
      });
      const other = await f.prisma.warehouseSupplier.findUniqueOrThrow({
        where: { unifiedSocialCreditCode: 'B' + code.slice(1) },
      });
      expect(original.identityReviewRequired).toBe(false);
      expect(other).toMatchObject({
        identityReviewRequired: true,
        legalVerificationStatus: 'PENDING',
        firstSourceChannel: 'ALIBABA',
      });
      const next = await f.prepareQuote();
      const linked = {
        existingWarehouseSupplierId: original.id,
        sourceChannel: 'DIRECT_RECONTACT',
        quantity: 300,
        product: f.product,
        ...f.pricing,
        unitPriceCny: '16.0001',
      };
      await send(next.taskPath, [
        { ...linked, unifiedSocialCreditCode: 'B' + code.slice(1) },
      ]).expect(409);
      await send(next.taskPath, [linked]).expect(200);
      const last = await f.prepareQuote();
      await send(last.taskPath, [
        { ...basic, sourceChannel: 'ALIBABA', unifiedSocialCreditCode: code.toLowerCase() },
      ]).expect(409);
      await send(last.taskPath, [
        {
          ...basic,
          existingWarehouseSupplierId: original.id,
          sourceChannel: 'ALIBABA',
          unifiedSocialCreditCode: code.toLowerCase(),
          product: f.product,
          unitPriceCny: '15.0001',
        },
      ]).expect(200);
      const saved = await f.prisma.warehouseSupplier.findUniqueOrThrow({
        where: { id: original.id },
        include: { quoteHistories: { orderBy: { quotedAt: 'asc' } } },
      });
      expect(saved.firstSourceChannel).toBe('1688');
      expect(saved.quoteHistories.map((q) => q.unitPriceCny.toString())).toEqual([
        '17.9801',
        '16.0001',
        '15.0001',
      ]);
      expect(saved.quoteHistories[0]).toMatchObject({
        currency: 'CNY',
        validUntil: new Date('2027-01-31'),
        moq: 20,
        leadTimeDays: 8,
      });
      expect(new Set(saved.quoteHistories.map((q) => q.warehouseProductId)).size).toBe(1);
      const queue = await f.api
        .get('/api/v1/staff/sourcing-warehouse?review=true&q=' + f.key)
        .set(f.vn.auth)
        .expect(200);
      expect(queue.body.total).toBe(1);
      const detail = await f.api
        .get('/api/v1/staff/sourcing-warehouse/' + queue.body.items[0].id)
        .set(f.vn.auth)
        .expect(200);
      expect(detail.body.suppliers).toContainEqual(
        expect.objectContaining({ id: other.id, identityReviewRequired: true }),
      );
    } finally {
      await f.close();
    }
  }, 60000);
  it('rolls back partial submissions and accepts exactly one simultaneous retry', async () => {
    const f = await createSourcingFixture();
    try {
      const { id, taskPath } = await f.prepareQuote();
      const option = {
        ...f.company(),
        legalNameZh: f.supplierName,
        sourceChannel: '1688',
        quantity: 200,
        product: f.product,
        ...f.pricing,
        unitPriceCny: '22.0123',
      };
      const submit = (options: object[]) =>
        f.api
          .post(taskPath + '/submit-results')
          .set(f.cn.auth)
          .send({
            expectedVersion: f.versions.get(taskPath),
            options,
            sourcingChannelsUsed: ['1688'],
          });
      await submit([option, { ...option, existingWarehouseSupplierId: 'missing-' + f.key }]).expect(
        404,
      );
      expect(
        await f.prisma.warehouseSupplier.count({ where: { legalNameZh: f.supplierName } }),
      ).toBe(0);
      expect(
        await f.prisma.warehouseProductSpec.count({ where: { categoryId: f.category.id } }),
      ).toBe(0);
      expect(
        await f.prisma.cnSourcingTask.count({ where: { requestId: id, completedAt: null } }),
      ).toBe(1);
      const results = await Promise.all([submit([option]), submit([option])]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      await submit([option]).expect(409);
      expect(await f.prisma.warehouseQuoteHistory.count({ where: { rfqId: id } })).toBe(1);
      expect(
        await f.prisma.warehouseSupplier.count({ where: { legalNameZh: f.supplierName } }),
      ).toBe(1);
    } finally {
      await f.close();
    }
  }, 60000);
});
