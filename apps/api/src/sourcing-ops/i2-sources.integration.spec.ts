import { CN_SOURCING_CHANNELS } from '@cvc/shared';

import { reviewedTerms } from './sourcing-integration-fixture';
import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';

describeSourcingDb('I2.1 internal supplier discovery', () => {
  it('J5.2 separates a direct recontact from both TTH and the original discovery source', async () => {
    const f = await createSourcingFixture();
    try {
      const first = await f.quote('12.50');
      const original = await f.prisma.warehouseQuoteHistory.findFirstOrThrow({
        where: { rfqId: first },
      });
      const id = original.warehouseSupplierId;
      const search = (account: string) =>
        f.api
          .get('/api/v1/staff/cn-sourcing/suppliers')
          .query({ q: f.key, account })
          .set(f.cn.auth)
          .expect(200);
      const external = await search('external');
      expect(external.body.items).toMatchObject([
        {
          id,
          account: 'external',
          canUseInternal: false,
          firstSourceChannel: '1688',
          supplierContactWechat: 'wx-' + f.key,
        },
      ]);
      expect((await search('linked')).body.items).toHaveLength(0);
      const next = await f.prepareQuote();
      const submit = (path: string, sourceChannel: string, channels: string[], existing = true) =>
        f.api
          .post(path + '/submit-results')
          .set(f.cn.auth)
          .send({
            expectedVersion: f.versions.get(path),
            sourcingChannelsUsed: channels,
            options: [
              {
                sourceChannel,
                quantity: 250,
                product: f.product,
                ...f.pricing,
                unitPriceCny: '15',
                sourceNote: 'private-contact',
                ...(existing
                  ? { existingWarehouseSupplierId: id }
                  : { legalNameZh: f.supplierName }),
              },
            ],
          });
      await submit(next.taskPath, 'INTERNAL_DB', ['INTERNAL_DB']).expect(422);
      await submit(next.taskPath, 'DIRECT_RECONTACT', ['DIRECT_RECONTACT']).expect(400);
      await submit(next.taskPath, 'DIRECT_RECONTACT', [], false).expect(400);
      await submit(next.taskPath, '1688', []).expect(400);
      const direct = await submit(next.taskPath, 'DIRECT_RECONTACT', []).expect(200);
      expect(direct.body.task.sourcingChannelsUsed).toEqual([]);
      expect(direct.body.task.submittedQuotes).toMatchObject([
        {
          sourceChannel: 'DIRECT_RECONTACT',
          supplier: { account: 'external', firstSourceChannel: '1688' },
        },
      ]);
      const history = await f.prisma.warehouseQuoteHistory.findFirstOrThrow({
        where: { rfqId: next.id },
        include: { warehouseSupplier: true },
      });
      expect(history.warehouseSupplier).toMatchObject({
        id,
        firstSourceChannel: '1688',
        supplierId: null,
      });
      const day = '2039-03-12';
      const previous = await f.prisma.warehouseQuoteHistory.count({
        where: { sourceChannel: 'DIRECT_RECONTACT', quotedAt: new Date(day + 'T10:00:00Z') },
      });
      await f.prisma.warehouseQuoteHistory.update({
        where: { id: history.id },
        data: { quotedAt: new Date(day + 'T10:00:00Z') },
      });
      const report = await f.api
        .get('/api/v1/staff/sourcing-warehouse/reports/summary')
        .set(f.vn.auth)
        .query({ from: day, to: day, group: 'source' })
        .expect(200);
      expect(report.body.groups).toMatchObject([
        { key: 'DIRECT_RECONTACT', quotes: previous + 1, added: 0 },
      ]);
      const third = await f.prepareQuote();
      const linked = await f.registeredSupplier();
      await f.prisma.warehouseSupplier.update({
        where: { id },
        data: { supplierId: linked.supplierId },
      });
      expect((await search('external')).body.items).toHaveLength(0);
      const found = await search('linked');
      expect(found.body.items).toMatchObject([
        { account: 'linked', canUseInternal: true, firstSourceChannel: '1688' },
      ]);
      expect(found.text).not.toMatch(/emailVerifiedAt|userRoles|accounts|_count/);
      await submit(third.taskPath, 'DIRECT_RECONTACT', []).expect(422);
      const account = { userId: linked.userId };
      await f.prisma.supplierAccount.update({ where: account, data: { status: 'SUSPENDED' } });
      expect((await search('linked')).body.items[0].canUseInternal).toBe(false);
      await submit(third.taskPath, 'INTERNAL_DB', ['INTERNAL_DB']).expect(422);
      await f.prisma.supplierAccount.update({ where: account, data: { status: 'ACTIVE' } });
      await f.prisma.user.update({ where: { id: linked.userId }, data: { emailVerifiedAt: null } });
      await submit(third.taskPath, 'INTERNAL_DB', ['INTERNAL_DB']).expect(422);
      await f.prisma.user.update({
        where: { id: linked.userId },
        data: { emailVerifiedAt: new Date() },
      });
      await submit(third.taskPath, 'INTERNAL_DB', ['INTERNAL_DB']).expect(200);
      expect(
        await f.prisma.warehouseQuoteHistory.count({ where: { warehouseSupplierId: id } }),
      ).toBe(3);
      expect(
        (await f.prisma.warehouseSupplier.findUniqueOrThrow({ where: { id } })).firstSourceChannel,
      ).toBe('1688');
      await f.prisma.warehouseAccess.create({
        data: { userId: f.cn.id, contacts: false, costs: false, exportExcel: false },
      });
      const hidden = await search('linked');
      expect(hidden.body.items[0].supplierContactWechat).toBeNull();
      const masked = await f.api.get(third.taskPath).set(f.cn.auth).expect(200);
      expect(masked.text).not.toContain('wx-' + f.key);
      expect(masked.text).not.toContain('13801057719');
    } finally {
      await f.close();
    }
  }, 90000);

  it('J5.1 keeps checked channels separate from the actual sources and private notes', async () => {
    const f = await createSourcingFixture();
    try {
      const { id, taskPath } = await f.prepareQuote();
      const checked = ['1688', 'ALIBABA', 'OTHER_B2B', 'FAIR_WECHAT'];
      const sourced = ['1688', 'FAIR_WECHAT'];
      const options = sourced.map((sourceChannel, index) => {
        const legalNameZh = f.supplierName + '-' + index;
        f.supplierNames.push(legalNameZh);
        return {
          ...f.company(index),
          legalNameZh,
          quantity: 200,
          product: f.product,
          ...f.pricing,
          unitPriceCny: '12.05',
          sourceChannel,
          sourceNote: 'private-discovery-' + sourceChannel,
        };
      });
      const draft = await f.api
        .patch(taskPath + '/progress')
        .set(f.cn.auth)
        .send({
          expectedVersion: await f.version(taskPath, f.cn.auth),
          sourcingChannelsUsed: [...checked, '1688'],
        })
        .expect(200);
      expect(draft.body.task.sourcingChannelsUsed).toEqual(checked);
      f.versions.set(taskPath, await f.version(taskPath, f.cn.auth));
      const submit = (second: object) =>
        f.api
          .post(taskPath + '/submit-results')
          .set(f.cn.auth)
          .send({
            expectedVersion: f.versions.get(taskPath),
            sourcingChannelsUsed: [...checked, '1688'],
            cnResultNotes: 'private-search-summary',
            options: [options[0], second],
          });
      await submit({ ...options[1], sourceChannel: undefined }).expect(400);
      await submit({ ...options[1], sourceChannel: sourced }).expect(400);
      await submit({ ...options[1], sourceChannel: 'INDUSTRIAL_CLUSTER' }).expect(400);
      await submit({ ...options[1], sourceNote: 'a'.repeat(301) }).expect(400);
      expect(await f.prisma.warehouseQuoteHistory.count({ where: { rfqId: id } })).toBe(0);
      const submitted = await submit(options[1]).expect(200);
      expect(submitted.body.task.sourcingChannelsUsed).toEqual(checked);
      const quotes = await f.prisma.warehouseQuoteHistory.findMany({ where: { rfqId: id } });
      expect(quotes).toHaveLength(2);
      for (const { sourceChannel, sourceNote } of options)
        expect(quotes).toContainEqual(expect.objectContaining({ sourceChannel, sourceNote }));
      await f.api.get(taskPath).set(f.buyer.auth).expect(403);
      await f.api
        .post(f.vnPath(id) + '/proposals')
        .set(f.vn.auth)
        .send(
          await f.approve(id, {
            reviewed: true,
            options: quotes.map((quote) => ({
              quoteId: quote.id,
              priceCny: '15',
              exchangeRate: '3500',
              terms: reviewedTerms,
              notes: '',
              specs: [],
            })),
          }),
        )
        .expect(201);
      const buyerPath = '/api/v1/sourcing-requests/' + id;
      for (const path of [buyerPath, buyerPath + '/proposals', '/api/v1/notifications']) {
        const visible = await f.api.get(path).set(f.buyer.auth).expect(200);
        if (path.endsWith('/proposals')) expect(visible.body).toHaveLength(2);
        expect(visible.text).not.toMatch(
          /sourceChannel|sourceNote|firstSourceChannel|sourcingChannelsUsed|cnResultNotes|private-discovery-|private-search-summary|source1688Url|FAIR_WECHAT|OTHER_B2B/,
        );
      }
    } finally {
      await f.close();
    }
  }, 60000);

  it('requires explicit sources and keeps each channel, note and author on the right quote', async () => {
    const f = await createSourcingFixture();
    try {
      const { id, taskPath } = await f.prepareQuote();
      const basic = {
        ...f.company(),
        legalNameZh: f.supplierName,
        quantity: 200,
        product: f.product,
        ...f.pricing,
        unitPriceCny: '22.00',
      };
      const submit = (options: object[], sourcingChannelsUsed: readonly string[] = ['1688']) =>
        f.api
          .post(taskPath + '/submit-results')
          .set(f.cn.auth)
          .send({ expectedVersion: f.versions.get(taskPath), options, sourcingChannelsUsed });
      await submit([basic]).expect(400);
      await submit([{ ...basic, sourceChannel: 'UNKNOWN' }]).expect(400);
      await submit([{ ...basic, sourceChannel: 'ALIBABA' }]).expect(400);
      await submit([{ ...basic, sourceChannel: 'INTERNAL_DB' }], ['INTERNAL_DB']).expect(400);
      await submit([
        { ...basic, sourceChannel: '1688', quoteAttachmentFileIds: ['not-owned'] },
      ]).expect(422);
      expect(await f.prisma.warehouseQuoteHistory.count({ where: { rfqId: id } })).toBe(0);
      const existing = await f.prisma.warehouseSupplier.create({
        data: {
          ...f.company(),
          legalNameZh: f.supplierName,
          supplierId: (await f.registeredSupplier()).supplierId,
        },
      });
      const options = CN_SOURCING_CHANNELS.map((sourceChannel, i) => {
        const legalNameZh = f.supplierName + '-' + sourceChannel;
        if (sourceChannel !== 'INTERNAL_DB') f.supplierNames.push(legalNameZh);
        return {
          ...basic,
          ...f.company(i),
          sourceChannel,
          sourceNote: 'internal-' + sourceChannel,
          ...(sourceChannel === 'INTERNAL_DB'
            ? { existingWarehouseSupplierId: existing.id, legalNameZh: undefined }
            : { legalNameZh }),
        };
      });
      await submit(options, CN_SOURCING_CHANNELS).expect(200);
      const path = f.vnPath(id) + '/proposal-candidates';
      await f.api.get(path).set(f.buyer.auth).expect(403);
      await f.api.get(path).set(f.cn.auth).expect(403);
      const response = await f.api.get(path).set(f.vn.auth).expect(200);
      expect(response.body).toHaveLength(6);
      for (const option of options) {
        expect(response.body).toContainEqual(
          expect.objectContaining({
            sourceChannel: option.sourceChannel,
            sourceNote: option.sourceNote,
            quotedByUserId: f.cn.id,
            quotedAt: expect.any(String),
            cnTaskId: taskPath.split('/').pop(),
            warehouseSupplier: { legalNameZh: option.legalNameZh ?? f.supplierName },
          }),
        );
      }
    } finally {
      await f.close();
    }
  }, 60000);
});
