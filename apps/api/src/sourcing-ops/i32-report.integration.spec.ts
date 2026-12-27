import ExcelJS from 'exceljs';

import { reviewedTerms } from './sourcing-integration-fixture';
import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';

describeSourcingDb('I3.2 warehouse reports', () => {
  it('counts unique RFQs by the source of the selected quote and protects costs', async () => {
    const f = await createSourcingFixture();
    try {
      const id = await f.quote('12.3456');
      const quote = await f.prisma.warehouseQuoteHistory.findFirstOrThrow({ where: { rfqId: id } });
      const day = '2038-02-14';
      const when = new Date(day + 'T02:00:00Z');
      const stamp = new Date(day + 'T01:00:00Z');
      await f.prisma.warehouseSupplier.update({
        where: { id: quote.warehouseSupplierId },
        data: { createdAt: stamp },
      });
      await f.prisma.warehouseQuoteHistory.update({
        where: { id: quote.id },
        data: { quotedAt: when },
      });
      for (const sourceChannel of ['1688', 'ALIBABA']) {
        await f.prisma.warehouseQuoteHistory.create({
          data: {
            warehouseSupplierId: quote.warehouseSupplierId,
            warehouseProductId: quote.warehouseProductId,
            rfqId: id,
            quotedAt: new Date(day + (sourceChannel === '1688' ? 'T03:00:00Z' : 'T04:00:00Z')),
            unit: quote.unit,
            quantity: quote.quantity,
            incoterms: quote.incoterms,
            taxIncluded: quote.taxIncluded,
            unitPriceCny: '11.1111',
            sourceChannel,
            quotedByUserId: f.cn.id,
          },
        });
      }
      await f.api
        .post(f.vnPath(id) + '/proposals')
        .set(f.vn.auth)
        .send(
          await f.approve(id, {
            reviewed: true,
            options: [
              {
                quoteId: quote.id,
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
      const buyer = '/api/v1/sourcing-requests/' + id + '/proposals';
      const options = await f.api.get(buyer).set(f.buyer.auth).expect(200);
      await f.api
        .post(buyer + '/' + options.body[0].id + '/select')
        .set(f.buyer.auth)
        .send({ boardVersion: options.body[0].boardVersion })
        .expect(200);
      const url = '/api/v1/staff/sourcing-warehouse/reports/summary';
      const range = { from: day, to: day };
      await f.api.get(url).query(range).set(f.buyer.auth).expect(403);
      await f.api
        .get(url)
        .query({ ...range, to: '2037-01-01' })
        .set(f.vn.auth)
        .expect(400);
      const report = await f.api.get(url).query(range).set(f.vn.auth).expect(200);
      expect(report.body.total).toMatchObject({
        suppliers: 1,
        linked: 0,
        external: 1,
        buyers: 1,
        added: 1,
        quotes: 3,
        requests: 1,
        won: 1,
        rate: 100,
      });
      expect(report.body.groups).toMatchObject([
        { key: '1688', added: 1, quotes: 2, requests: 1, won: 1 },
        { key: 'ALIBABA', added: 0, quotes: 1, requests: 1, won: 0 },
      ]);
      expect(report.body.prices).toMatchObject([{ change: '-1.2345' }]);
      expect(report.body.movement).toEqual({ down: 1, up: 0, flat: 0 });
      expect(report.body.demand.requests).toBe(0);
      expect(report.headers['cache-control']).toContain('no-store');
      await f.prisma.warehouseAccess.create({
        data: { userId: f.cn.id, contacts: true, costs: false, exportExcel: false },
      });
      for (const group of ['staff', 'category', 'month']) {
        const masked = await f.api
          .get(url)
          .query({ ...range, group })
          .set(f.cn.auth)
          .expect(200);
        expect(masked.body.groups).toHaveLength(1);
        expect(masked.body.prices).toEqual([]);
        expect(masked.body).not.toHaveProperty('movement');
        expect(masked.body.total).not.toHaveProperty('low');
        expect(JSON.stringify(masked.body)).not.toContain('12.3456');
      }
      const download = url.replace('/summary', '/export');
      await f.api.get(download).query(range).set(f.buyer.auth).expect(403);
      await f.api.get(download).query(range).set(f.vn.auth).expect(403);
      const admin = await f.user('admin');
      await f.prisma.userRole.create({ data: { userId: admin.id, role: 'admin_super' } });
      for (const costs of [false, true]) {
        await f.prisma.warehouseAccess.update({
          where: { userId: f.cn.id },
          data: { costs, exportExcel: true },
        });
        const file = await f.api
          .get(download)
          .query(range)
          .set(f.cn.auth)
          .buffer(true)
          .parse((res, cb) => {
            const parts: Buffer[] = [];
            res.on('data', (chunk) => parts.push(Buffer.from(chunk)));
            res.on('end', () => cb(null, Buffer.concat(parts)));
          })
          .expect(200);
        const book = new ExcelJS.Workbook();
        await book.xlsx.load(file.body);
        const sheet = book.worksheets[0]!;
        expect(sheet.getCell('G3').value).toBe(1);
        if (costs) expect(sheet.getCell('I3').value).toBe('12.3456');
        expect(book.worksheets).toHaveLength(costs ? 5 : 4);
        expect(book.worksheets[1]!.getCell('A3').value).toBe(1);
        expect(book.worksheets[1]!.getCell('C3').value).toBe(1);
        const all = JSON.stringify(book.worksheets.map((s) => s.getSheetValues()));
        expect(all.includes('CNY')).toBe(costs);
        expect(all.includes('12.3456')).toBe(costs);
        expect(all).not.toContain(f.buyer.id);
        expect(all).not.toContain(f.privateContact.contactEmail);
        expect(all).not.toContain('wx-' + f.key);
        expect(all).not.toContain(f.supplierName);
        expect(all.includes('11.1111')).toBe(costs);
      }
      await f.api.get(download).query(range).set(admin.auth).expect(200);
      expect(
        await f.prisma.auditLog.count({
          where: { actorId: f.cn.id, action: 'warehouse.report.export' },
        }),
      ).toBe(2);
    } finally {
      await f.close();
    }
  }, 60000);

  it('J6.2 includes unmet demand and unquoted suppliers, grouping workload separately from quote wins', async () => {
    const f = await createSourcingFixture();
    const db = f.prisma;
    try {
      const day = '2039-03-21';
      const at = new Date(day + 'T01:00:00Z');
      const id = await f.quote('10.0001');
      const other = await f.createRequest();
      const pending = await f.prepareQuote();
      const deleted = await f.createRequest();
      await db.sourcingRequest.updateMany({
        where: { id: { in: [id, other, pending.id, deleted] } },
        data: { createdAt: at },
      });
      await db.sourcingRequest.update({ where: { id: deleted }, data: { deletedAt: at } });
      // Initial intake copies the submitted category. Keep the confirmed one on
      // the first RFQ, but leave the unquoted request genuinely unclassified.
      await db.sourcingRequest.updateMany({
        where: { id: { in: [id, other] } },
        data: { categoryId: null },
      });
      await db.sourcingIntakeSheet.update({
        where: { requestId: other },
        data: { confirmedCategoryId: null },
      });
      const task = await db.cnSourcingTask.findFirstOrThrow({ where: { requestId: id } });
      await db.cnSourcingTask.update({
        where: { id: task.id },
        data: { dispatchedAt: at, completedAt: at },
      });
      await db.sourcingIntakeSheet.update({ where: { requestId: id }, data: { slaDueAt: at } });
      await db.cnSourcingTask.updateMany({
        where: { requestId: pending.id },
        data: { teamCode: 'CN12', dispatchedAt: at },
      });
      const quote = await db.warehouseQuoteHistory.findFirstOrThrow({ where: { rfqId: id } });
      await db.warehouseQuoteHistory.update({ where: { id: quote.id }, data: { quotedAt: at } });
      const registered = await f.registeredSupplier();
      const name = f.supplierName + ' registered';
      f.supplierNames.push(name);
      await db.warehouseSupplier.create({
        data: { legalNameZh: name, supplierId: registered.supplierId, createdAt: at },
      });
      for (const [rfqId, cnTaskId, price] of [
        [id, task.id, '10.0002'],
        [pending.id, null, '11.00'],
      ] as const) {
        await db.warehouseQuoteHistory.create({
          data: {
            warehouseSupplierId: quote.warehouseSupplierId,
            warehouseProductId: quote.warehouseProductId,
            rfqId,
            cnTaskId,
            quotedAt: new Date(day + 'T12:00:00Z'),
            quantity: rfqId === id ? quote.quantity : 900,
            unit: quote.unit,
            incoterms: quote.incoterms,
            taxIncluded: quote.taxIncluded,
            unitPriceCny: price,
            sourceChannel: 'DIRECT_RECONTACT',
          },
        });
      }
      const path = '/api/v1/staff/sourcing-warehouse/reports/summary';
      const report = async (group: string) =>
        (await f.api.get(path).query({ from: day, to: day, group }).set(f.vn.auth).expect(200))
          .body;
      const byTeam = await report('team');
      expect(byTeam.demand).toEqual({
        requests: 3,
        buyers: 1,
        categories: [
          { label: f.category.name, requests: 2, buyers: 1 },
          { label: null, requests: 1, buyers: 1 },
        ],
      });
      expect(byTeam.newSuppliers).toEqual({ created: 1, linked: 1, external: 0 });
      expect(byTeam.total).toMatchObject({
        requests: 2,
        quotes: 3,
        external: 1,
        linked: 0,
        buyers: 1,
        added: 0,
      });
      expect(byTeam.groups).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ key: 'CN01', quotes: 2, requests: 1 }),
          expect.objectContaining({ key: 'UNKNOWN', quotes: 1, requests: 1 }),
        ]),
      );
      expect(byTeam.teams).toEqual([
        { team: 'CN01', assigned: 1, accepted: 1, completed: 1, onTime: 1 },
        { team: 'CN12', assigned: 1, accepted: 1, completed: 0, onTime: 0 },
      ]);
      expect(byTeam.movement).toEqual({ up: 1, down: 0, flat: 0 });
      expect(byTeam.prices).toMatchObject([{ change: '0.0001' }]);
      const bySource = await report('source');
      expect(bySource.groups).toMatchObject([
        { key: '1688', requests: 1 },
        { key: 'DIRECT_RECONTACT', requests: 2, buyers: 1 },
      ]);
      expect(JSON.stringify(bySource)).not.toContain(f.buyer.id);
      await db.warehouseSupplier.update({
        where: { id: quote.warehouseSupplierId },
        data: { supplierId: (await f.registeredSupplier()).supplierId },
      });
      expect((await report('month')).total).toMatchObject({ linked: 1, external: 0 });
    } finally {
      await f.close();
    }
  }, 120000);
});
