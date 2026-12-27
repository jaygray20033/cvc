import { materialDecision } from './buyer-materials';
import {
  createSourcingFixture,
  describeSourcingDb,
  reviewedTerms,
} from './sourcing-integration-fixture';
const checks = { contact: true, cost: true, source: true, identity: true, internal: true };
it('requires all five checks to share', () => {
  for (const field of Object.keys(checks))
    expect(
      materialDecision.safeParse({
        decision: 'SHARED',
        sequence: 0,
        checks: { ...checks, [field]: false },
      }).success,
    ).toBe(false);
});
describeSourcingDb('K6.3 materials', () => {
  it('scopes a complete inspection to the reviewer, handoff and decision version', async () => {
    const f = await createSourcingFixture();
    try {
      const id = await f.quote('12');
      const base = f.vnPath(id);
      const [row] = (
        await f.api
          .get(base + '/proposal-candidates')
          .set(f.vn.auth)
          .expect(200)
      ).body;
      const fileId = f.product.files[0].id;
      expect(row.reviewFiles).toEqual([
        { id: fileId, group: 'photo', sequence: 0, decision: 'PENDING' },
      ]);
      const path = base + '/quotes/' + row.id + '/materials/' + fileId;
      const sibling = await f.user('sales', 'VN_INTAKE');
      const lead = await f.user('sales', 'VN_INTAKE_LEAD');
      await f.api
        .get(path + '/download')
        .set(sibling.auth)
        .expect(403);
      const decide = (body: object, auth = f.vn.auth) =>
        f.api
          .post(path + '/review')
          .set(auth)
          .send(body);
      const share = { decision: 'SHARED', checks, sequence: 0 };
      await decide(share).expect(403);
      await decide({ ...share, proof: await f.inspect(path, 124) }).expect(403);
      const proof = await f.inspect(path, 125);
      await decide({ ...share, proof }, lead.auth).expect(403);
      await decide({ ...share, proof }).expect(200);
      await decide({ ...share, proof }).expect(409);
      await decide({ decision: 'INTERNAL', sequence: 1 }, lead.auth).expect(200);
      const publish = () =>
        f.api
          .post(base + '/proposals')
          .set(f.vn.auth)
          .send({
            reviewed: true,
            options: [
              {
                quoteId: row.id,
                priceCny: '16',
                exchangeRate: '3500',
                terms: reviewedTerms,
                notes: '',
                specs: [],
                mediaFileIds: [fileId],
              },
            ],
          });
      await publish().expect(422);
      await decide({ decision: 'PENDING', sequence: 2 }).expect(200);
      await decide({ ...share, sequence: 3, proof }).expect(403);
      await decide({ ...share, sequence: 3, proof: await f.inspect(path, 125) }).expect(200);
      const confirmed = await f.approve(id, {
        options: [
          {
            quoteId: row.id,
            priceCny: '16',
            exchangeRate: '3500',
            terms: reviewedTerms,
            notes: '',
            specs: [],
            mediaFileIds: [fileId],
          },
        ],
      });
      await f.api
        .post(f.vnPath(id) + '/proposals')
        .set(f.vn.auth)
        .send({ ...confirmed, reviewed: true })
        .expect(201);
      const buyer = '/api/v1/sourcing-requests/' + id + '/proposals';
      const list = async () => (await f.api.get(buyer).set(f.buyer.auth).expect(200)).body[0];
      // A published flag alone cannot add an option to a versioned board.
      await f.prisma.sourcingOptionProposal.create({
        data: {
          requestId: id,
          optionCode: '99',
          optionLabel: 'Outside board',
          status: 'PUBLISHED',
          publishedAt: new Date(),
          displayUnitPriceVnd: '1',
          anonymizedSupplierSummary: {},
          mediaFileIds: [fileId],
        },
      });
      await f.prisma.sourcingBatch.create({
        data: {
          requestId: id,
          target: 'BUYER',
          boardVersion: 2,
          revision: 100,
          createdById: f.vn.id,
        },
      });
      expect((await f.api.get(buyer).set(f.buyer.auth).expect(200)).body).toHaveLength(1);
      const proposal = await list();
      expect(proposal.mediaFileIds).toEqual([fileId]);
      const download = buyer + '/' + proposal.id + '/files/' + fileId;
      const ticket = (await f.api.get(download).set(f.buyer.auth).expect(200)).body;
      expect(ticket.expiresIn).toBeLessThanOrEqual(300);
      await f.prisma.fileObject.update({ where: { id: fileId }, data: { scanStatus: 'PENDING' } });
      expect((await list()).mediaFileIds).toEqual([]);
      await f.api.get(download).set(f.buyer.auth).expect(404);
      await f.api.get(ticket.url).set(f.buyer.auth).expect(404);
    } finally {
      await f.close();
    }
  });
});
