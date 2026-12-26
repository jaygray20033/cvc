import { Readable } from 'node:stream';

import { CN_EXCEL_MIMES } from '@cvc/shared';

import { S3Service } from '../common/storage/s3.service';
import { QueueService } from '../queue/queue.service';
import { buildReportXlsx } from '../reports/report-export';
import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';

describeSourcingDb('K5.6 internal factory response', () => {
  it('keeps the original workbook private, checks scan status and preserves the packaging exception', async () => {
    const f = await createSourcingFixture();
    try {
      const { taskPath, id } = await f.prepareQuote();
      const storage = f.app.get(S3Service);
      const bytes = buildReportXlsx({
        title: 'Quote',
        subtitle: '',
        tables: [{ name: 'LED', headers: ['CNY'], rows: [['4.50']] }],
      });
      const input = { purpose: 'cn_quote', mime: CN_EXCEL_MIMES[1], sizeBytes: bytes.length };
      const base = '/api/v1/files/';
      jest.spyOn(storage, 'presignPut').mockResolvedValue('http://storage.invalid/quote');
      jest
        .spyOn(storage, 'headObject')
        .mockResolvedValue({ exists: true, contentLength: bytes.length });
      jest.spyOn(storage, 'getObjectBytes').mockResolvedValue(bytes);
      await f.api
        .post(base + 'presign')
        .set(f.buyer.auth)
        .send(input)
        .expect(403);
      const upload = await f.api
        .post(base + 'presign')
        .set(f.cn.auth)
        .send(input)
        .expect(200);
      expect(upload.body.isPublic).toBe(false);
      const fileId = upload.body.fileId;
      // Keep the scan pending until the negative assertion, independently of worker speed.
      jest.spyOn(f.app.get(QueueService), 'enqueueIdempotent').mockResolvedValueOnce(undefined);
      await f.api
        .post(base + fileId + '/confirm')
        .set(f.cn.auth)
        .expect(200);
      const fulfillment = {
        sample: { available: true, details: '2 bóng mẫu' },
        sampleFeeCny: '0.00',
        packaging: {
          available: false,
          details: '100 cái/thùng',
          reason: 'Giới hạn kích thước',
          alternative: '50 cái/thùng × 200 thùng',
        },
        documents: { available: true, details: 'CO, CQ' },
        logo: true,
        oem: false,
      };
      const offer = {
        ...f.company(),
        ...f.pricing,
        legalNameZh: f.supplierName,
        sourceChannel: '1688',
        quantity: 10000,
        unitPriceCny: '4.50',
        product: f.product,
        fulfillment,
        warrantyTerms: '24 tháng',
        quoteAttachmentFileIds: [fileId],
      };
      const send = (patch: object) =>
        f.api
          .post(taskPath + '/submit-results')
          .set(f.cn.auth)
          .send({
            expectedVersion: f.versions.get(taskPath),
            sourcingChannelsUsed: ['1688'],
            options: [{ ...offer, ...patch }],
          });
      await send({
        fulfillment: { ...fulfillment, packaging: { ...fulfillment.packaging, alternative: ' ' } },
      }).expect(400);
      await send({ fulfillment: { ...fulfillment, sampleFeeCny: '-1' } }).expect(400);
      expect(
        (await f.prisma.fileObject.findUniqueOrThrow({ where: { id: fileId } })).scanStatus,
      ).toBe('PENDING');
      await send({}).expect(422);
      await f.prisma.fileObject.update({ where: { id: fileId }, data: { scanStatus: 'CLEAN' } });
      await send({ quoteAttachmentFileIds: [(await f.photo(f.vn.id)).id] }).expect(422);
      expect(await f.prisma.warehouseQuoteHistory.count({ where: { rfqId: id } })).toBe(0);
      const result = await send({}).expect(200);
      expect(result.body.task.submittedQuotes[0]).toMatchObject({
        fulfillment,
        warrantyTerms: '24 tháng',
      });
      const row = await f.prisma.warehouseQuoteHistory.findFirstOrThrow({
        where: { rfqId: id },
        include: { warehouseProduct: true },
      });
      expect(row).toMatchObject({ fulfillment, quoteAttachmentFileIds: [fileId] });
      expect(row.warehouseProduct.imageFileIds).toBeNull();
      const path = f.vnPath(id);
      expect(
        (
          await f.api
            .get(path + '/proposal-candidates')
            .set(f.vn.auth)
            .expect(200)
        ).body[0],
      ).toMatchObject({ fulfillment });
      const link = path + '/quotes/' + row.id + '/files/' + fileId;
      const ticket = await f.api.get(link).set(f.vn.auth).expect(200);
      expect(ticket.body).toMatchObject({ expiresIn: 300, mime: input.mime });
      await f.api.get(ticket.body.url).set(f.buyer.auth).expect(403);
      jest.spyOn(storage, 'getObjectStream').mockResolvedValueOnce(Readable.from([bytes]));
      await f.api
        .get(ticket.body.url)
        .set(f.vn.auth)
        .expect(200)
        .expect('Content-Disposition', 'attachment')
        .expect('Content-Type', input.mime);
      await f.api.get(link).set(f.buyer.auth).expect(403);
      await f.api
        .get(base + fileId + '/download')
        .set(f.buyer.auth)
        .expect(404);
    } finally {
      await f.close();
    }
  });
});
