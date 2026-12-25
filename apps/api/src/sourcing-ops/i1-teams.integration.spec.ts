import { CN_SOURCING_TEAMS } from '@cvc/shared';
import { PrismaClient } from '@prisma/client';

import {
  createSourcingFixture,
  describeSourcingDb,
  fullChecklist,
} from './sourcing-integration-fixture';

describeSourcingDb('I1.1 team registry', () => {
  it('creates a scoped CN staff profile, checks permissions and revokes team access', async () => {
    const f = await createSourcingFixture();
    const url = '/api/v1/admin/sourcing-teams';
    try {
      const admin = await f.user('admin');
      const employee = await f.user('sales');
      const { email } = await f.prisma.user.findUniqueOrThrow({ where: { id: employee.id } });
      const data = {
        userId: employee.id,
        email,
        grantSales: false,
        codes: ['CN01', 'CN02', 'CN01'],
      };
      const enroll = (body: unknown) =>
        f.api
          .post(url + '/members')
          .set(admin.auth)
          .send(body as object);
      await f.api
        .post(url + '/candidates')
        .set(admin.auth)
        .send({ email })
        .expect(403);
      await enroll(data).expect(403);
      await f.prisma.userRole.create({ data: { userId: admin.id, role: 'admin_super' } });
      await f.api
        .post(url + '/members')
        .set(f.cn.auth)
        .send(data)
        .expect(403);
      const lookup = await f.api
        .post(url + '/candidates')
        .set(admin.auth)
        .send({ email })
        .expect(200);
      expect(lookup.body).toEqual({ id: employee.id, email, name: email, needsSales: false });
      await enroll({ ...data, codes: [] }).expect(400);
      await enroll({ ...data, sourcingRole: 'CN_SOURCING_LEAD' }).expect(400);
      await enroll({ ...data, userId: f.vn.id }).expect(404);
      await enroll({ ...data, grantSales: true }).expect(409);
      const created = await enroll(data).expect(201);
      expect(created.body.codes).toEqual(['CN01', 'CN02']);
      await f.api
        .put('/api/v1/admin/users/' + employee.id + '/roles')
        .set(admin.auth)
        .send({ roles: ['sales', 'buyer'] })
        .expect(200);
      const me = await f.api.get('/api/v1/me').set(employee.auth).expect(200);
      expect(me.body.roles).toContain('cn_sourcing');
      await enroll(data).expect(409);
      const queue = '/api/v1/staff/cn-sourcing';
      const own = await f.api.get(queue).set(employee.auth).expect(200);
      expect(own.body.viewerContext).toMatchObject({
        assignedTeams: ['CN01', 'CN02'],
        isLeadOrAdmin: false,
      });
      await f.api
        .get(queue + '?teamCode=CN03')
        .set(employee.auth)
        .expect(403);
      await f.api.get('/api/v1/staff/vn-intake').set(employee.auth).expect(403);
      await f.api
        .put(url + '/members/' + employee.id)
        .set(admin.auth)
        .send({ updatedAt: created.body.updatedAt, codes: ['CN02'] })
        .expect(200);
      await f.api
        .get(queue + '?teamCode=CN01')
        .set(employee.auth)
        .expect(403);
      expect(
        await f.prisma.auditLog.count({
          where: { action: 'sourcing.staff.create', actorId: admin.id, entityId: employee.id },
        }),
      ).toBe(1);
    } finally {
      await f.close();
    }
  }, 60000);

  it('requires explicit staff access and atomically assigns all active teams once', async () => {
    const f = await createSourcingFixture();
    const url = '/api/v1/admin/sourcing-teams';
    try {
      const admin = await f.user('admin');
      await f.prisma.userRole.create({ data: { userId: admin.id, role: 'admin_super' } });
      const account = async (userId: string) => ({
        userId,
        email: (await f.prisma.user.findUniqueOrThrow({ where: { id: userId } })).email,
      });
      const buyer = await account(f.buyer.id);
      const lookup = await f.api
        .post(url + '/candidates')
        .set(admin.auth)
        .send({ email: buyer.email })
        .expect(200);
      expect(lookup.body.needsSales).toBe(true);
      const codes = CN_SOURCING_TEAMS.map((t) => t.code);
      const create = (data: object) =>
        f.api
          .post(url + '/members')
          .set(admin.auth)
          .send({ ...buyer, codes, grantSales: true, ...data });
      await create(await account(admin.id)).expect(422);
      await create(await account(f.vn.id)).expect(409);
      const disabled = await f.user('buyer');
      await f.prisma.user.update({ where: { id: disabled.id }, data: { status: 'DISABLED' } });
      await create(await account(disabled.id)).expect(404);
      await create({ grantSales: false }).expect(409);
      await create({ codes: ['CN01', 'CN999998'] }).expect(422);
      expect(
        await f.prisma.userRole.count({ where: { userId: buyer.userId, role: 'sales' } }),
      ).toBe(0);
      const responses = await Promise.all([create({}), create({})]);
      expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
      const stored = await f.prisma.sourcingStaffProfile.findUniqueOrThrow({
        where: { userId: buyer.userId },
      });
      expect(stored).toMatchObject({
        sourcingRole: 'CN_SOURCING',
        cnTeamCodes: codes,
        isActive: true,
      });
      const roles = await f.prisma.userRole.findMany({ where: { userId: buyer.userId } });
      expect(roles.map((r) => r.role).sort()).toEqual(['buyer', 'cn_sourcing', 'sales']);
      await f.api.get('/api/v1/me').set(f.buyer.auth).expect(401);
    } finally {
      await f.close();
    }
  }, 60000);

  it('routes new team codes, rejects outsiders and keeps history after pause', async () => {
    const f = await createSourcingFixture();
    const code = !(await f.prisma.cnSourcingTeam.findUnique({ where: { code: 'CN10' } }))
      ? 'CN10'
      : 'CN' + (100000 + (Number.parseInt(f.key.slice(0, 5), 16) % 900000));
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
      await f.api
        .put('/api/v1/admin/categories/' + f.category.id)
        .set(admin.auth)
        .send({ cnTeamCode: code })
        .expect(200);
      const staffMe = await f.api.get('/api/v1/me').set(member.auth).expect(200);
      expect(staffMe.body.roles).toContain('cn_sourcing');
      async function prepare() {
        const path = f.vnPath(await f.createRequest());
        const claimed = await f.api
          .post(path + '/claim')
          .set(f.vn.auth)
          .expect(200);
        expect(claimed.body.intakeSheet.targetCnTeamCode).toBe(code);
        await f.api
          .patch(path)
          .set(f.vn.auth)
          .send({
            expectedVersion: await f.version(path, f.vn.auth),
            ...f.sheet,
            targetCnTeamCode: code,
            checklistState: fullChecklist,
          })
          .expect(200);
        const url = path + '/dispatch-cn';
        f.versions.set(url, await f.version(path, f.vn.auth));
        return url;
      }
      const firstPath = await prepare();
      const dispatched = await f.api
        .post(firstPath)
        .set(f.vn.auth)
        .send({ expectedVersion: f.versions.get(firstPath) })
        .expect(200);
      const path = f.cnPath(dispatched.body.dispatchedTask.id);
      await f.api.get(path).set(f.cn.auth).expect(403);
      const pending = await prepare();
      await f.api
        .patch(url + '/' + code)
        .set(admin.auth)
        .send({ ...fields, isActive: false })
        .expect(200);
      await f.api
        .post(pending)
        .set(f.vn.auth)
        .send({ expectedVersion: f.versions.get(pending) })
        .expect(422);
      const next = await f.user('sales');
      const { email } = await f.prisma.user.findUniqueOrThrow({ where: { id: next.id } });
      await f.api
        .post(url + '/members')
        .set(admin.auth)
        .send({ userId: next.id, email, codes: [code], grantSales: false })
        .expect(422);
      await f.api.get(path).set(member.auth).expect(200);
    } finally {
      if (created)
        await f.prisma.category.update({
          where: { id: f.category.id },
          data: { cnTeamCode: 'CN01' },
        });
      if (created) await f.prisma.cnSourcingTeam.delete({ where: { code } });
      await f.close();
    }
  }, 60000);

  it('J1.3 scopes CN01-CN02, permits a lead to handle CN09 and keeps customer data on the VN side', async () => {
    const f = await createSourcingFixture();
    try {
      await f.prisma.sourcingStaffProfile.update({
        where: { userId: f.cn.id },
        data: { cnTeamCodes: ['CN01', 'CN02'] },
      });
      const lead = await f.user('sales', 'CN_SOURCING_LEAD');
      const requestId = await f.createRequest();
      const vn = f.vnPath(requestId);
      await f.api
        .post(vn + '/claim')
        .set(f.vn.auth)
        .expect(200);
      await f.api
        .patch(vn)
        .set(f.vn.auth)
        .send({
          expectedVersion: await f.version(vn, f.vn.auth),
          ...f.sheet,
          targetCnTeamCode: 'CN09',
          teamChangeConfirmed: true,
          checklistState: fullChecklist,
        })
        .expect(200);
      const sent = await f.api
        .post(vn + '/dispatch-cn')
        .set(f.vn.auth)
        .send({ expectedVersion: await f.version(vn, f.vn.auth) })
        .expect(200);
      const path = f.cnPath(sent.body.dispatchedTask.id);
      for (const url of [
        path,
        vn,
        '/api/v1/admin/sourcing-requests/' + requestId,
        '/api/v1/admin/crm/contacts',
        '/api/v1/orders',
        '/api/v1/orders/' + requestId + '/customer-info',
      ])
        await f.api.get(url).set(f.cn.auth).expect(403);
      await f.api.get('/api/v1/orders').set(f.vn.auth).expect(200);
      await f.api.get('/api/v1/admin/crm/contacts').set(f.vn.auth).expect(200);
      await f.api
        .post(path + '/accept')
        .set(f.cn.auth)
        .send({})
        .expect(403);
      const team = await f.api.get('/api/v1/staff/cn-sourcing').set(f.cn.auth).expect(200);
      expect(team.body.viewerContext.assignedTeams).toEqual(['CN01', 'CN02']);
      expect(team.body.items).not.toContainEqual(expect.objectContaining({ requestId }));
      const all = await f.api.get('/api/v1/staff/cn-sourcing').set(lead.auth).expect(200);
      expect(all.body.viewerContext.assignedTeams).toEqual(
        expect.arrayContaining(CN_SOURCING_TEAMS.map((t) => t.code)),
      );
      const detail = await f.api.get(path).set(lead.auth).expect(200);
      for (const value of Object.values(f.privateContact))
        expect(JSON.stringify(detail.body)).not.toContain(value);
      await f.api.get(vn).set(lead.auth).expect(403);
      await f.api.get(path).set(f.vn.auth).expect(403);
      await f.api
        .post(path + '/accept')
        .set(lead.auth)
        .send({})
        .expect(200);
    } finally {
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
