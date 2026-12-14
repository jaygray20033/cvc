import { PayoutsService } from '../../payouts/payouts.service';
import { WithdrawalsService } from '../../withdrawals/withdrawals.service';
import type { AccessPayload } from '../decorators/current-user.decorator';

const finance: AccessPayload = {
  sub: 'finance',
  role: 'admin',
  sid: 'session',
  email: 'finance@cvc.test',
};
const transfer = { fileObjectId: 'evidence', transactionRef: 'transfer-123' };
const evidence = {
  id: transfer.fileObjectId,
  ownerId: finance.sub,
  status: 'READY',
  scanStatus: 'CLEAN',
  sha256: 'transfer-image-hash',
};

function fixture(kind: 'payout' | 'withdrawal') {
  const approved = { id: 'approved', status: 'APPROVED' };
  const prisma = {
    payout: {
      findUnique: jest.fn().mockResolvedValue(approved),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    withdrawal: {
      findUnique: jest.fn().mockResolvedValue(approved),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    fileObject: { findUnique: jest.fn().mockResolvedValue(evidence) },
    payoutProof: { findFirst: jest.fn().mockResolvedValue(null) },
    paymentProof: { findFirst: jest.fn().mockResolvedValue(null) },
    paymentProofFile: { findFirst: jest.fn().mockResolvedValue(null) },
    paymentProofRef: { findUnique: jest.fn().mockResolvedValue(null) },
    $transaction: jest.fn(),
  };
  const conservation = { assertWithdrawalsAllowed: jest.fn().mockResolvedValue(undefined) };
  const service =
    kind === 'payout'
      ? new PayoutsService(
          prisma as never,
          {} as never,
          {} as never,
          {} as never,
          {} as never,
          conservation as never,
          {} as never,
          {} as never,
        )
      : new WithdrawalsService(
          prisma as never,
          {} as never,
          {} as never,
          {} as never,
          conservation as never,
          {} as never,
          {} as never,
        );
  return { prisma, markPaid: () => service.markPaid(finance, approved.id, transfer) };
}

describe.each(['payout', 'withdrawal'] as const)('%s disbursement evidence', (kind) => {
  it.each([
    [{ ...evidence, status: 'PENDING' }, 'FILE_NOT_READY'],
    [{ ...evidence, scanStatus: 'INFECTED' }, 'FILE_NOT_READY'],
    [{ ...evidence, sha256: null }, 'PROOF_FILE_UNHASHED'],
  ])('requires scanned, ready evidence with a hash (%o)', async (file, code) => {
    const { prisma, markPaid } = fixture(kind);
    prisma.fileObject.findUnique.mockResolvedValueOnce(file);
    await expect(markPaid()).rejects.toMatchObject({ response: { code } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    [null, 404],
    [{ ...evidence, ownerId: 'other' }, 403],
  ])('rejects missing or foreign evidence (%o)', async (file, status) => {
    const { prisma, markPaid } = fixture(kind);
    prisma.fileObject.findUnique.mockResolvedValueOnce(file);
    await expect(markPaid()).rejects.toMatchObject({ status });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each(['withdrawal', 'payoutProof', 'paymentProof', 'paymentProofFile'] as const)(
    'blocks evidence hashes already recorded in %s',
    async (table) => {
      const { prisma, markPaid } = fixture(kind);
      prisma[table].findFirst.mockImplementation(async ({ where }) =>
        where.sha256 === evidence.sha256 || where.proofSha256 === evidence.sha256
          ? { id: 'earlier-transfer' }
          : null,
      );
      await expect(markPaid()).rejects.toMatchObject({
        response: { code: 'DUPLICATE_PROOF_IMAGE' },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it.each(['withdrawal', 'payout', 'payoutProof', 'paymentProof', 'paymentProofRef'] as const)(
    'blocks a transaction reference already recorded in %s',
    async (table) => {
      const { prisma, markPaid } = fixture(kind);
      const lookup =
        table === 'paymentProofRef' ? prisma[table].findUnique : prisma[table].findFirst;
      lookup.mockImplementation(async ({ where }) =>
        where.transactionRef === transfer.transactionRef ? { id: 'earlier-transfer' } : null,
      );
      await expect(markPaid()).rejects.toMatchObject({
        response: { code: 'DUPLICATE_TRANSACTION_REF' },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );
});
