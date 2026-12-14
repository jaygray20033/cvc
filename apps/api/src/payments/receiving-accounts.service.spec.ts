import { ConfigService } from '@nestjs/config';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { encryptAesGcm } from '../common/utils/encryption';
import { ReceivingAccountsService } from './receiving-accounts.service';

const approver: AccessPayload = {
  sub: 'approver',
  role: 'admin',
  sid: 'session',
  email: 'finance@cvc.test',
};
const encryptionKey = 'test-only-receiving-account-encryption-key';

function fixture() {
  const account = {
    id: 'account',
    accountNoHash: 'existing-hash',
    accountNoLast4: '4321',
    purpose: 'DEPOSIT',
    version: 3,
    effectiveFrom: new Date('2026-01-01'),
    effectiveTo: new Date('2026-02-01'),
    isActive: true,
  };
  const change = {
    id: 'change',
    action: 'UPDATE',
    status: 'PENDING_APPROVAL',
    requestedById: 'requester',
    receivingAccountId: account.id as string | null,
    payload: {},
    reason: 'Change bank information',
  };
  const receivingAccount = {
    findFirst: jest.fn().mockResolvedValue(null),
    findUnique: jest.fn().mockResolvedValue(account),
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    count: jest.fn().mockResolvedValue(0),
  };
  const receivingAccountChangeRequest = {
    findUnique: jest.fn().mockResolvedValue(change),
    findFirst: jest.fn().mockResolvedValue(null),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    create: jest.fn(),
    findUniqueOrThrow: jest.fn().mockResolvedValue({ ...change, status: 'APPROVED' }),
  };
  const tx = {
    receivingAccount,
    receivingAccountChangeRequest,
    receivingAccountHistory: { create: jest.fn().mockResolvedValue({ id: 'history' }) },
  };
  const prisma = {
    ...tx,
    userRole: { findMany: jest.fn().mockResolvedValue([]) },
    $transaction: jest.fn(async (execute: (client: typeof tx) => Promise<unknown>) => execute(tx)),
  };
  const audit = { log: jest.fn() };
  const service = new ReceivingAccountsService(
    prisma as never,
    audit as never,
    {} as never,
    new ConfigService({ encryption: { key: encryptionKey } }),
  );
  return { service, prisma, account, change, audit };
}

