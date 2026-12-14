import { UnprocessableEntityException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

// Serialize dispatch against an administrator pausing the team.
export async function lockActiveTeam(tx: Prisma.TransactionClient, code: string) {
  const [team] = await tx.$queryRaw<
    { isActive: boolean }[]
  >`SELECT isActive FROM cn_sourcing_teams WHERE code = ${code} FOR UPDATE`;
  if (!team?.isActive)
    throw new UnprocessableEntityException({
      code: 'CN_TEAM_UNAVAILABLE',
      message: 'Đội không nhận phiếu mới.',
    });
}
