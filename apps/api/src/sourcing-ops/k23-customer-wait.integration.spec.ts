import { MailService } from '../common/mail/mail.service';
import {
  createSourcingFixture,
  describeSourcingDb,
  fullChecklist,
} from './sourcing-integration-fixture';

describeSourcingDb('K2.3 customer contact', () => {
  it('pauses only on the requested channel, preserves the question across notes and publishes once', async () => {
    const f = await createSourcingFixture();
    try {
      const open = async (channels: string[]) => {
        const path = f.vnPath(
          await f.createRequest(f.category.id, { preferredReplyChannels: channels }),
        );
        await f.api
          .post(path + '/claim')
          .set(f.vn.auth)
          .expect(200);
        return path;
      };
      const summary = 'Xác nhận 3500 K?';
      const ask = async (path: string, channel: string, other: object = {}) =>
        f.api
          .post(path + '/contact-logs')
          .set(f.vn.auth)
          .send({
            expectedVersion: await f.version(path, f.vn.auth),
            channel,
            summary,
            markWaitingCustomerInfo: true,
            ...other,
          });
      expect((await ask(await open([]), 'PHONE', { manualContactConfirmed: true })).status).toBe(
        422,
      );
      const path = await open(['WEB_CHAT', 'EMAIL', 'ZALO']);
      await f.api
        .patch(path)
        .set(f.vn.auth)
        .send({
          ...f.sheet,
          checklistState: fullChecklist,
          expectedVersion: await f.version(path, f.vn.auth),
        })
        .expect(200);
      const before = await f.version(path, f.vn.auth);
      expect((await ask(path, 'PHONE', { manualContactConfirmed: true })).status).toBe(422);
      expect((await ask(path, 'ZALO')).status).toBe(422);
      expect((await ask(path, 'WEB_CHAT', { summary: '    ' })).status).toBe(400);
      expect((await ask(path, 'WEB_CHAT', { summary: '??' })).status).toBe(422);
      await f.prisma.notificationPreference.create({
        data: { userId: f.buyer.id, email: false, inApp: false },
      });
      for (const channel of ['EMAIL', 'WEB_CHAT'])
        expect((await ask(path, channel)).status).toBe(422);
      expect(await f.version(path, f.vn.auth)).toBe(before);
      await f.prisma.notificationPreference.update({
        where: { userId: f.buyer.id },
        data: { email: true, inApp: true },
      });
      const race = await Promise.all(
        [1, 2].map(() => ask(path, 'WEB_CHAT', { expectedVersion: before })),
      );
      expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
      const notifications = await f.prisma.notification.findMany({
        where: { userId: f.buyer.id, event: 'sourcing.customer_question' },
      });
      expect(notifications.map((n) => n.body)).toEqual([summary]);
      const note = await ask(path, 'WEB_CHAT', {
        markWaitingCustomerInfo: false,
        summary: 'Ghi chú nội bộ',
      });
      expect(note.body.intakeSheet.sla.isPaused).toBe(true);
      expect(
        note.body.intakeSheet.contactLogs.find(
          (row: { slaAction: string }) => row.slaAction === 'PAUSE',
        ).summary,
      ).toBe(summary);
      const dispatch = await f.api
        .post(path + '/dispatch-cn')
        .set(f.vn.auth)
        .send({ expectedVersion: note.body.intakeSheet.version });
      expect([409, 422]).toContain(dispatch.status);
      expect(
        (
          await ask(path, 'WEB_CHAT', {
            markWaitingCustomerInfo: false,
            resumeInReview: true,
            summary: '3500 K',
          })
        ).status,
      ).toBe(201);
      const mail = f.app.get(MailService);
      const send = jest
        .spyOn(mail, 'send')
        .mockRejectedValueOnce(new Error('queue offline'))
        .mockResolvedValueOnce({
          logId: 'test',
          status: 'QUEUED',
          deferred: false,
          scheduledFor: null,
        });
      const resumed = await f.version(path, f.vn.auth);
      expect((await ask(path, 'EMAIL')).status).toBe(422);
      expect(await f.version(path, f.vn.auth)).toBe(resumed);
      const second = await ask(path, 'EMAIL', { summary: 'Kích thước <50 cm?' });
      expect(second.status).toBe(201);
      expect(second.body.intakeSheet.contactLogs).toHaveLength(4);
      expect(send).toHaveBeenLastCalledWith(
        expect.objectContaining({
          to: f.privateContact.contactEmail,
          html: expect.stringContaining('&lt;50'),
        }),
        expect.anything(),
      );
      expect(
        await f.prisma.notification.count({
          where: { userId: f.buyer.id, event: 'sourcing.customer_question' },
        }),
      ).toBe(1);
      await expect(
        mail.processQueuedJob({
          requireCommittedLog: true,
          logId: 'absent',
          to: 'test@example.com',
          html: '',
          text: '',
          subject: '',
          category: 'OPTIONAL',
          mandatory: false,
          sensitive: false,
        }),
      ).rejects.toThrow('not committed');
    } finally {
      jest.restoreAllMocks();
      await f.close();
    }
  }, 60000);
});
