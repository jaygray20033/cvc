import type { AccessPayload } from '../common/decorators/current-user.decorator';
import type { CreateManualPayoutInput } from './payouts.dto';
import { PayoutsService } from './payouts.service';

const buyer: AccessPayload = {
  sub: 'buyer',
  role: 'buyer',
  sid: 'session',
  email: 'buyer@cvc.test',
};

function fixture() {
  const payout = {
    id: 'payout',
    payoutNo: 'OUT-01',
    payeeType: 'buyer',
    payeeId: buyer.sub,
    status: 'COMPLETED',
    purposeType: 'order_refund',
    purposeId: 'order',
    transactionRef: 'transferred',
    createdAt: new Date('2026-01-01'),
    proofs: [
      { id: 'proof', fileObjectId: 'file' as string | null, transactionRef: null as string | null },
    ],
  };
  const prisma = {
    payout: {
      findUnique: jest.fn().mockResolvedValue(payout),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    supplierAccount: { findUnique: jest.fn().mockResolvedValue(null) },
    order: { findMany: jest.fn().mockResolvedValue([]) },
    supplier: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn() },
    user: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn() },
    bankAccount: { findUnique: jest.fn() },
    kycSubmission: { findFirst: jest.fn() },
    $transaction: jest.fn((queries: Array<Promise<unknown>>) => Promise.all(queries)),
  };
  const files = {
    presignAuthorized: jest
      .fn()
      .mockResolvedValue({ url: 'https://storage.test/proof', expiresIn: 60 }),
  };
  const service = new PayoutsService(
    prisma as never,
    { get: jest.fn().mockResolvedValue(24) } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    files as never,
    {} as never,
  );
  return { payout, prisma, files, service };
}

describe('PayoutsService finance visibility', () => {
  it('returns an expiring proof link for the payee and falls back to the payout transaction reference', async () => {
    const { service, payout, files } = fixture();
    await expect(service.proofUrlForPayee(buyer, payout.id)).resolves.toMatchObject({
      transactionRef: 'transferred',
      expiresIn: 60,
    });
    payout.proofs[0].transactionRef = 'proof-reference';
    await expect(service.proofUrlForPayee(buyer, payout.id)).resolves.toMatchObject({
      transactionRef: 'proof-reference',
    });
    expect(files.presignAuthorized).toHaveBeenCalledWith(buyer, 'file', 'original');
  });

  it('blocks proof access for other buyers and unavailable proofs', async () => {
    const { service, payout, files } = fixture();
    await expect(
      service.proofUrlForPayee({ ...buyer, sub: 'another' }, payout.id),
    ).rejects.toMatchObject({ status: 404 });
    payout.status = 'APPROVED';
    await expect(service.proofUrlForPayee(buyer, payout.id)).rejects.toMatchObject({
      response: { code: 'PAYOUT_PROOF_NOT_AVAILABLE' },
    });
    payout.status = 'COMPLETED';
    payout.proofs = [];
    await expect(service.proofUrlForPayee(buyer, payout.id)).rejects.toMatchObject({
      response: { code: 'PAYOUT_PROOF_NOT_AVAILABLE' },
    });
    expect(files.presignAuthorized).not.toHaveBeenCalled();
  });

  it('lists supplier payouts only for the associated supplier account', async () => {
    const { service, prisma, payout } = fixture();
    const supplier = { ...buyer, sub: 'supplier-account', role: 'supplier' };
    prisma.supplierAccount.findUnique.mockResolvedValue({ supplierId: 'supplier' });
    await service.listForPayee(supplier, { status: 'COMPLETED', page: 2, limit: 10 });
    expect(prisma.payout.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: 'COMPLETED',
          OR: expect.arrayContaining([{ payeeType: 'supplier', payeeId: 'supplier' }]),
        },
        skip: 10,
        take: 10,
      }),
    );
    Object.assign(payout, { payeeType: 'supplier', payeeId: 'supplier' });
    await expect(service.proofUrlForStaffOrSupplier(supplier, payout.id)).resolves.toHaveProperty(
      'url',
    );
    prisma.supplierAccount.findUnique.mockResolvedValue({ supplierId: 'other-supplier' });
    await expect(service.proofUrlForStaffOrSupplier(supplier, payout.id)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('shows related orders and approved SLA for the finance queue', async () => {
    const { service, prisma, payout } = fixture();
    prisma.payout.findMany.mockResolvedValueOnce([
      { ...payout, status: 'APPROVED', approvedAt: null },
      {
        ...payout,
        id: 'supplier-payout',
        payeeType: 'supplier',
        payeeId: 'supplier',
        purposeId: null,
      },
    ]);
    prisma.order.findMany.mockResolvedValueOnce([
      { id: 'order', orderNo: 'ORD-01', status: 'CANCELLED' },
    ]);
    prisma.supplier.findMany.mockResolvedValueOnce([{ id: 'supplier', name: 'Supplier' }]);
    prisma.user.findMany.mockResolvedValueOnce([
      { id: buyer.sub, email: buyer.email, profile: null },
    ]);
    const result = await service.listForAdmin({ page: 1, limit: 10 });
    expect(result.items).toMatchObject([
      {
        id: payout.id,
        payeeName: buyer.email,
        order: { orderNo: 'ORD-01' },
        sla: { isOverdue: true, anchorAt: payout.createdAt },
      },
      { id: 'supplier-payout', payeeName: 'Supplier', order: null, sla: { isOverdue: false } },
    ]);
    await service.listForAdmin({
      page: 1,
      limit: 10,
      status: 'APPROVED',
      payeeType: 'supplier',
      orderId: 'order',
      overdueOnly: true,
    });
    expect(prisma.payout.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          AND: expect.arrayContaining([
            { payeeType: 'supplier' },
            { purposeType: { in: ['order', 'order_refund'] }, purposeId: 'order' },
          ]),
        },
      }),
    );
  });
});

