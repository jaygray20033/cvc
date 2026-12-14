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
    const url = '/api/v1/admin/sourcing-teams';
    let created = false;
    try {
      const admin = await f.user('admin');
      const fields = { nameVi: f.key, nameZh: f.key, nameEn: f.key, isActive: true };
      await f.api
        .post(url)
        .set(admin.auth)
        .send({ ...fields, code })
        .expect(403);
      await f.prisma.userRole.create({ data: { userId: admin.id, role: 'admin_super' } });
      await f.api
        .post(url)
        .set(admin.auth)
        .send({ ...fields, code })
        .expect(201);
      created = true;
      await f.api
        .post(url)
        .set(admin.auth)
        .send({ ...fields, code })
        .expect(409);
      const member = await f.user('sales', 'CN_SOURCING');
      const registry = await f.api.get(url).set(admin.auth).expect(200);
      const staff = registry.body.staff as { id: string; updatedAt: string }[];
      const assignment = {
        updatedAt: staff.find((row) => row.id === member.id)?.updatedAt,
        codes: [code],
      };
      const assign = url + '/members/' + member.id;
      await f.api.put(assign).set(f.cn.auth).send(assignment).expect(403);
      await f.api
        .put(assign)
        .set(admin.auth)
        .send({ ...assignment, codes: ['CN00'] })
        .expect(400);
      await f.api.put(assign).set(admin.auth).send(assignment).expect(200);
      await f.api.put(assign).set(admin.auth).send(assignment).expect(409);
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
      await f.api
        .patch(url + '/' + code)
        .set(admin.auth)
        .send({ ...fields, isActive: false })
        .expect(200);
      await f.api.post(pending).set(f.vn.auth).send({}).expect(422);
      await f.api.get(path).set(member.auth).expect(200);
    } finally {
      if (created) await f.prisma.cnSourcingTeam.delete({ where: { code } });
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
