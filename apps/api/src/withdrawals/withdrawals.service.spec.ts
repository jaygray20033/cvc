import { Prisma } from '@prisma/client';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { WithdrawalsService } from './withdrawals.service';

const owner: AccessPayload = {
  sub: 'owner',
  role: 'participant',
  sid: 'session',
  email: 'owner@cvc.test',
};

function fixture() {
  const file = {
    id: 'proof',
    bucket: 'private',
    s3Key: 'proof-01',
    status: 'READY',
    scanStatus: 'CLEAN',
  };
  const withdrawal = {
    id: 'withdrawal',
    withdrawalNo: 'W-01',
    status: 'COMPLETED',
    currency: 'VND',
    amount: new Prisma.Decimal('1000'),
    wallet: { userId: owner.sub },
    confirmedAt: null as Date | null,
    proofFileObjectId: file.id,
    proofFileObject: file as typeof file | null,
  };
  const prisma = {
    withdrawal: {
      findUnique: jest.fn().mockResolvedValue(withdrawal),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    userRole: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const s3 = { presignGet: jest.fn().mockResolvedValue('https://storage.test/proof') };
  const audit = { log: jest.fn() };
  const service = new WithdrawalsService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    s3 as never,
    audit as never,
  );
  return { withdrawal, file, prisma, s3, audit, service };
}

describe('WithdrawalsService receipt and proof', () => {
  it.each(['PENDING', 'NOT_SCANNED', 'INFECTED'])(
    'withholds proof when its scan state is %s',
    async (scanStatus) => {
      const { service, file, withdrawal, s3 } = fixture();
      file.scanStatus = scanStatus;
      await expect(service.proofUrl(owner.sub, withdrawal.id)).rejects.toMatchObject({
        response: { code: 'WITHDRAWAL_PROOF_NOT_AVAILABLE' },
      });
      expect(s3.presignGet).not.toHaveBeenCalled();
    },
  );

  it('audits access to a ready proof after verifying payee ownership', async () => {
    const { service, file, withdrawal, s3, audit } = fixture();
    await expect(service.proofUrl('other', withdrawal.id)).rejects.toMatchObject({ status: 404 });
    expect(s3.presignGet).not.toHaveBeenCalled();
    await expect(service.proofUrl(owner.sub, withdrawal.id, owner.role)).resolves.toMatchObject({
      expiresIn: 300,
    });
    expect(s3.presignGet).toHaveBeenCalledWith(file.bucket, file.s3Key);
    expect(audit.log).toHaveBeenCalledWith({
      actorId: owner.sub,
      actorRole: owner.role,
      action: 'file.downloaded',
      entityType: 'file',
      entityId: file.id,
    });
    withdrawal.proofFileObject = null;
    await expect(service.proofUrl(owner.sub, withdrawal.id)).rejects.toMatchObject({
      response: { code: 'WITHDRAWAL_PROOF_NOT_AVAILABLE' },
    });
  });

  it('does not confirm receipt for another owner or before transfer', async () => {
    const { service, withdrawal, prisma } = fixture();
    await expect(
      service.confirmReceived({ ...owner, sub: 'other' }, withdrawal.id, {}),
    ).rejects.toMatchObject({ status: 404 });
    withdrawal.status = 'APPROVED';
    await expect(service.confirmReceived(owner, withdrawal.id, {})).rejects.toMatchObject({
      response: { code: 'WITHDRAWAL_NOT_PAID' },
    });
    expect(prisma.withdrawal.updateMany).not.toHaveBeenCalled();
  });

  it('records a single confirmation and recognizes concurrent or repeated confirmations', async () => {
    const { service, withdrawal, prisma, audit } = fixture();
    await expect(
      service.confirmReceived(owner, withdrawal.id, { note: 'Received' }),
    ).resolves.toMatchObject({ alreadyConfirmed: false });
    expect(prisma.withdrawal.updateMany).toHaveBeenCalledWith({
      where: { id: withdrawal.id, confirmedAt: null },
      data: { confirmedById: owner.sub, confirmedAt: expect.any(Date), note: 'Received' },
    });
    prisma.withdrawal.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.confirmReceived(owner, withdrawal.id, {})).resolves.toMatchObject({
      alreadyConfirmed: true,
    });
    withdrawal.confirmedAt = new Date();
    await expect(service.confirmReceived(owner, withdrawal.id, {})).resolves.toMatchObject({
      alreadyConfirmed: true,
    });
    expect(prisma.withdrawal.updateMany).toHaveBeenCalledTimes(2);
    expect(audit.log).toHaveBeenCalledTimes(1);
  });
});
