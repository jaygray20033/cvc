import { createHash } from 'node:crypto';

import type { PrismaService } from '../prisma/prisma.service';

// Bind approval to an immutable RFQ attachment AND its specific file. Older
// requests have no approval until VN explicitly records one.
export const fileApprovalAction = 'rfq.attachment_approved_for_cn';
export const fileApprovalType = 'rfq_attachment';
type Link = { id: string; fileObjectId: string | null };
export function reviewKey(link: Link) {
  return createHash('sha256')
    .update(JSON.stringify([link.id, link.fileObjectId]))
    .digest('hex');
}
export async function reviewedFiles(db: PrismaService, links: Link[]) {
  if (!links.length) return new Set<string>();
  const rows = await db.auditLog.findMany({
    where: {
      entityType: fileApprovalType,
      entityId: { in: links.map(reviewKey) },
      action: fileApprovalAction,
    },
    select: { entityId: true },
  });
  const allowed = new Set(rows.map((r) => r.entityId));
  return new Set(links.filter((l) => l.fileObjectId && allowed.has(reviewKey(l))).map((l) => l.id));
}
