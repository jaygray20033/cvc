import { reviewedTerms } from './sourcing-integration-fixture';
import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';
describeSourcingDb('K5.10 CN batches', () => {
  it.each([false, true])(
    'commits 3/5 once and appends without overwriting (published in between: %s)',
    async (published) => {
      const f = await createSourcingFixture();
      try {
        const { taskPath, id } = await f.prepareQuote();
        const { title, ...product } = f.product;
        const { contactName, ...company } = f.company();
        const { moq, leadTimeDays, ...pricing } = f.pricing;
        const card = {
          ...company,
          ...pricing,
          product,
          uid: 'opt-1',
          mode: 'NEW',
          productName: title,
          model: 'A',
          legalNameZh: f.supplierName,
          industrialCluster: '',
          establishedYear: '',
          factoryScale: '',
          certificationsSummary: '',
          sourceChannel: '1688',
          sourceNotes: {},
          source1688Url: '',
          websiteUrl: '',
          supplierContactName: contactName,
          supplierContactPhone: '',
          businessLicenseFileId: null,
          businessLicenseName: '',
          businessCardFileId: null,
          businessCardName: '',
          legalVerificationConfirmed: false,
          unitPriceCny: '4.50',
          quantityRaw: '1000',
          moqRaw: String(moq),
          leadTimeDaysRaw: String(leadTimeDays),
          warrantyTerms: '',
          specMatchStatus: 'EXACT_MATCH',
          specDiffNotes: '',
          tieredPrices: [],
          quoteAttachmentFileIds: [],
          quoteFileNames: [],
        };

        const offer = (n: number) => ({
          ...f.company(n),
          ...f.pricing,
          product: f.product,
          model: 'M' + n,
          warrantyTerms: '12 tháng',
          legalNameZh: f.supplierName + n,
          unitPriceCny: '4.50',
          quantity: 200,
          sourceChannel: '1688',
        });
        const cards = [
          {
            ...card,
            uid: 'opt-4',
            model: 'M4',
            legalNameZh: f.supplierName + '0',
            unitPriceCny: '',
            manualReview: { checked: [] },
          },
          {
            ...card,
            uid: 'opt-5',
            model: 'M5',
            legalNameZh: f.supplierName + '5',
            unifiedSocialCreditCode: f.company(5).unifiedSocialCreditCode,
            unitPriceCny: '',
          },
        ];
        const expectedVersion = f.versions.get(taskPath);
        const first = {
          expectedVersion,
          cnResultNotes: 'first',
          sourcingChannelsUsed: ['1688'],
          options: [offer(0), offer(1), offer(2)],
          remainingDraft: { cards, active: 'opt-5' },
        };
        const send = (body: object) =>
          f.api
            .post(taskPath + '/submit-results')
            .set(f.cn.auth)
            .send(body);
        const history = () =>
          f.prisma.warehouseQuoteHistory.findMany({
            where: { rfqId: id },
            include: { warehouseSupplier: true },
          });
        const vn = () =>
          f.api
            .get(f.vnPath(id) + '/proposal-candidates')
            .set(f.vn.auth)
            .expect(200);
        await send({
          ...first,
          remainingDraft: {
            ...first.remainingDraft,
            cards: [
              { ...cards[0], quoteAttachmentFileIds: ['missing'], quoteFileNames: ['a.pdf'] },
              cards[1],
            ],
          },
        }).expect(422);
        expect(await history()).toHaveLength(0);
        const race = await Promise.all([send(first), send(first)]);
        expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
        const read = (await f.api.get(taskPath).set(f.cn.auth).expect(200)).body.task;
        expect(read.completedAt).toBeNull();
        expect(read.submittedQuotes).toHaveLength(3);
        expect(read.draft.active).toBe('opt-5');
        expect(read.draft.cards.map((c: { uid: string }) => c.uid)).toEqual(['opt-4', 'opt-5']);
        const saved = await history();
        expect(saved).toHaveLength(3);
        const supplierId = saved.find((q) => q.supplierModel === 'M0')!.warehouseSupplierId;
        expect(read.draft.cards[0]).toMatchObject({
          mode: 'EXISTING',
          existingSupplier: { id: supplierId },
          unitPriceCny: '',
        });
        const initial = (await vn()).body;
        expect(initial).toHaveLength(3);
        const batch = initial[0].batch.id;
        for (const q of initial)
          expect(q.batch).toMatchObject({ id: batch, handoffNotes: 'first' });
        const buyer = () =>
          f.api
            .get('/api/v1/sourcing-requests/' + id + '/proposals')
            .set(f.buyer.auth)
            .expect(200);
        if (published)
          await f.api
            .post(f.vnPath(id) + '/proposals')
            .set(f.vn.auth)
            .send(
              await f.approve(id, {
                reviewed: true,
                options: [
                  {
                    quoteId: initial[0].id,
                    priceCny: '15',
                    exchangeRate: '3500',
                    terms: reviewedTerms,
                    notes: '',
                    specs: [],
                  },
                ],
              }),
            )
            .expect(201);
        const beforeAppend = (await vn()).body;
        expect(beforeAppend.filter((q: { sentToBuyer: boolean }) => q.sentToBuyer)).toHaveLength(
          published ? 1 : 0,
        );
        const visible = (await buyer()).body;
        expect(visible).toHaveLength(published ? 1 : 0);
        expect(JSON.stringify(visible)).not.toContain('handoffNotes');
        const next = {
          expectedVersion: read.version,
          cnResultNotes: 'second',
          sourcingChannelsUsed: ['1688'],
          options: [
            { ...offer(0), existingWarehouseSupplierId: supplierId, model: 'M4' },
            offer(5),
          ],
        };
        await send({ ...next, options: [{ ...next.options[0], model: 'm0' }] }).expect(409);
        await send({ ...next, options: Array.from({ length: 8 }, (_, i) => offer(i + 10)) }).expect(
          409,
        );
        await send(next).expect(200);
        await send(next).expect(409);
        const all = await history();
        expect(all).toHaveLength(5);
        expect(new Set(all.map((q) => q.warehouseSupplierId)).size).toBe(4);
        expect(new Set(all.map((q) => q.warehouseProductId)).size).toBe(1);
        for (const q of all) {
          expect(q.warehouseSupplier.supplierId).toBeNull();
          expect(q.quotedByUserId).toBe(f.cn.id);
          expect(q.sourceChannel).toBe('1688');
        }
        const after = (await vn()).body;
        expect(after).toHaveLength(5);
        expect(after).toEqual(expect.arrayContaining(beforeAppend));
        expect(after.filter((q: { batch: { id: string } }) => q.batch.id !== batch)).toHaveLength(
          2,
        );
        expect(await f.prisma.sourcingBatch.count({ where: { requestId: id, target: 'VN' } })).toBe(
          2,
        );
        const final = (await f.api.get(taskPath).set(f.cn.auth).expect(200)).body.task;
        expect((await buyer()).body).toEqual(visible);
        if (published) {
          const more = await f.approve(id, {
            reviewed: true,
            options: [
              {
                quoteId: after[4].id,
                priceCny: '16',
                exchangeRate: '3500',
                terms: reviewedTerms,
                notes: '',
                specs: [],
              },
            ],
          });
          const preview = await f.api
            .post(f.vnPath(id) + '/proposal-preview')
            .set(f.vn.auth)
            .send(more)
            .expect(200);
          expect(preview.body.options).toMatchObject([
            visible[0],
            { optionCode: '05', status: 'DRAFT' },
          ]);
          expect((await buyer()).body).toEqual(visible);
        }
        expect(final.intakeStatus).toBe(published ? 'PROPOSALS_PUBLISHED' : 'CN_QUOTED');
        expect(final.completedAt).toBeTruthy();
        expect(final.draft).toBeNull();
        // AT09: the original batch remains comparable even after the last drafts were sent.
        if (!published) {
          const target = initial[0].handoffRevision;
          const url = '/api/v1/staff/sourcing-thread/' + target.taskId + '/handoff';
          const ref = { revisionId: target.id, field: 'warrantyTerms' };
          await f.api
            .post(url)
            .set(f.vn.auth)
            .send({ ...ref, action: 'request', reason: 'Kiểm tra bảo hành' })
            .expect(201);
          const detail = (await f.api.get(taskPath).set(f.cn.auth).expect(200)).body.task;
          const pending = detail.submittedQuotes.find((q: { id: string }) => q.id === initial[0].id)
            .handoffRevision.pending;
          await f.api
            .post(url)
            .set(f.cn.auth)
            .send({
              ...ref,
              issueId: pending.id,
              action: 'confirm',
              value: '30 tháng',
              checked: ['terms'],
              reason: 'Đã xác nhận',
              confirmed: true,
            })
            .expect(201);
          const updated = (await vn()).body;
          expect(updated).toHaveLength(5);
          expect(
            updated.find(
              (q: { handoffRevision: { optionId: string } }) =>
                q.handoffRevision.optionId === target.optionId,
            ),
          ).toMatchObject({
            warrantyTerms: '30 tháng',
            handoffRevision: { version: 2, history: [{ before: '12 tháng', after: '30 tháng' }] },
          });
          expect((await history()).find((q) => q.id === initial[0].id)?.warrantyTerms).toBe(
            '12 tháng',
          );
        }
      } finally {
        await f.close();
      }
    },
  );
});
