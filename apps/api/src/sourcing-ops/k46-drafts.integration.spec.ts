import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';
describeSourcingDb('K4.6 CN private option drafts', () => {
  it('isolates editors and tasks, rejects stale or foreign attachments, leaves quotes unchanged', async () => {
    const f = await createSourcingFixture();
    try {
      await f.quote('4.60');
      const db = f.prisma;
      const supplier = await db.warehouseSupplier.findFirstOrThrow({
        where: { legalNameZh: f.supplierName },
      });
      const { taskPath } = await f.prepareQuote();
      const lead = await f.user('sales', 'CN_SOURCING_LEAD');
      const file = await db.fileObject.create({
        data: {
          ownerType: 'user',
          ownerId: f.cn.id,
          purpose: 'general',
          bucket: 'cvc-private',
          s3Key: 'k46/' + f.key,
          declaredMime: 'image/jpeg',
          status: 'READY',
          scanStatus: 'CLEAN',
          sizeBytes: 123,
        },
      });
      const read = async (auth = f.cn.auth, path = taskPath) =>
        (await f.api.get(path).set(auth).expect(200)).body.task;
      const card = {
        uid: 'opt-1',
        mode: 'EXISTING',
        supplierId: supplier.id,
        productName: 'LED',
        model: 'BD-5E',
        legalNameZh: '',
        unifiedSocialCreditCode: '',
        province: '',
        city: '',
        industrialCluster: '',
        establishedYear: '',
        factoryScale: '',
        certificationsSummary: '',
        sourceChannel: '1688',
        sourceNotes: { '1688': 'note' },
        validUntil: '',
        source1688Url: '',
        websiteUrl: '',
        supplierContactName: '',
        supplierContactPhone: '',
        contactWechat: '',
        businessLicenseFileId: null,
        businessLicenseName: '',
        businessCardFileId: null,
        businessCardName: '',
        legalVerificationConfirmed: false,
        unitPriceCny: '',
        quantityRaw: '200',
        unit: 'pcs',
        moqRaw: '100',
        incoterms: 'EXW',
        taxIncluded: false,
        leadTimeDaysRaw: '15',
        manualReview: { checked: ['contact', 'price'], strengths: 'Giao nhanh', comment: 'NCC 1' },
        fulfillment: { packaging: { available: false, reason: 'Thùng nhỏ' } },
        deliveryPlace: '广州',
        preliminaryPayment: { mode: 'DEPOSIT', depositPercent: '35' },
        warrantyTerms: '',
        specMatchStatus: 'EXACT_MATCH',
        specDiffNotes: '',
        tieredPrices: [],
        quoteAttachmentFileIds: [file.id],
        quoteFileNames: ['factory.jpg'],
      };
      const other = {
        ...card,
        uid: 'opt-2',
        manualReview: { checked: [], comment: 'NCC 2' },
        model: 'BD-6',
        unitPriceCny: '5.25',
        quoteAttachmentFileIds: [],
        quoteFileNames: [],
      };
      const input = {
        expectedVersion: (await read()).version,
        cnResultNotes: 'private memo',
        sourcingChannelsUsed: ['1688'],
        draft: { active: other.uid, cards: [card, other] },
      };
      const save = (body: object, auth = f.cn.auth) =>
        f.api
          .patch(taskPath + '/progress')
          .set(auth)
          .send(body);
      await save(input, f.buyer.auth).expect(403);
      await save(input, lead.auth).expect(422);
      expect((await read()).version).toEqual(input.expectedVersion);
      const race = await Promise.all([save(input), save(input)]);
      expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
      const restored = await read();
      expect(restored.draft).toMatchObject({
        active: 'opt-2',
        conflicts: [
          { uid: 'opt-1', warehouse: false, duplicate: false },
          { uid: 'opt-2', warehouse: false, duplicate: false },
        ],
        cards: [
          {
            uid: 'opt-1',
            existingSupplier: { id: supplier.id },
            productName: 'LED',
            manualReview: {
              checked: ['contact', 'price'],
              strengths: 'Giao nhanh',
              comment: 'NCC 1',
            },
            fulfillment: { packaging: { available: false, reason: 'Thùng nhỏ' } },
            deliveryPlace: '广州',
            preliminaryPayment: { mode: 'DEPOSIT', depositPercent: '35' },
            unitPriceCny: '',
            quoteAttachmentFileIds: [file.id],
            quoteFileNames: ['factory.jpg'],
          },
          {
            uid: 'opt-2',
            model: 'BD-6',
            unitPriceCny: '5.25',
            manualReview: { checked: [], comment: 'NCC 2' },
          },
        ],
      });
      expect(restored.cnResultNotes).toBe('private memo');
      expect(restored.submittedQuotes).toEqual([]);
      expect((await read(lead.auth)).draft).toBeNull();
      expect((await read(lead.auth)).cnResultNotes).not.toBe('private memo');
      expect((await read(f.cn.auth, (await f.prepareQuote()).taskPath)).draft).toBeNull();
      expect(
        await db.warehouseQuoteHistory.count({ where: { warehouseSupplierId: supplier.id } }),
      ).toBe(1);
      await save({
        ...input,
        expectedVersion: restored.version,
        draft: {
          active: card.uid,
          cards: Array.from({ length: 11 }, (_, i) => ({ ...card, uid: 'opt-' + i })),
        },
      }).expect(400);
      await save({
        ...input,
        expectedVersion: restored.version,
        draft: { active: other.uid, cards: [other] },
      }).expect(200);
      expect((await read()).draft.cards).toHaveLength(1);
      await db.warehouseAccess.create({
        data: { userId: f.cn.id, contacts: true, costs: false, exportExcel: false },
      });
      const locked = await read();
      expect(locked.draft).toBeNull();
      expect(locked.draftLocked).toBe(true);
      await save({
        ...input,
        expectedVersion: locked.version,
        draft: { active: other.uid, cards: [{ ...other, unitPriceCny: '' }] },
      }).expect(403);
      expect((await read()).version).toEqual(locked.version);
      expect(await db.warehouseSupplier.findUnique({ where: { id: supplier.id } })).not.toBeNull();
    } finally {
      await f.close();
    }
  }, 120000);
});
