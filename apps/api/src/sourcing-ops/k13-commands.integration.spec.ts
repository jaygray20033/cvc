import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeService } from '../realtime/realtime.service';
import {
  createSourcingFixture,
  describeSourcingDb,
  fullChecklist,
} from './sourcing-integration-fixture';

describeSourcingDb('K1.3 scoped commands', () => {
  it('rejects stale VN and CN tabs, rolls back failed notices, and commits one send and one claim', async () => {
    const f = await createSourcingFixture();
    try {
      const id = await f.createRequest(),
        path = f.vnPath(id);
      const peer = await f.user('sales', 'CN_SOURCING');
      const claim = await f.api
        .post(path + '/claim')
        .set(f.vn.auth)
        .expect(200);
      const patch = (name: string) =>
        f.api
          .patch(path)
          .set(f.vn.auth)
          .send({
            ...f.sheet,
            expectedVersion: claim.body.intakeSheet.version,
            normalizedProductNameVi: name,
            checklistState: fullChecklist,
          });
      await f.api.patch(path).set(f.vn.auth).send(f.sheet).expect(400);
      const edits = await Promise.all([patch('LED A'), patch('LED B')]);
      expect(edits.map((x) => x.status).sort()).toEqual([200, 409]);
      expect(edits.find((x) => x.status === 409)?.body.code).toBe('SOURCING_VERSION_CONFLICT');
      const expectedVersion = await f.version(path, f.vn.auth);
      const send = () =>
        f.api
          .post(path + '/dispatch-cn')
          .set(f.vn.auth)
          .send({ expectedVersion });
      const service = f.app.get(NotificationsService);
      const socket = jest.spyOn(f.app.get(RealtimeService), 'toUser');
      const failure = jest
        .spyOn(service, 'stage')
        .mockRejectedValueOnce(new Error('K13 injected notice failure'));
      await send().expect(500);
      failure.mockRestore();
      expect(socket.mock.calls.some(([, event]) => event === 'notification.new')).toBe(false);
      const where = { requestId: id };
      expect(await f.prisma.cnSourcingTask.count({ where })).toBe(0);
      expect(await f.prisma.sourcingBatch.count({ where })).toBe(0);
      expect(await f.prisma.sourcingRevision.count({ where })).toBe(0);
      const sends = await Promise.all([send(), send()]);
      expect(sends.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(await f.prisma.sourcingBatch.count({ where })).toBe(1);
      expect(await f.prisma.sourcingBatchMember.count({ where })).toBe(1);
      const task = f.cnPath(sends.find((r) => r.status === 200)?.body.dispatchedTask.id);
      const staff = [f.cn, peer];
      const race = await Promise.all(staff.map((a) => f.api.post(task + '/accept').set(a.auth)));
      expect(race.map((x) => x.status).sort()).toEqual([200, 409]);
      const winner = staff[race.findIndex((x) => x.status === 200)],
        loser = staff[race.findIndex((x) => x.status === 409)];
      await f.api.get(task).set(loser.auth).expect(403);
      await f.api
        .get(task + '/attachments/unknown/download')
        .set(loser.auth)
        .expect(403);
      await f.api
        .post(task + '/clarifications')
        .set(loser.auth)
        .send({ message: 'LED?' })
        .expect(403);
      expect(
        (await service.list(loser.id, 1, 20)).items.some(
          (x) => x.event === 'sourcing.cn_task_dispatched',
        ),
      ).toBe(false);
      expect(
        (await service.list(winner.id, 1, 20)).items.filter(
          (x) => x.event === 'sourcing.cn_task_dispatched',
        ),
      ).toHaveLength(1);
      const version = await f.version(task, winner.auth);
      const save = () =>
        f.api
          .patch(task + '/progress')
          .set(winner.auth)
          .send({ expectedVersion: version, cnResultNotes: 'LED' });
      await save().expect(200);
      await save().expect(409);
      await f.prisma.sourcingStaffProfile.update({
        where: { userId: winner.id },
        data: { cnTeamCodes: ['CN02'] },
      });
      await f.api.get(task).set(winner.auth).expect(403);
      expect(
        (await service.list(winner.id, 1, 20)).items.some(
          (x) => x.event === 'sourcing.cn_task_dispatched',
        ),
      ).toBe(false);
    } finally {
      jest.restoreAllMocks();
      await f.close();
    }
  });
  it('withdraws old VN access on reassignment and routes questions only to the current owner', async () => {
    const f = await createSourcingFixture();
    try {
      const { id, taskPath } = await f.prepareQuote();
      const path = f.vnPath(id),
        next = await f.user('sales', 'VN_INTAKE'),
        lead = await f.user('sales', 'VN_INTAKE_LEAD'),
        admin = await f.user('admin');
      const ask = () =>
        f.api
          .post(taskPath + '/clarifications')
          .set(f.cn.auth)
          .send({ message: 'IP65?' });
      const notices = f.app.get(NotificationsService);
      await ask().expect(201);
      const history = async (user: string) =>
        (await notices.list(user, 1, 20)).items.filter(
          (x) => x.event === 'sourcing.cn_clarification_asked',
        );
      expect(await history(f.vn.id)).toHaveLength(1);
      const assign = (auth: typeof lead.auth) =>
        f.api
          .post(path + '/assign')
          .set(auth)
          .send({ assigneeUserId: next.id });
      await assign(admin.auth).expect(403);
      await assign(lead.auth).expect(200);
      await f.api.get(path).set(f.vn.auth).expect(403);
      await f.api
        .get(path + '/attachments/unknown/download')
        .set(f.vn.auth)
        .expect(403);
      expect(await history(f.vn.id)).toHaveLength(0);
      const live = jest.spyOn(f.app.get(RealtimeService), 'toUser');
      await ask().expect(201);
      expect(
        live.mock.calls
          .filter(([, event]) => event === 'sourcing.clarification')
          .map(([user]) => user),
      ).toEqual([next.id]);
      expect(await history(next.id)).toHaveLength(1);
    } finally {
      jest.restoreAllMocks();
      await f.close();
    }
  });
});
