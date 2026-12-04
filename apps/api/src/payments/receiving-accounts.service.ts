import { createHash } from 'node:crypto';

import {
  RECEIVING_ACCOUNT_PURPOSE_LABELS,
  RECEIVING_ACCOUNT_WARNING,
  type ReceivingAccountPurposeValue,
  resolveBankBin,
} from '@cvc/shared';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  Prisma,
  type ReceivingAccount,
  type ReceivingAccountChangeAction,
  type ReceivingAccountChangeRequest,
  type ReceivingAccountPurpose,
} from '@prisma/client';

import { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { decryptAesGcm, encryptAesGcm } from '../common/utils/encryption';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type {
  ApproveReceivingAccountChangeInput,
  CreateReceivingAccountInput,
  ListAdminReceivingAccountsInput,
  ListReceivingAccountChangesInput,
  RejectReceivingAccountChangeInput,
  UpdateReceivingAccountInput,
} from './receiving-accounts.dto';

// P5.9 — CVC receiving bank account management (D3/D13).
// Every add/edit goes through a two-layer admin_super approval workflow:
//   Layer 1 (admin_super A): proposes CREATE/UPDATE/TOGGLE_ACTIVE -> PENDING_APPROVAL.
//   Layer 2 (admin_super B, B != A): approves -> mutates ReceivingAccount, writes
//     append-only ReceivingAccountHistory + hash-chained AuditLog.
// Users only ever see active, currently-effective accounts served by the system
// along with the official anti-scam warning ("do not transfer to accounts sent in chat").
const ACCOUNT_NOT_FOUND = 'Tài khoản nhận tiền không tồn tại.';
const CHANGE_NOT_FOUND = 'Yêu cầu thay đổi tài khoản nhận tiền không tồn tại.';

interface MaskedAccountSnapshot {
  bankName: string;
  bankCode: string | null;
  bankBin: string | null;
  holderName: string;
  accountNoLast4: string;
  accountNoMasked: string;
  purpose: ReceivingAccountPurpose;
  branch: string | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  isDefault: boolean;
  isActive: boolean;
  note: string | null;
  version?: number;
}

interface ChangePayload {
  bankName?: string;
  bankCode?: string | null;
  bankBin?: string | null;
  holderName?: string;
  accountNoLast4?: string;
  purpose?: ReceivingAccountPurpose;
  branch?: string | null;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  isDefault?: boolean;
  isActive?: boolean;
  note?: string | null;
}

@Injectable()
export class ReceivingAccountsService {
  private readonly logger = new Logger(ReceivingAccountsService.name);
  private readonly encryptionKey: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    config: ConfigService,
  ) {
    this.encryptionKey = config.get<string>('encryption.key', '');
  }

  // ---- Shared helpers used by Payments / Participations / Retail ----

  isEffectiveAt(
    account: Pick<ReceivingAccount, 'isActive' | 'effectiveFrom' | 'effectiveTo'>,
    now = new Date(),
  ): boolean {
    if (!account.isActive) return false;
    if (account.effectiveFrom && account.effectiveFrom.getTime() > now.getTime()) return false;
    if (account.effectiveTo && account.effectiveTo.getTime() < now.getTime()) return false;
    return true;
  }

  // Resolve the active, currently-effective receiving account for a business
  // purpose (DEPOSIT / PURCHASE / FEE / OTHER), falling back to OTHER and then
  // to any active effective account so legacy setups keep working.
  async resolveActiveForPurpose(
    purpose: ReceivingAccountPurposeValue,
    tx?: Prisma.TransactionClient,
    now = new Date(),
  ): Promise<ReceivingAccount | null> {
    const client = tx ?? this.prisma;
    const effectiveWhere: Prisma.ReceivingAccountWhereInput = {
      isActive: true,
      AND: [
        { OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: now } }] },
        { OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }] },
      ],
    };

    const byPurpose = await client.receivingAccount.findFirst({
      where: { ...effectiveWhere, purpose },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });
    if (byPurpose) return byPurpose;

    if (purpose !== 'OTHER') {
      const shared = await client.receivingAccount.findFirst({
        where: { ...effectiveWhere, purpose: 'OTHER' },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      });
      if (shared) return shared;
    }

    return client.receivingAccount.findFirst({
      where: effectiveWhere,
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });
  }

  // Safely decrypts an AES-256-GCM encrypted receiving account number.
  // Returns null if ciphertext is a legacy non-encrypted test placeholder.
  decryptAccountNoSafe(accountNoEnc: string | null | undefined): string | null {
    if (!accountNoEnc || !this.encryptionKey) return null;
    try {
      const raw = Buffer.from(accountNoEnc, 'base64');
      // 12-byte IV + 16-byte GCM auth tag + at least 1 byte ciphertext.
      if (raw.length < 29) return null;
      const decrypted = decryptAesGcm(accountNoEnc, this.encryptionKey).trim();
      return decrypted.length > 0 ? decrypted : null;
    } catch {
      return null;
    }
  }

  // ---- User-facing read (system-displayed official accounts only) ----

  // GET /receiving-accounts?purpose=
  async listActiveForUsers(purpose?: ReceivingAccountPurposeValue) {
    const now = new Date();
    const where: Prisma.ReceivingAccountWhereInput = {
      isActive: true,
      AND: [
        { OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: now } }] },
        { OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }] },
      ],
    };
    if (purpose) where.purpose = purpose;

    const rows = await this.prisma.receivingAccount.findMany({
      where,
      orderBy: [{ isDefault: 'desc' }, { purpose: 'asc' }, { createdAt: 'asc' }],
    });

    return {
      officialSourceOnly: true,
      warning: RECEIVING_ACCOUNT_WARNING,
      items: rows.map((row) => this.publicView(row)),
    };
  }

  // ---- Admin reads (admin_super & admin_finance) ----

  // GET /admin/receiving-accounts
  async listForAdmin(query: ListAdminReceivingAccountsInput) {
    const where: Prisma.ReceivingAccountWhereInput = {};
    if (query.purpose) where.purpose = query.purpose;
    if (query.isActive !== undefined) where.isActive = query.isActive;

    const rows = await this.prisma.receivingAccount.findMany({
      where,
      orderBy: [{ isActive: 'desc' }, { isDefault: 'desc' }, { createdAt: 'asc' }],
      include: {
        changeRequests: {
          where: { status: 'PENDING_APPROVAL' },
          select: { id: true, action: true, requestedById: true, requestedAt: true },
        },
      },
    });

    const now = new Date();
    return {
      items: rows.map((row) => ({
        ...this.adminView(row, now),
        pendingChange: row.changeRequests[0] ?? null,
      })),
    };
  }

  // GET /admin/receiving-accounts/:id
  async detailForAdmin(id: string) {
    const row = await this.prisma.receivingAccount.findUnique({
      where: { id },
      include: {
        changeRequests: { orderBy: { createdAt: 'desc' }, take: 20 },
        histories: { orderBy: { version: 'desc' }, take: 50 },
      },
    });
    if (!row) throw new NotFoundException(ACCOUNT_NOT_FOUND);
    return {
      ...this.adminView(row),
      pendingChange: row.changeRequests.find((c) => c.status === 'PENDING_APPROVAL') ?? null,
      recentChanges: row.changeRequests.map((c) => this.changeView(c)),
      historyCount: row.histories.length,
    };
  }

  // GET /admin/receiving-accounts/:id/history
  async historyForAdmin(id: string) {
    const exists = await this.prisma.receivingAccount.findUnique({
      where: { id },
      select: { id: true, bankName: true, accountNoLast4: true, version: true },
    });
    if (!exists) throw new NotFoundException(ACCOUNT_NOT_FOUND);

    const rows = await this.prisma.receivingAccountHistory.findMany({
      where: { receivingAccountId: id },
      orderBy: [{ version: 'desc' }, { createdAt: 'desc' }],
    });

    return {
      receivingAccountId: exists.id,
      bankName: exists.bankName,
      accountNoMasked: `****${exists.accountNoLast4}`,
      currentVersion: exists.version,
      items: rows.map((row) => ({
        id: row.id,
        changeRequestId: row.changeRequestId,
        action: row.action,
        version: row.version,
        beforeSnapshot: row.beforeSnapshot,
        afterSnapshot: row.afterSnapshot,
        reason: row.reason,
        requestedById: row.requestedById,
        approvedById: row.approvedById,
        createdAt: row.createdAt,
      })),
    };
  }

  // GET /admin/receiving-accounts/changes
  async listChangesForAdmin(query: ListReceivingAccountChangesInput) {
    const where: Prisma.ReceivingAccountChangeRequestWhereInput = {};
    if (query.status) where.status = query.status;
    if (query.receivingAccountId) where.receivingAccountId = query.receivingAccountId;

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.receivingAccountChangeRequest.count({ where }),
      this.prisma.receivingAccountChangeRequest.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);

    return {
      items: rows.map((row) => this.changeView(row)),
      page: query.page,
      limit: query.limit,
      total,
    };
  }

  // ---- Two-layer admin_super write workflow ----

  // POST /admin/receiving-accounts — Layer 1: propose creating a new account.
  // Does NOT create the live ReceivingAccount until a SECOND admin_super approves.
  async requestCreate(actor: AccessPayload, input: CreateReceivingAccountInput) {
    const accountNoHash = hashAccountNo(input.accountNo);
    const existing = await this.prisma.receivingAccount.findUnique({
      where: { accountNoHash },
      select: { id: true },
    });
    if (existing) {
      throw this.conflict('DUPLICATE_RECEIVING_ACCOUNT', 'Số tài khoản nhận tiền này đã tồn tại.');
    }
    const pendingDup = await this.prisma.receivingAccountChangeRequest.findFirst({
      where: { accountNoHash, status: 'PENDING_APPROVAL' },
      select: { id: true },
    });
    if (pendingDup) {
      throw this.conflict(
        'PENDING_CHANGE_EXISTS',
        'Đã có yêu cầu chờ duyệt cho số tài khoản nhận tiền này.',
      );
    }

    const bankBin =
      input.bankBin ??
      resolveBankBin({ bankCode: input.bankCode ?? null, bankName: input.bankName });
    const accountNoLast4 = input.accountNo.slice(-4);
    const accountNoEnc = encryptAesGcm(input.accountNo, this.encryptionKey);

    const payload: ChangePayload = {
      bankName: input.bankName,
      bankCode: input.bankCode ?? null,
      bankBin: bankBin ?? null,
      holderName: input.holderName,
      accountNoLast4,
      purpose: input.purpose,
      branch: input.branch ?? null,
      effectiveFrom: input.effectiveFrom ? input.effectiveFrom.toISOString() : null,
      effectiveTo: input.effectiveTo ? input.effectiveTo.toISOString() : null,
      isDefault: input.isDefault,
      isActive: input.isActive,
      note: input.note ?? null,
    };

    const change = await this.prisma.receivingAccountChangeRequest.create({
      data: {
        action: 'CREATE',
        status: 'PENDING_APPROVAL',
        payload: payload as Prisma.InputJsonValue,
        accountNoEnc,
        accountNoLast4,
        accountNoHash,
        reason: input.reason,
        requestedById: actor.sub,
      },
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'receiving_account.change_requested',
      entityType: 'receiving_account_change',
      entityId: change.id,
      after: {
        action: change.action,
        payload,
        reason: input.reason,
        requiresSecondApproval: true,
      },
    });

    await this.notifyOtherSuperAdmins(actor.sub, 'receiving_account.change_requested', {
      changeId: change.id,
      action: 'CREATE',
      bankName: input.bankName,
      accountNoMasked: `****${accountNoLast4}`,
      purpose: RECEIVING_ACCOUNT_PURPOSE_LABELS[input.purpose],
      reason: input.reason,
    });

    this.logger.log(
      { changeId: change.id, action: 'CREATE', actorId: actor.sub },
      'receiving account creation proposed (pending 2nd admin_super approval)',
    );

    return {
      requiresSecondApproval: true,
      changeRequest: this.changeView(change),
    };
  }

  // PATCH /admin/receiving-accounts/:id — Layer 1: propose updating an existing account.
  // Does NOT mutate the live ReceivingAccount until a SECOND admin_super approves.
  async requestUpdate(actor: AccessPayload, accountId: string, input: UpdateReceivingAccountInput) {
    const existing = await this.prisma.receivingAccount.findUnique({ where: { id: accountId } });
    if (!existing) throw new NotFoundException(ACCOUNT_NOT_FOUND);

    const pending = await this.prisma.receivingAccountChangeRequest.findFirst({
      where: { receivingAccountId: accountId, status: 'PENDING_APPROVAL' },
      select: { id: true },
    });
    if (pending) {
      throw this.conflict(
        'PENDING_CHANGE_EXISTS',
        'Tài khoản này đang có một yêu cầu thay đổi chờ duyệt; cần duyệt/từ chối/hủy trước.',
      );
    }

    const nextEffectiveFrom =
      input.effectiveFrom !== undefined ? input.effectiveFrom : existing.effectiveFrom;
    const nextEffectiveTo =
      input.effectiveTo !== undefined ? input.effectiveTo : existing.effectiveTo;
    if (
      nextEffectiveFrom &&
      nextEffectiveTo &&
      nextEffectiveTo.getTime() <= nextEffectiveFrom.getTime()
    ) {
      throw new BadRequestException({
        code: 'INVALID_EFFECTIVE_WINDOW',
        message: 'Thời điểm hết hiệu lực phải sau thời điểm bắt đầu hiệu lực.',
      });
    }

    let accountNoEnc: string | null = null;
    let accountNoLast4: string | null = null;
    let accountNoHash: string | null = null;

    if (input.accountNo !== undefined) {
      accountNoHash = hashAccountNo(input.accountNo);
      if (accountNoHash !== existing.accountNoHash) {
        const dup = await this.prisma.receivingAccount.findUnique({
          where: { accountNoHash },
          select: { id: true },
        });
        if (dup) {
          throw this.conflict(
            'DUPLICATE_RECEIVING_ACCOUNT',
            'Số tài khoản nhận tiền này đã được dùng bởi tài khoản khác.',
          );
        }
        const pendingDup = await this.prisma.receivingAccountChangeRequest.findFirst({
          where: { accountNoHash, status: 'PENDING_APPROVAL' },
          select: { id: true },
        });
        if (pendingDup) {
          throw this.conflict(
            'PENDING_CHANGE_EXISTS',
            'Số tài khoản này đang nằm trong một yêu cầu chờ duyệt khác.',
          );
        }
      }
      accountNoEnc = encryptAesGcm(input.accountNo, this.encryptionKey);
      accountNoLast4 = input.accountNo.slice(-4);
    }

    const nextBankName = input.bankName ?? existing.bankName;
    const nextBankCode = input.bankCode !== undefined ? input.bankCode : existing.bankCode;
    const nextBankBin =
      input.bankBin !== undefined
        ? input.bankBin
        : input.bankName !== undefined || input.bankCode !== undefined
          ? (resolveBankBin({ bankCode: nextBankCode, bankName: nextBankName }) ?? existing.bankBin)
          : undefined;

    const payload: ChangePayload = {};
    if (input.bankName !== undefined) payload.bankName = input.bankName;
    if (input.bankCode !== undefined) payload.bankCode = input.bankCode;
    if (nextBankBin !== undefined) payload.bankBin = nextBankBin;
    if (input.holderName !== undefined) payload.holderName = input.holderName;
    if (accountNoLast4 !== null) payload.accountNoLast4 = accountNoLast4;
    if (input.purpose !== undefined) payload.purpose = input.purpose;
    if (input.branch !== undefined) payload.branch = input.branch;
    if (input.effectiveFrom !== undefined) {
      payload.effectiveFrom = input.effectiveFrom ? input.effectiveFrom.toISOString() : null;
    }
    if (input.effectiveTo !== undefined) {
      payload.effectiveTo = input.effectiveTo ? input.effectiveTo.toISOString() : null;
    }
    if (input.isDefault !== undefined) payload.isDefault = input.isDefault;
    if (input.isActive !== undefined) payload.isActive = input.isActive;
    if (input.note !== undefined) payload.note = input.note;

    const changedKeys = Object.keys(payload);
    const action: ReceivingAccountChangeAction =
      changedKeys.length === 1 && changedKeys[0] === 'isActive' ? 'TOGGLE_ACTIVE' : 'UPDATE';

    const change = await this.prisma.receivingAccountChangeRequest.create({
      data: {
        action,
        receivingAccountId: existing.id,
        status: 'PENDING_APPROVAL',
        payload: payload as Prisma.InputJsonValue,
        accountNoEnc,
        accountNoLast4,
        accountNoHash,
        reason: input.reason,
        requestedById: actor.sub,
      },
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'receiving_account.change_requested',
      entityType: 'receiving_account_change',
      entityId: change.id,
      before: this.maskedSnapshot(existing),
      after: {
        action,
        receivingAccountId: existing.id,
        payload,
        reason: input.reason,
        requiresSecondApproval: true,
      },
    });

    await this.notifyOtherSuperAdmins(actor.sub, 'receiving_account.change_requested', {
      changeId: change.id,
      action,
      bankName: nextBankName,
      accountNoMasked: `****${accountNoLast4 ?? existing.accountNoLast4}`,
      purpose: RECEIVING_ACCOUNT_PURPOSE_LABELS[input.purpose ?? existing.purpose],
      reason: input.reason,
    });

    this.logger.log(
      { changeId: change.id, accountId, action, actorId: actor.sub },
      'receiving account update proposed (pending 2nd admin_super approval)',
    );

    return {
      requiresSecondApproval: true,
      changeRequest: this.changeView(change),
    };
  }

  // POST /admin/receiving-accounts/changes/:changeId/approve — Layer 2 approval.
  // Must be approved by a DIFFERENT admin_super than requestedById.
  async approveChange(
    actor: AccessPayload,
    changeId: string,
    input: ApproveReceivingAccountChangeInput,
  ) {
    const change = await this.prisma.receivingAccountChangeRequest.findUnique({
      where: { id: changeId },
    });
    if (!change) throw new NotFoundException(CHANGE_NOT_FOUND);
    if (change.status !== 'PENDING_APPROVAL') {
      throw this.conflict('CHANGE_NOT_PENDING', 'Yêu cầu thay đổi này đã được xử lý.');
    }
    if (change.requestedById === actor.sub) {
      throw this.conflict(
        'DUAL_APPROVAL_SAME_ADMIN',
        'Duyệt hai lớp bắt buộc người duyệt lớp 2 phải khác người đề xuất.',
      );
    }

    const payload = (change.payload ?? {}) as ChangePayload;
    const now = new Date();

    const applied = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.receivingAccountChangeRequest.updateMany({
        where: { id: change.id, status: 'PENDING_APPROVAL' },
        data: {
          status: 'APPROVED',
          approvedById: actor.sub,
          approvedAt: now,
          appliedAt: now,
        },
      });
      if (claimed.count === 0) {
        throw this.conflict('CHANGE_NOT_PENDING', 'Yêu cầu vừa được xử lý bởi người khác.');
      }

      let beforeSnap: MaskedAccountSnapshot | null = null;
      let account: ReceivingAccount;

      if (change.action === 'CREATE') {
        if (!change.accountNoEnc || !change.accountNoLast4 || !change.accountNoHash) {
          throw this.conflict('INVALID_CHANGE_PAYLOAD', 'Thiếu thông tin số tài khoản mã hóa.');
        }
        const dup = await tx.receivingAccount.findUnique({
          where: { accountNoHash: change.accountNoHash },
          select: { id: true },
        });
        if (dup) {
          throw this.conflict(
            'DUPLICATE_RECEIVING_ACCOUNT',
            'Số tài khoản nhận tiền này đã tồn tại.',
          );
        }

        const purpose = payload.purpose ?? 'OTHER';
        if (payload.isDefault) {
          await tx.receivingAccount.updateMany({
            where: { purpose, isDefault: true },
            data: { isDefault: false },
          });
        }

        account = await tx.receivingAccount.create({
          data: {
            bankName: payload.bankName ?? '',
            bankCode: payload.bankCode ?? null,
            bankBin: payload.bankBin ?? null,
            holderName: payload.holderName ?? '',
            accountNoEnc: change.accountNoEnc,
            accountNoLast4: change.accountNoLast4,
            accountNoHash: change.accountNoHash,
            purpose,
            branch: payload.branch ?? null,
            effectiveFrom: payload.effectiveFrom ? new Date(payload.effectiveFrom) : null,
            effectiveTo: payload.effectiveTo ? new Date(payload.effectiveTo) : null,
            isDefault: payload.isDefault ?? false,
            isActive: payload.isActive ?? true,
            note: payload.note ?? null,
            version: 1,
            createdById: change.requestedById,
            updatedById: actor.sub,
          },
        });

        await tx.receivingAccountChangeRequest.update({
          where: { id: change.id },
          data: { receivingAccountId: account.id },
        });
      } else {
        if (!change.receivingAccountId) {
          throw this.conflict(
            'INVALID_CHANGE_PAYLOAD',
            'Thiếu mã tài khoản nhận tiền cần cập nhật.',
          );
        }
        const current = await tx.receivingAccount.findUnique({
          where: { id: change.receivingAccountId },
        });
        if (!current) throw new NotFoundException(ACCOUNT_NOT_FOUND);
        beforeSnap = this.maskedSnapshot(current);

        if (change.accountNoHash && change.accountNoHash !== current.accountNoHash) {
          const dup = await tx.receivingAccount.findUnique({
            where: { accountNoHash: change.accountNoHash },
            select: { id: true },
          });
          if (dup) {
            throw this.conflict(
              'DUPLICATE_RECEIVING_ACCOUNT',
              'Số tài khoản nhận tiền này đã được dùng bởi tài khoản khác.',
            );
          }
        }

        const nextPurpose = payload.purpose ?? current.purpose;
        if (payload.isDefault === true) {
          await tx.receivingAccount.updateMany({
            where: { purpose: nextPurpose, isDefault: true, id: { not: current.id } },
            data: { isDefault: false },
          });
        }

        account = await tx.receivingAccount.update({
          where: { id: current.id },
          data: {
            bankName: payload.bankName ?? current.bankName,
            bankCode: payload.bankCode !== undefined ? payload.bankCode : current.bankCode,
            bankBin: payload.bankBin !== undefined ? payload.bankBin : current.bankBin,
            holderName: payload.holderName ?? current.holderName,
            accountNoEnc: change.accountNoEnc ?? current.accountNoEnc,
            accountNoLast4: change.accountNoLast4 ?? current.accountNoLast4,
            accountNoHash: change.accountNoHash ?? current.accountNoHash,
            purpose: nextPurpose,
            branch: payload.branch !== undefined ? payload.branch : current.branch,
            effectiveFrom:
              payload.effectiveFrom !== undefined
                ? payload.effectiveFrom
                  ? new Date(payload.effectiveFrom)
                  : null
                : current.effectiveFrom,
            effectiveTo:
              payload.effectiveTo !== undefined
                ? payload.effectiveTo
                  ? new Date(payload.effectiveTo)
                  : null
                : current.effectiveTo,
            isDefault: payload.isDefault !== undefined ? payload.isDefault : current.isDefault,
            isActive: payload.isActive !== undefined ? payload.isActive : current.isActive,
            note: payload.note !== undefined ? payload.note : current.note,
            version: current.version + 1,
            updatedById: actor.sub,
          },
        });
      }

      const afterSnap = this.maskedSnapshot(account);
      const historyReason = input.note ? `${change.reason} | Duyệt: ${input.note}` : change.reason;
      const history = await tx.receivingAccountHistory.create({
        data: {
          receivingAccountId: account.id,
          changeRequestId: change.id,
          action: change.action,
          version: account.version,
          beforeSnapshot: beforeSnap ? (beforeSnap as unknown as Prisma.InputJsonValue) : undefined,
          afterSnapshot: afterSnap as unknown as Prisma.InputJsonValue,
          reason: historyReason.slice(0, 500),
          requestedById: change.requestedById,
          approvedById: actor.sub,
        },
      });

      const activeCount = await tx.receivingAccount.count({ where: { isActive: true } });
      const freshChange = await tx.receivingAccountChangeRequest.findUniqueOrThrow({
        where: { id: change.id },
      });
      return { account, beforeSnap, afterSnap, history, activeCount, change: freshChange };
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'receiving_account.change_approved',
      entityType: 'receiving_account',
      entityId: applied.account.id,
      before: applied.beforeSnap ?? undefined,
      after: {
        ...applied.afterSnap,
        changeRequestId: change.id,
        requestedById: change.requestedById,
        approvedById: actor.sub,
        approvalNote: input.note ?? null,
      },
    });

    await this.notifyFinanceAndSuperAdmins('receiving_account.change_approved', {
      changeId: change.id,
      action: change.action,
      bankName: applied.account.bankName,
      accountNoMasked: `****${applied.account.accountNoLast4}`,
      purpose: RECEIVING_ACCOUNT_PURPOSE_LABELS[applied.account.purpose],
      version: applied.account.version,
    });

    this.logger.log(
      {
        changeId: change.id,
        receivingAccountId: applied.account.id,
        version: applied.account.version,
        requestedById: change.requestedById,
        approvedById: actor.sub,
      },
      'receiving account change approved and applied',
    );

    return {
      account: this.adminView(applied.account),
      changeRequest: this.changeView(applied.change),
      historyId: applied.history.id,
      warning:
        applied.activeCount === 0
          ? 'Cảnh báo: hiện không còn tài khoản nhận tiền nào đang hoạt động.'
          : null,
    };
  }

  // POST /admin/receiving-accounts/changes/:changeId/reject
  async rejectChange(
    actor: AccessPayload,
    changeId: string,
    input: RejectReceivingAccountChangeInput,
  ) {
    const change = await this.prisma.receivingAccountChangeRequest.findUnique({
      where: { id: changeId },
    });
    if (!change) throw new NotFoundException(CHANGE_NOT_FOUND);
    if (change.status !== 'PENDING_APPROVAL') {
      throw this.conflict('CHANGE_NOT_PENDING', 'Yêu cầu thay đổi này đã được xử lý.');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.receivingAccountChangeRequest.updateMany({
        where: { id: change.id, status: 'PENDING_APPROVAL' },
        data: {
          status: 'REJECTED',
          rejectedById: actor.sub,
          rejectedAt: new Date(),
          rejectionReason: input.reason,
        },
      });
      if (changed.count === 0) {
        throw this.conflict('CHANGE_NOT_PENDING', 'Yêu cầu vừa được xử lý bởi người khác.');
      }
      return tx.receivingAccountChangeRequest.findUniqueOrThrow({ where: { id: change.id } });
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'receiving_account.change_rejected',
      entityType: 'receiving_account_change',
      entityId: change.id,
      after: {
        receivingAccountId: change.receivingAccountId,
        action: change.action,
        rejectionReason: input.reason,
      },
    });

    if (change.requestedById && change.requestedById !== actor.sub) {
      await this.notifications.emit('receiving_account.change_rejected', change.requestedById, {
        changeId: change.id,
        action: change.action,
        reason: input.reason,
      });
    }

    return { changeRequest: this.changeView(updated) };
  }

  // POST /admin/receiving-accounts/changes/:changeId/cancel
  async cancelChange(actor: AccessPayload, changeId: string) {
    const change = await this.prisma.receivingAccountChangeRequest.findUnique({
      where: { id: changeId },
    });
    if (!change) throw new NotFoundException(CHANGE_NOT_FOUND);
    if (change.status !== 'PENDING_APPROVAL') {
      throw this.conflict('CHANGE_NOT_PENDING', 'Yêu cầu thay đổi này đã được xử lý.');
    }
    if (change.requestedById !== actor.sub) {
      throw this.conflict(
        'ONLY_REQUESTER_CAN_CANCEL',
        'Chỉ người đề xuất mới được hủy yêu cầu; người duyệt khác vui lòng dùng thao tác từ chối.',
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.receivingAccountChangeRequest.updateMany({
        where: { id: change.id, status: 'PENDING_APPROVAL' },
        data: {
          status: 'CANCELLED',
          cancelledById: actor.sub,
          cancelledAt: new Date(),
        },
      });
      if (changed.count === 0) {
        throw this.conflict('CHANGE_NOT_PENDING', 'Yêu cầu vừa được xử lý bởi người khác.');
      }
      return tx.receivingAccountChangeRequest.findUniqueOrThrow({ where: { id: change.id } });
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'receiving_account.change_cancelled',
      entityType: 'receiving_account_change',
      entityId: change.id,
      after: { receivingAccountId: change.receivingAccountId, action: change.action },
    });

    return { changeRequest: this.changeView(updated) };
  }

  // ---- View helpers ----

  private publicView(row: ReceivingAccount) {
    const resolvedBin =
      row.bankBin ?? resolveBankBin({ bankCode: row.bankCode, bankName: row.bankName });
    return {
      id: row.id,
      bankName: row.bankName,
      bankCode: row.bankCode,
      bankBin: resolvedBin,
      holderName: row.holderName,
      accountNo: this.decryptAccountNoSafe(row.accountNoEnc),
      accountNoMasked: `****${row.accountNoLast4}`,
      purpose: row.purpose,
      purposeLabel: RECEIVING_ACCOUNT_PURPOSE_LABELS[row.purpose],
      branch: row.branch,
      isDefault: row.isDefault,
      effectiveFrom: row.effectiveFrom,
      effectiveTo: row.effectiveTo,
    };
  }

  private adminView(row: ReceivingAccount, now = new Date()) {
    const resolvedBin =
      row.bankBin ?? resolveBankBin({ bankCode: row.bankCode, bankName: row.bankName });
    return {
      id: row.id,
      bankName: row.bankName,
      bankCode: row.bankCode,
      bankBin: resolvedBin,
      holderName: row.holderName,
      accountNoMasked: `****${row.accountNoLast4}`,
      purpose: row.purpose,
      purposeLabel: RECEIVING_ACCOUNT_PURPOSE_LABELS[row.purpose],
      branch: row.branch,
      isDefault: row.isDefault,
      isActive: row.isActive,
      isCurrentlyEffective: this.isEffectiveAt(row, now),
      effectiveFrom: row.effectiveFrom,
      effectiveTo: row.effectiveTo,
      note: row.note,
      version: row.version,
      createdById: row.createdById,
      updatedById: row.updatedById,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private changeView(row: ReceivingAccountChangeRequest) {
    return {
      id: row.id,
      action: row.action,
      receivingAccountId: row.receivingAccountId,
      status: row.status,
      payload: row.payload,
      accountNoMasked: row.accountNoLast4 ? `****${row.accountNoLast4}` : null,
      reason: row.reason,
      requestedById: row.requestedById,
      requestedAt: row.requestedAt,
      approvedById: row.approvedById,
      approvedAt: row.approvedAt,
      rejectedById: row.rejectedById,
      rejectedAt: row.rejectedAt,
      rejectionReason: row.rejectionReason,
      cancelledById: row.cancelledById,
      cancelledAt: row.cancelledAt,
      appliedAt: row.appliedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private maskedSnapshot(row: ReceivingAccount): MaskedAccountSnapshot {
    return {
      bankName: row.bankName,
      bankCode: row.bankCode,
      bankBin: row.bankBin,
      holderName: row.holderName,
      accountNoLast4: row.accountNoLast4,
      accountNoMasked: `****${row.accountNoLast4}`,
      purpose: row.purpose,
      branch: row.branch,
      effectiveFrom: row.effectiveFrom ? row.effectiveFrom.toISOString() : null,
      effectiveTo: row.effectiveTo ? row.effectiveTo.toISOString() : null,
      isDefault: row.isDefault,
      isActive: row.isActive,
      note: row.note,
      version: row.version,
    };
  }

  private async notifyOtherSuperAdmins(
    requesterId: string,
    event: string,
    data: Record<string, unknown>,
  ): Promise<void> {
    const rows = await this.prisma.userRole.findMany({
      where: {
        role: 'admin_super',
        userId: { not: requesterId },
        user: { status: 'ACTIVE' },
      },
      select: { userId: true },
    });
    const ids = new Set(rows.map((row) => row.userId));
    await Promise.all([...ids].map((userId) => this.notifications.emit(event, userId, data)));
  }

  private async notifyFinanceAndSuperAdmins(
    event: string,
    data: Record<string, unknown>,
  ): Promise<void> {
    const rows = await this.prisma.userRole.findMany({
      where: {
        role: { in: ['admin_super', 'admin_finance'] },
        user: { status: 'ACTIVE' },
      },
      select: { userId: true },
    });
    const ids = new Set(rows.map((row) => row.userId));
    await Promise.all([...ids].map((userId) => this.notifications.emit(event, userId, data)));
  }

  private conflict(code: string, message: string): ConflictException {
    return new ConflictException({ code, message });
  }
}

function hashAccountNo(accountNo: string): string {
  return createHash('sha256').update(accountNo.trim(), 'utf8').digest('hex');
}
