import type { Prisma } from '@prisma/client';

import type { NotificationsService } from '../notifications/notifications.service';
import { normalizeAssignedCnTeams } from './sourcing-data-access';

const buyer = ['sourcing.proposals_published', 'sourcing.customer_question'];
const vn = [
  'sourcing.thread_vn',
  'sourcing.intake_assigned',
  'sourcing.cn_clarification_asked',
  'sourcing.cn_results_submitted',
  'sourcing.request_assigned',
];
const cn = [
  'sourcing.thread_cn',
  'sourcing.cn_task_dispatched',
  'sourcing.vn_clarification_replied',
];
type Client = Pick<
  Prisma.TransactionClient,
  'sourcingIntakeSheet' | 'cnSourcingTask' | 'user' | 'notification' | 'sourcingRequest'
>;
type Row = { id: string; event: string; data: Prisma.JsonValue };

async function denied(db: Client, userId: string, rows: Row[]) {
  if (!rows.length) return [];
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { status: true, userRoles: { select: { role: true } }, sourcingStaffProfile: true },
  });
  const roles = new Set(user?.userRoles.map((r) => r.role));
  const profile = user?.sourcingStaffProfile;
  const active = user?.status === 'ACTIVE' && roles.has('sales') && profile?.isActive !== false;
  const admin =
    user?.status === 'ACTIVE' &&
    roles.has('admin') &&
    (roles.has('admin_ops') || roles.has('admin_super'));
  const customer = user?.status === 'ACTIVE' && roles.has('buyer');
  if (!active && !admin && !customer) return rows.map((r) => r.id);
  const teams = normalizeAssignedCnTeams(profile?.cnTeamCodes);
  const lead = profile?.sourcingRole === 'CN_SOURCING_LEAD' || roles.has('cn_sourcing_lead');
  const isCn = lead || profile?.sourcingRole === 'CN_SOURCING' || roles.has('cn_sourcing');
  const isVn =
    !isCn ||
    profile?.sourcingRole === 'VN_INTAKE' ||
    profile?.sourcingRole === 'VN_INTAKE_LEAD' ||
    roles.has('vn_intake') ||
    roles.has('vn_intake_lead');
  const refs = rows.map((r) => {
    const data = r.data as Record<string, unknown> | null;
    return {
      ...r,
      key: String(!cn.includes(r.event) ? (data?.requestId ?? '') : (data?.taskId ?? '')),
    };
  });
  const keys = refs.map((r) => r.key).filter(Boolean);
  const requests =
    customer && refs.some((r) => buyer.includes(r.event))
      ? await db.sourcingRequest.findMany({
          where: { id: { in: keys }, buyerId: userId, deletedAt: null },
          select: { id: true },
        })
      : [];
  const sheets = await db.sourcingIntakeSheet.findMany({
    where: {
      requestId: { in: keys },
      claimedByVnUserId: userId,
      request: { deletedAt: null, assignedToId: userId },
    },
    select: { requestId: true },
  });
  const tasks = await db.cnSourcingTask.findMany({
    where: {
      id: { in: keys },
      request: { deletedAt: null },
      ...(!admin && !lead ? { teamCode: { in: teams } } : {}),
    },
    select: { id: true, acceptedByCnUserId: true },
  });
  return refs
    .filter((r) =>
      buyer.includes(r.event)
        ? !requests.some((b) => b.id === r.key)
        : vn.includes(r.event)
          ? !((admin || (active && isVn)) && sheets.some((s) => s.requestId === r.key))
          : !(admin || (active && isCn)) ||
            !tasks.some(
              (t) =>
                t.id === r.key &&
                (t.acceptedByCnUserId === userId ||
                  (!t.acceptedByCnUserId && r.event === 'sourcing.cn_task_dispatched')),
            ),
    )
    .map((r) => r.id);
}
// Rebuild old previews too. Only routing identifiers and public counts belong in the inbox.
export function noticeData(event: string, data: Record<string, unknown>) {
  if (!vn.includes(event) && !cn.includes(event) && event !== 'sourcing.proposals_published')
    return data;
  const keys = [
    'requestId',
    'requestNo',
    'taskId',
    'teamCode',
    'messageId',
    'clarificationId',
    'optionId',
    'revisionId',
    'optionCount',
    'count',
    'updatedOptionCode',
  ];
  return Object.fromEntries(
    keys
      .filter((key) => typeof data[key] === 'string' || typeof data[key] === 'number')
      .map((key) => [key, data[key]]),
  );
}

export async function hiddenSourcingNotices(db: Client, userId: string) {
  const rows = await db.notification.findMany({
    where: { userId, event: { in: [...vn, ...cn, ...buyer] } },
    select: { id: true, event: true, data: true },
  });
  return denied(db, userId, rows);
}
export async function mayDeliver(
  db: Client,
  userId: string,
  event: string,
  data: Record<string, unknown>,
) {
  if (!vn.includes(event) && !cn.includes(event) && !buyer.includes(event)) return true;
  return !(await denied(db, userId, [{ id: 'pending', event, data: data as Prisma.JsonValue }]))
    .length;
}

export async function queueTeamNotices(
  tx: Prisma.TransactionClient,
  service: NotificationsService,
  notice: {
    taskId: string;
    requestNo: string;
    teamCode: string;
    productNameVi: string;
    productNameZh: string;
  },
) {
  const profiles = await tx.sourcingStaffProfile.findMany({
    where: {
      isActive: true,
      user: { status: 'ACTIVE', userRoles: { some: { role: 'sales' } } },
      sourcingRole: { in: ['CN_SOURCING', 'CN_SOURCING_LEAD'] },
    },
    select: { userId: true, sourcingRole: true, cnTeamCodes: true },
  });
  const deliveries = [];
  for (const person of profiles) {
    if (
      person.sourcingRole === 'CN_SOURCING_LEAD' ||
      normalizeAssignedCnTeams(person.cnTeamCodes).some((code) => code === notice.teamCode)
    ) {
      deliveries.push(
        await service.stage(tx, 'sourcing.cn_task_dispatched', person.userId, notice),
      );
    }
  }
  return deliveries;
}
