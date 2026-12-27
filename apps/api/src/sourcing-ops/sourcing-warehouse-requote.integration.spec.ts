import { reviewedTerms } from './sourcing-integration-fixture';
import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';

describeSourcingDb('H7 warehouse quotes and public data', () => {
  it('J5.4 dispatches by RFQ number, preserves requested quantities and isolates products and access rights', async () => {
    const f = await createSourcingFixture();
    try {
      const warehouse = '/api/v1/staff/sourcing-warehouse';
      const original = await f.quote('12.3456');
      const first = await f.prisma.warehouseQuoteHistory.findFirstOrThrow({
        where: { rfqId: original },
        include: { rfq: true },
      });
      const supplier = first.warehouseSupplierId;
      const productId = first.warehouseProductId;
      const other = await f.prepareQuote({
        normalizedProductNameVi: 'Quạt ' + f.key,
        normalizedProductNameZh: '风扇 ' + f.key,
        normalizedSpecs: [{ ...f.sheet.normalizedSpecs[0], valueVi: '75W', valueZh: '75W' }],
      });
      const send = (path: string, quantity: number, unitPriceCny: string, target = supplier) =>
        f.api
          .post(path + '/submit-results')
          .set(f.cn.auth)
          .send({
            expectedVersion: f.versions.get(path),
            sourcingChannelsUsed: [],
            options: [
              {
                sourceChannel: 'DIRECT_RECONTACT',
                existingWarehouseSupplierId: target,
                product: { ...f.product, values: [path === other.taskPath ? '75W' : '200W'] },
                quantity,
                ...f.pricing,
                unit: '个',
                unitPriceCny,
              },
            ],
          });
      await send(other.taskPath, 250, '23.4567').expect(200);
      const second = await f.prisma.warehouseQuoteHistory.findFirstOrThrow({
        where: { rfqId: other.id },
      });
      expect(second.warehouseProductId).not.toBe(productId);
      const ask = (requestId: string, auth = f.vn.auth, product = productId) =>
        f.api
          .post(warehouse + '/re-quote')
          .set(auth)
          .send({
            requestId,
            productId: product,
            supplierIds: [supplier],
            quantity: 750,
            dispatchToCn: true,
          });
      await ask(other.id).expect(400);
      await ask(original, (await f.user('sales', 'VN_INTAKE')).auth).expect(403);
      const sent = await ask(first.rfq!.requestNo).expect(200);
      await ask(first.rfq!.requestNo).expect(409);
      expect(sent.body.targets[0].messageZh).toContain('200W');
      expect(sent.body.targets[0].lastQuote.unitPriceCny).toBe('12.3456');
      const path = f.cnPath(sent.body.dispatchedTaskId);
      const queue = await f.api
        .get('/api/v1/staff/cn-sourcing')
        .query({ q: f.key })
        .set(f.cn.auth)
        .expect(200);
      expect(queue.body.items).toContainEqual(
        expect.objectContaining({
          id: sent.body.dispatchedTaskId,
          quantity: 750,
          unit: '个',
        }),
      );
      const accepted = await f.api
        .post(path + '/accept')
        .set(f.cn.auth)
        .expect(200);
      expect(accepted.body.task.requirement).toMatchObject({
        quantity: 750,
        unit: '个',
        quantityUndetermined: false,
      });
      expect(accepted.body.task.reQuoteSuppliers).toMatchObject([
        { id: supplier, account: 'external' },
      ]);
      expect(accepted.body.toolkit.internalWarehouseMatches).toMatchObject([
        { productId, quotes: [{ unitPriceCny: '12.3456' }] },
      ]);
      expect(JSON.stringify(accepted.body.toolkit.inquiryTemplate)).toContain('750');
      expect(accepted.text).not.toMatch(/75W|23\.4567/);
      f.versions.set(path, accepted.body.task.version);
      await send(path, 750, '10.1234', 'unselected').expect(422);
      await send(path, 750, '10.1234').expect(200);
      const history = await f.prisma.warehouseQuoteHistory.findMany({
        where: { warehouseSupplierId: supplier },
        orderBy: { quotedAt: 'asc' },
      });
      expect(
        history.map((q) => [q.warehouseProductId, q.rfqId, q.quantity, q.unitPriceCny.toString()]),
      ).toEqual([
        [productId, original, 200, '12.3456'],
        [second.warehouseProductId, other.id, 250, '23.4567'],
        [productId, original, 750, '10.1234'],
      ]);
      const repeatOther = await ask(other.id, f.vn.auth, second.warehouseProductId).expect(200);
      expect(repeatOther.body.targets[0].messageZh).toContain('75W');
      expect(repeatOther.body.targets[0].messageZh).not.toContain('200W');
      const directory = warehouse + '/suppliers';
      const lookup = '/api/v1/staff/cn-sourcing/suppliers';
      const profile = directory + '/' + supplier;
      for (const url of [directory, lookup]) {
        const list = (account: string) =>
          f.api.get(url).query({ q: f.key, account }).set(f.cn.auth).expect(200);
        expect((await list('linked')).body.items).toEqual([]);
        expect((await list('external')).body.items).toMatchObject([
          { id: supplier, account: 'external' },
        ]);
      }
      for (const [contacts, costs] of [
        [false, true],
        [true, false],
        [false, false],
      ] as const) {
        const rights = { contacts, costs, exportExcel: false };
        await f.prisma.warehouseAccess.upsert({
          where: { userId: f.cn.id },
          update: rights,
          create: { userId: f.cn.id, ...rights },
        });
        for (const url of [
          profile,
          warehouse + '/' + productId,
          path,
          lookup + '?id=' + supplier,
        ]) {
          const data = await f.api.get(url).set(f.cn.auth).expect(200);
          expect(data.text.includes('wx-' + f.key)).toBe(contacts);
          if (!contacts) expect(data.text).not.toContain('13801057719');
          if (!url.startsWith(lookup)) expect(data.text.includes('10.1234')).toBe(costs);
          if (!costs) expect(data.text).not.toContain('12.3456');
        }
        await f.api
          .get(profile + '/contacts')
          .set(f.cn.auth)
          .expect(contacts ? 200 : 403);
        await ask(original, f.cn.auth).expect(403);
        await f.api
          .get(warehouse + '/reports/export')
          .set(f.cn.auth)
          .expect(403);
      }
    } finally {
      await f.close();
    }
  }, 120000);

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
        .send(
          await f.approve(second, {
            reviewed: true,
            options: [
              {
                quoteId: history[1].id,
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
