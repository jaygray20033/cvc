import { ConfigService } from '@nestjs/config';

import { RedisService } from '../redis/redis.service';
import {
  createSourcingFixture,
  describeSourcingDb,
} from '../sourcing-ops/sourcing-integration-fixture';

describeSourcingDb('I5.1 supplier submission → review → Vietnamese buyer', () => {
  it('only translates approved revisions, restores a failed job and retires old search results', async () => {
    const f = await createSourcingFixture((app) => {
      const config = app.get(ConfigService).getOrThrow<{ provider: string }>('catalogTranslate');
      jest.replaceProperty(config, 'provider', 'stub');
    });
    const db = f.prisma;
    let storeId: string | undefined;
    try {
      const vendor = await f.user('supplier');
      const admin = await f.user('admin');
      await db.userRole.create({ data: { userId: admin.id, role: 'admin_super' } });
      const company = await db.supplier.create({
        data: {
          name: f.supplierName,
          accounts: { create: { userId: vendor.id, isPrimary: true, status: 'ACTIVE' } },
        },
      });
      f.extraSupplierIds.push(company.id);
      const save = (description: string) =>
        f.api
          .put('/api/v1/supplier/store')
          .set(vendor.auth)
          .send({ name: 'Ningbo ' + f.key, description, acceptTerms: true })
          .expect(200);
      const submit = () =>
        f.api
          .post('/api/v1/supplier/store/submit')
          .set(vendor.auth)
          .send({ acceptTerms: true })
          .expect(200);
      const original = '专业制造，专业制造，专业制造，专业制造，专业制造。';
      const product = '不锈钢保温杯，保温保冷。不锈钢保温杯，保温保冷。';
      const initial = await save(original);
      storeId = initial.body.id;
      const slug: string = initial.body.slug;
      const read = () => f.api.get('/api/v1/public/stores/' + slug);
      const approve = () =>
        f.api
          .post('/api/v1/admin/stores/' + storeId + '/approve')
          .set(admin.auth)
          .send({
            verifiedBadge: true,
            checklist: {
              noDirectContact: true,
              noWatermarkOrCopy: true,
              authenticInfo: true,
              validCertificates: true,
            },
          })
          .expect(200);
      const search = async (q: string) => {
        const response = await f.api
          .get('/api/v1/public/stores')
          .query({ q, limit: 48 })
          .expect(200);
        return (response.body.items as { slug: string }[]).some((item) => item.slug === slug);
      };
      async function waitFor(status: string) {
        for (let n = 0; n < 100; n++) {
          const current = await db.catalogTranslation.findFirst({
            where: { storeId, path: 'description', retiredAt: null },
          });
          if (current?.status === status) return current;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        throw new Error('Expected translation status ' + status);
      }
      await submit();
      await read().expect(404);
      expect(await db.catalogTranslation.count({ where: { storeId } })).toBe(0);
      jest.spyOn(f.app.get(RedisService), 'reserveQuota').mockResolvedValueOnce(false);
      await approve();
      const failed = await waitFor('FAILED');
      expect((await read().expect(200)).body).toMatchObject({
        description: original,
        translation: { failed: true, vi: {} },
      });
      await f.api
        .post('/api/v1/admin/catalog-translations/' + failed.id + '/review')
        .set(admin.auth)
        .send({ kind: 'retry', updatedAt: failed.updatedAt })
        .expect(200);
      const translated = await waitFor('MACHINE');
      expect((await read().expect(200)).body.translation.vi.description).toContain(
        'Sản xuất chuyên nghiệp',
      );
      expect(await search('san xuat chuyen nghiep')).toBe(true);
      await save(product);
      await submit();
      expect((await read().expect(200)).body.description).toBe(original);
      expect(await db.catalogTranslation.count({ where: { storeId } })).toBe(1);
      await approve();
      const next = await waitFor('MACHINE');
      expect(next.version).toBe(translated.version + 1);
      expect((await read().expect(200)).body.translation.vi.description).toContain(
        'Bình giữ nhiệt inox',
      );
      expect(await search('san xuat chuyen nghiep')).toBe(false);
      expect(await search('binh giu nhiet inox')).toBe(true);
    } finally {
      jest.restoreAllMocks();
      if (storeId)
        await db.searchDocument.deleteMany({ where: { entityId: storeId, entityType: 'store' } });
      await f.close();
    }
  }, 60000);
});
