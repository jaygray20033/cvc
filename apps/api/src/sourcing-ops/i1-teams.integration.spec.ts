import { CN_SOURCING_TEAMS } from '@cvc/shared';
import { PrismaClient } from '@prisma/client';

import {
  createSourcingFixture,
  describeSourcingDb,
  fullChecklist,
} from './sourcing-integration-fixture';

describeSourcingDb('I1.1 team registry', () => {
  it('routes new team codes, rejects outsiders and keeps history after pause', async () => {
    const f = await createSourcingFixture();
    const code = 'CN' + (100000 + (Number.parseInt(f.key.slice(0, 5), 16) % 900000));
    const team = await f.prisma.cnSourcingTeam.create({
      data: { code, nameVi: f.key, nameZh: f.key, nameEn: f.key },
    });
    try {
      const member = await f.user('sales', 'CN_SOURCING');
      await f.prisma.sourcingStaffProfile.update({
        where: { userId: member.id },
        data: { cnTeamCodes: [code] },
      });
      async function prepare() {
        const path = f.vnPath(await f.createRequest());
        await f.api
          .post(path + '/claim')
          .set(f.vn.auth)
          .expect(200);
        await f.api
          .patch(path)
          .set(f.vn.auth)
          .send({ ...f.sheet, targetCnTeamCode: code, checklistState: fullChecklist })
          .expect(200);
        return path + '/dispatch-cn';
      }
      const dispatched = await f.api
        .post(await prepare())
        .set(f.vn.auth)
        .send({})
        .expect(200);
      const path = f.cnPath(dispatched.body.dispatchedTask.id);
      await f.api.get(path).set(f.cn.auth).expect(403);
      const pending = await prepare();
      await f.prisma.cnSourcingTeam.update({ where: { code }, data: { isActive: false } });
      await f.api.post(pending).set(f.vn.auth).send({}).expect(422);
      await f.api.get(path).set(member.auth).expect(200);
    } finally {
      await f.prisma.cnSourcingTeam.delete({ where: { code: team.code } });
      await f.close();
    }
  }, 60000);

  it('retains the original nine routing keys without depending on mutable labels', async () => {
    const prisma = new PrismaClient();
    try {
      const codes = CN_SOURCING_TEAMS.map((team) => team.code);
      const teams = await prisma.cnSourcingTeam.findMany({
        where: { code: { in: codes } },
        orderBy: { code: 'asc' },
      });
      expect(teams.map((team) => team.code)).toEqual(codes);
      for (const team of teams) {
        expect(team.nameVi.trim()).toBeTruthy();
        expect(team.nameZh.trim()).toBeTruthy();
        expect(team.nameEn.trim()).toBeTruthy();
      }
    } finally {
      await prisma.$disconnect();
    }
  });
});
