import ExcelJS from 'exceljs';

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
        .send({
          reviewed: true,
          options: [
            { quoteId: quote.id, priceCny: '15', exchangeRate: '3500', notes: '', specs: [] },
          ],
        })
        .expect(201);
      const buyer = '/api/v1/sourcing-requests/' + id + '/proposals';
      const options = await f.api.get(buyer).set(f.buyer.auth).expect(200);
      await f.api
        .post(buyer + '/' + options.body[0].id + '/select')
        .set(f.buyer.auth)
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
        expect(sheet.getCell('I3').value).toBe(costs ? '12.3456' : null);
        const all = JSON.stringify(sheet.getSheetValues());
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
});
