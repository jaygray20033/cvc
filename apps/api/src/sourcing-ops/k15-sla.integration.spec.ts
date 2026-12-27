import { reviewedTerms } from './sourcing-integration-fixture';
import {
  createSourcingFixture,
  describeSourcingDb,
  fullChecklist,
} from './sourcing-integration-fixture';
import { VnIntakeService } from './vn-intake.service';

const hour = 3600000;
describeSourcingDb('K1.5 SLA', () => {
  it('preserves the first late publication when a reopened sheet sends additional options', async () => {
    const f = await createSourcingFixture();
    try {
      const id = await f.quote('12'),
        path = f.vnPath(id);
      const first = new Date(Date.now() - hour),
        due = new Date(first.getTime() - hour);
      // Seed an earlier customer delivery on a sheet back in CN_QUOTED for another round.
      await f.prisma.sourcingIntakeSheet.update({
        where: { requestId: id },
        data: { proposalsPublishedAt: first, slaDueAt: due },
      });
      const read = async () =>
        (await f.api.get(path).set(f.vn.auth).expect(200)).body.intakeSheet.sla;
      const expected = {
        completedAt: first.toISOString(),
        remainingMs: -hour,
        isBreached: true,
        isWarning: false,
      };
      expect(await read()).toMatchObject(expected);
      const [quote] = (
        await f.api
          .get(path + '/proposal-candidates')
          .set(f.vn.auth)
          .expect(200)
      ).body;
      await f.api
        .post(path + '/proposals')
        .set(f.vn.auth)
        .send(
          await f.approve(id, {
            reviewed: true,
            options: [
              {
                quoteId: quote.id,
                priceCny: '18',
                exchangeRate: '3500',
                terms: reviewedTerms,
                notes: 'Giao hàng theo mẫu',
                specs: [],
                mediaFileIds: [],
              },
            ],
          }),
        )
        .expect(201);
      expect(await read()).toMatchObject(expected);
      const saved = await f.prisma.sourcingIntakeSheet.findUniqueOrThrow({
        where: { requestId: id },
      });
      expect(saved.slaBreached).toBe(true);
      expect(saved.proposalsPublishedAt).toEqual(first);
    } finally {
      await f.close();
    }
  }, 45000);
  it('persists long and repeated waits, retains a breach and counts only server time', async () => {
    const f = await createSourcingFixture();
    try {
      const id = await f.createRequest(f.category.id, {
          preferredReplyChannels: ['ZALO', 'PHONE'],
        }),
        path = f.vnPath(id);
      const initial = (
        await f.api
          .post(path + '/claim')
          .set(f.vn.auth)
          .expect(200)
      ).body;
      const service = f.app.get(VnIntakeService);
      const actor = { role: 'sales', sub: f.vn.id, email: '', sid: '' };
      const due = Date.parse(initial.intakeSheet.sla.slaDueAt);
      expect(due - Date.parse(initial.customerOriginal.createdAt)).toBe(48 * hour);
      const contact = (at: number, pause: boolean) =>
        service.addContactLog(
          actor,
          id,
          {
            channel: 'ZALO',
            manualContactConfirmed: pause,
            summary: 'K15 technical specification',
            markWaitingCustomerInfo: pause,
            resumeInReview: !pause,
          },
          new Date(at),
        );
      const start = due + hour;
      await contact(start, true);
      const reload = (await f.api.get(path).set(f.vn.auth).expect(200)).body.intakeSheet;
      expect(reload.sla).toMatchObject({ isPaused: true, remainingMs: -hour, isBreached: true });
      await contact(start + 720 * hour, false);
      await contact(start + 721 * hour, true);
      await contact(start + 725 * hour, false);
      const detail = (await f.api.get(path).set(f.vn.auth).expect(200)).body.intakeSheet;
      expect(detail.sla).toMatchObject({
        isBreached: true,
        slaPausedTotalMs: 724 * hour,
        slaDueAt: new Date(due + 724 * hour).toISOString(),
      });
      const logs = await f.prisma.sourcingCustomerContactLog.findMany({
        where: { intakeSheetId: detail.id },
        orderBy: { contactedAt: 'asc' },
      });
      expect(logs.map((l) => l.slaAction)).toEqual(['PAUSE', 'RESUME', 'PAUSE', 'RESUME']);
      expect(new Set(logs.map((l) => l.sheetVersion?.getTime())).size).toBe(4);
    } finally {
      await f.close();
    }
  }, 45000);
  it('rejects stale, duplicate and invalid events, prevents bypass via save, preserves the deadline on dispatch', async () => {
    const f = await createSourcingFixture();
    try {
      const id = await f.createRequest(f.category.id, {
          preferredReplyChannels: ['ZALO', 'PHONE'],
        }),
        path = f.vnPath(id);
      const initial = (
        await f.api
          .post(path + '/claim')
          .set(f.vn.auth)
          .expect(200)
      ).body.intakeSheet;
      const post = (data: object) =>
        f.api
          .post(path + '/contact-logs')
          .set(f.vn.auth)
          .send({ channel: 'PHONE', summary: 'K15 customer response', ...data });
      const patch = (data: object) => f.api.patch(path).set(f.vn.auth).send(data);
      const pause = {
        manualContactConfirmed: true,
        expectedVersion: initial.version,
        markWaitingCustomerInfo: true,
      };
      await patch({ expectedVersion: initial.version, status: 'WAITING_CUSTOMER_INFO' }).expect(
        409,
      );
      await post({ ...pause, resumeInReview: true }).expect(422);
      const race = await Promise.all([post(pause), post(pause)]);
      expect(race.map((x) => x.status).sort()).toEqual([201, 409]);
      const waiting = race.find((x) => x.status === 201)!.body.intakeSheet;
      await patch({ expectedVersion: waiting.version, status: 'IN_REVIEW' }).expect(409);
      await post({
        resumeInReview: true,
        expectedVersion: waiting.version,
        replyAt: '2099-01-01T00:00:00.000Z',
      }).expect(422);
      const note = (await post({ expectedVersion: waiting.version }).expect(201)).body.intakeSheet;
      expect(note.sla.slaPausedAt).toBe(waiting.sla.slaPausedAt);
      const resume = {
        expectedVersion: note.version,
        resumeInReview: true,
        replyAt: waiting.sla.slaPausedAt,
      };
      const resumed = (await post(resume).expect(201)).body.intakeSheet;
      await post(resume).expect(409);
      expect(resumed.contactLogs).toHaveLength(3);
      expect(Date.parse(resumed.sla.slaDueAt)).toBe(
        Date.parse(initial.sla.slaDueAt) + resumed.sla.slaPausedTotalMs,
      );
      await patch({
        ...f.sheet,
        expectedVersion: resumed.version,
        checklistState: fullChecklist,
      }).expect(200);
      await f.api
        .post(path + '/dispatch-cn')
        .set(f.vn.auth)
        .send({ expectedVersion: await f.version(path, f.vn.auth) })
        .expect(200);
      const sheet = (await f.api.get(path).set(f.vn.auth).expect(200)).body.intakeSheet;
      expect(sheet.sla.slaDueAt).toBe(resumed.sla.slaDueAt);
      expect(sheet.sla.completedAt).toBeNull();
    } finally {
      await f.close();
    }
  }, 45000);
});