describe('ReceivingAccountsService', () => {
  it('stores deactivation as a proposal and keeps it pending until another administrator approves', async () => {
    const { service, prisma, account, change } = fixture();
    prisma.receivingAccountChangeRequest.create.mockResolvedValue({
      ...change,
      action: 'TOGGLE_ACTIVE',
    });
    const result = await service.requestUpdate(approver, account.id, {
      isActive: false,
      reason: 'Close unused bank account',
    });
    expect(result).toMatchObject({
      requiresSecondApproval: true,
      changeRequest: { action: 'TOGGLE_ACTIVE', status: 'PENDING_APPROVAL' },
    });
    expect(prisma.receivingAccountChangeRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ payload: { isActive: false }, accountNoEnc: null }),
      }),
    );
    expect(prisma.receivingAccount.update).not.toHaveBeenCalled();
  });

  it('clears nullable fields on approval and masks the bank number in versioned history', async () => {
    const { service, prisma, account, change } = fixture();
    const nextEffectiveTo = new Date('2026-03-01');
    change.payload = {
      isDefault: true,
      isActive: false,
      purpose: 'OTHER',
      bankCode: null,
      bankBin: null,
      branch: null,
      note: null,
      effectiveFrom: null,
      effectiveTo: nextEffectiveTo.toISOString(),
    };
    prisma.receivingAccount.update.mockImplementation(async ({ data }) => ({
      ...account,
      ...data,
    }));
    const result = await service.approveChange(approver, change.id, { note: 'Verified' });
    expect(result).toMatchObject({
      historyId: 'history',
      warning: expect.stringContaining('Cảnh báo'),
    });
    expect(prisma.receivingAccount.updateMany).toHaveBeenCalledWith({
      where: { purpose: 'OTHER', isDefault: true, id: { not: account.id } },
      data: { isDefault: false },
    });
    expect(prisma.receivingAccountHistory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          version: 4,
          reason: expect.stringContaining('Verified'),
          beforeSnapshot: expect.objectContaining({
            accountNoMasked: '****4321',
            purpose: 'DEPOSIT',
          }),
          afterSnapshot: expect.objectContaining({
            accountNoMasked: '****4321',
            purpose: 'OTHER',
            effectiveFrom: null,
            effectiveTo: nextEffectiveTo.toISOString(),
            bankCode: null,
            isActive: false,
          }),
        }),
      }),
    );
  });
  it('treats both bounds as inclusive and honors activation', () => {
    const { service, account } = fixture();
    expect(service.isEffectiveAt(account, account.effectiveFrom)).toBe(true);
    expect(service.isEffectiveAt(account, account.effectiveTo)).toBe(true);
    expect(service.isEffectiveAt(account, new Date('2025-12-31'))).toBe(false);
    expect(service.isEffectiveAt(account, new Date('2026-02-02'))).toBe(false);
    expect(service.isEffectiveAt({ ...account, isActive: false }, account.effectiveFrom)).toBe(
      false,
    );
  });

  it('tries the requested purpose, then the shared account, using the same effective date', async () => {
    const { service, prisma, account } = fixture();
    const now = new Date('2026-01-15');
    prisma.receivingAccount.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(account);
    await expect(service.resolveActiveForPurpose('DEPOSIT', undefined, now)).resolves.toBe(account);
    expect(
      prisma.receivingAccount.findFirst.mock.calls.map(([query]) => query.where.purpose),
    ).toEqual(['DEPOSIT', 'OTHER']);
    expect(prisma.receivingAccount.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          isActive: true,
          AND: [
            { OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: now } }] },
            { OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }] },
          ],
        }),
      }),
    );
  });

  it('falls back to any effective account without querying OTHER twice', async () => {
    const { service, prisma, account } = fixture();
    prisma.receivingAccount.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(account);
    await expect(service.resolveActiveForPurpose('OTHER')).resolves.toBe(account);
    expect(
      prisma.receivingAccount.findFirst.mock.calls.map(([query]) => query.where.purpose),
    ).toEqual(['OTHER', undefined]);
  });

  it('reads encrypted account numbers and rejects blanks or unreadable historical values', () => {
    const { service } = fixture();
    expect(service.decryptAccountNoSafe(encryptAesGcm(' 12345678 ', encryptionKey))).toBe(
      '12345678',
    );
    expect(service.decryptAccountNoSafe(encryptAesGcm('   ', encryptionKey))).toBeNull();
    expect(service.decryptAccountNoSafe(encryptAesGcm('12345678', 'other-test-key'))).toBeNull();
    expect(service.decryptAccountNoSafe('legacy')).toBeNull();
    expect(service.decryptAccountNoSafe(null)).toBeNull();
  });

  it('rejects updates that invert the existing date window or reuse another account number', async () => {
    const { service, prisma, account } = fixture();
    const reason = 'Verify update safeguards';
    await expect(
      service.requestUpdate(approver, account.id, {
        reason,
        effectiveFrom: new Date('2026-03-01'),
      }),
    ).rejects.toMatchObject({ response: { code: 'INVALID_EFFECTIVE_WINDOW' } });
    prisma.receivingAccount.findUnique
      .mockResolvedValueOnce(account)
      .mockResolvedValueOnce({ id: 'duplicate' });
    await expect(
      service.requestUpdate(approver, account.id, { reason, accountNo: '123456789' }),
    ).rejects.toMatchObject({ response: { code: 'DUPLICATE_RECEIVING_ACCOUNT' } });
    expect(prisma.receivingAccountChangeRequest.create).not.toHaveBeenCalled();
  });

  it.each(['approve', 'reject', 'cancel'] as const)(
    'handles racing %s decisions without applying a second change',
    async (action) => {
      const { service, prisma, change, audit } = fixture();
      if (action === 'cancel') change.requestedById = approver.sub;
      prisma.receivingAccountChangeRequest.updateMany.mockResolvedValueOnce({ count: 0 });
      const decision =
        action === 'approve'
          ? service.approveChange(approver, change.id, {})
          : action === 'reject'
            ? service.rejectChange(approver, change.id, { reason: 'Already reviewed' })
            : service.cancelChange(approver, change.id);
      await expect(decision).rejects.toMatchObject({ response: { code: 'CHANGE_NOT_PENDING' } });
      expect(prisma.receivingAccount.create).not.toHaveBeenCalled();
      expect(prisma.receivingAccount.update).not.toHaveBeenCalled();
      expect(audit.log).not.toHaveBeenCalled();
    },
  );

  it.each(['CREATE', 'UPDATE'])(
    'rejects incomplete %s payloads during second approval',
    async (action) => {
      const { service, prisma, change } = fixture();
      Object.assign(change, { action, receivingAccountId: null });
      await expect(service.approveChange(approver, change.id, {})).rejects.toMatchObject({
        response: { code: 'INVALID_CHANGE_PAYLOAD' },
      });
      expect(prisma.receivingAccount.create).not.toHaveBeenCalled();
      expect(prisma.receivingAccount.update).not.toHaveBeenCalled();
    },
  );
});