describe('PayoutsService bank account validation', () => {
  const finance = { ...buyer, sub: 'finance', role: 'admin' };
  const bank = {
    id: 'bank',
    userId: buyer.sub,
    holderName: 'Nguyen Van A',
    verificationStatus: 'VERIFIED',
  };
  const payout: CreateManualPayoutInput = {
    payeeType: 'buyer',
    payeeId: buyer.sub,
    bankAccountId: bank.id,
    amount: 1000,
    currency: 'VND',
    purposeType: 'claim_refund',
    purposeId: 'claim-1',
    reason: 'Refund approved claim',
  };

  it.each([
    [null, bank, true, 404, undefined],
    [{ displayName: 'Nguyen Van A' }, null, true, 404, undefined],
    [
      { displayName: 'Nguyen Van A' },
      { ...bank, userId: 'other' },
      true,
      400,
      'PAYOUT_BANK_ACCOUNT_NOT_VERIFIED',
    ],
    [{ displayName: 'Nguyen Van A' }, bank, false, 400, 'PAYOUT_BANK_ACCOUNT_NOT_VERIFIED'],
    [{ displayName: ' ' }, bank, true, 400, 'PAYOUT_BANK_ACCOUNT_NOT_VERIFIED'],
    [{ representativeName: 'Other holder' }, bank, true, 400, 'PAYOUT_HOLDER_MISMATCH'],
  ] as const)(
    'checks recipient ownership, KYC and verified holder information (%o)',
    async (profile, account, kyc, status, code) => {
      const { service, prisma } = fixture();
      prisma.user.findUnique.mockResolvedValue(profile ? { id: buyer.sub, profile } : null);
      prisma.bankAccount.findUnique.mockResolvedValue(account);
      prisma.kycSubmission.findFirst.mockResolvedValue(kyc ? { id: 'kyc' } : null);
      await expect(service.createManual(finance, payout)).rejects.toMatchObject({
        status,
        ...(code ? { response: { code } } : {}),
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it.each([
    [null, 404, undefined],
    [{ ...bank, userId: null }, 400, 'PAYOUT_BANK_ACCOUNT_NOT_VERIFIED'],
    [{ ...bank, verificationStatus: 'PENDING' }, 409, 'PAYOUT_BANK_ACCOUNT_PENDING_VERIFICATION'],
    [{ ...bank, holderName: 'Unrelated holder' }, 400, 'PAYOUT_HOLDER_MISMATCH'],
  ] as const)('checks the nominated supplier bank account (%o)', async (account, status, code) => {
    const { service, prisma } = fixture();
    prisma.supplier.findUnique.mockResolvedValue({
      id: 'supplier',
      name: 'Supplier',
      contactName: bank.holderName,
      accounts: [{ userId: buyer.sub }],
    });
    prisma.bankAccount.findUnique.mockResolvedValue(account);
    await expect(
      service.createManual(finance, {
        ...payout,
        payeeType: 'supplier',
        payeeId: 'supplier',
        purposeType: 'settlement',
      }),
    ).rejects.toMatchObject({ status, ...(code ? { response: { code } } : {}) });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
