import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

// Both the comparison and every file ticket must refer to the last confirmed board.
export async function buyerBoard(db: Prisma.TransactionClient, buyerId: string, requestId: string) {
  const request = await db.sourcingRequest.findFirst({
    where: { id: requestId, buyerId, deletedAt: null },
    select: {
      lifecycle: {
        select: {
          boardVersion: true,
          batches: {
            where: { target: 'BUYER', confirmedAt: { not: null }, boardVersion: { not: null } },
            orderBy: { boardVersion: 'desc' },
            take: 1,
            select: { boardVersion: true, members: { select: { revisionId: true } } },
          },
        },
      },
    },
  });
  if (!request) throw new NotFoundException('Yêu cầu tìm nguồn không tồn tại.');
  const batch = request.lifecycle?.batches[0];
  // Only pre-versioned proposals can use the legacy path.
  if (!batch && !request.lifecycle?.boardVersion) return null;
  return { version: batch?.boardVersion, ids: batch?.members.map((m) => m.revisionId) ?? [] };
}
