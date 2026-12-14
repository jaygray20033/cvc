import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';

describeSourcingDb('H7 warehouse quotes and public data', () => {
  it('appends two CNY quotes, builds a Chinese re-quote and keeps cost and contacts private', async () => {
    const f = await createSourcingFixture();
    try {
      const first = await f.quote('13.24');
      // I2.2 requires explicit identity. A repeated company name alone is not a match.
      const existing = await f.prisma.warehouseQuoteHistory.findFirstOrThrow({
        where: { rfqId: first },
        select: { warehouseSupplierId: true },
      });
      const second = await f.quote('11.73', existing.warehouseSupplierId);
      const history = await f.prisma.warehouseQuoteHistory.findMany({
        where: { rfqId: { in: [first, second] } },
        orderBy: { quotedAt: 'asc' },
      });
      expect(history.map((row) => [row.rfqId, row.unitPriceCny.toString()])).toEqual([
        [first, '13.24'],
        [second, '11.73'],
      ]);
      expect(history[1].quotedAt.getTime()).toBeGreaterThan(history[0].quotedAt.getTime());
      expect(history[0].warehouseProductId).toBe(history[1].warehouseProductId);
      expect(history[0].warehouseSupplierId).toBe(history[1].warehouseSupplierId);
      const suppliers = await f.api
        .get('/api/v1/staff/cn-sourcing/suppliers')
        .query({ q: f.key })
        .set(f.cn.auth)
        .expect(200);
      expect(suppliers.body.items).toContainEqual(
        expect.objectContaining({
          id: history[1].warehouseSupplierId,
          supplierContactWechat: 'wx-' + f.key,
        }),
      );
      const product = await f.prisma.product.create({
        data: {
          categoryId: f.category.id,
          sku: 'H7-' + f.key,
          name: f.sheet.normalizedProductNameVi,
          costPriceCny: '54321.67',
          status: 'PUBLISHED',
          publishedAt: new Date(),
        },
      });
      const catalogue = await f.api
        .get('/api/v1/public/products/' + product.sku)
        .set(f.buyer.auth)
        .expect(200);
      expect(JSON.stringify(catalogue.body)).not.toMatch(/costPriceCny|54321\.67/);
      const warehouse = '/api/v1/staff/sourcing-warehouse';
      await f.api
        .get(warehouse + '/' + history[1].warehouseProductId)
        .set(f.buyer.auth)
        .expect(403);
      const requote = await f.api
        .post(warehouse + '/re-quote')
        .set(f.vn.auth)
        .send({
          productId: history[1].warehouseProductId,
          supplierIds: [history[1].warehouseSupplierId],
          quantity: 750,
        })
        .expect(200);
      expect(requote.body.targets[0].messageZh).toMatch(/功率.*200W/s);
      expect(requote.body.targets[0].messageZh).toContain('750');
      await f.api
        .post(f.vnPath(second) + '/proposals')
        .set(f.vn.auth)
        .send({
          options: [
            { quoteId: history[1].id, priceCny: '15', exchangeRate: '3500', notes: '', specs: [] },
          ],
        })
        .expect(201);
      const options = await f.api
        .get('/api/v1/sourcing-requests/' + second + '/proposals')
        .set(f.buyer.auth)
        .expect(200);
      const visible = JSON.stringify(options.body);
      expect(options.body).toHaveLength(1);
      expect(visible).not.toMatch(/13801057719|11\.73|contactWechat|contactPhone/);
      expect(visible).not.toContain('wx-' + f.key);
      expect(visible).not.toMatch(/sourceChannel|sourceNote|warehouseSupplierId|quotedByUserId/);
    } finally {
      await f.close();
    }
  }, 45_000);
});
