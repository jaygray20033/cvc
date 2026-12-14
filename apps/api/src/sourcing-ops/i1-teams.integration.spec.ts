import { CN_SOURCING_TEAMS } from '@cvc/shared';
import { PrismaClient } from '@prisma/client';

import { describeSourcingDb } from './sourcing-integration-fixture';

describeSourcingDb('I1.1 team registry', () => {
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
