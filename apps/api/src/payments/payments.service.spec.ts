import { Prisma } from '@prisma/client';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import type { SubmitPaymentProofInput } from './payments.dto';
import { PaymentsService } from './payments.service';

const payer: AccessPayload = {
  sub: 'payer',
  role: 'buyer',
  sid: 'session',
  email: 'payer@cvc.test',
};
const proof: SubmitPaymentProofInput = {
  fileObjectId: 'proof',
  amount: 1000,
  transferredAt: new Date('2026-01-01T00:00:00Z'),
  senderBank: 'Bank',
  transactionRef: 'bank-transfer-01',
};
const readyFile = {
  id: 'proof',
  ownerId: payer.sub,
  declaredMime: 'image/png',
  detectedMime: null,
  sizeBytes: 1024,
  status: 'READY',
  scanStatus: 'CLEAN',
  sha256: 'proof-digest',
};

function fixture() {
  const payment = {
    id: 'payment',
    purposeType: 'participation',
    purposeId: 'participation-1',
    userId: payer.sub,
    status: 'AWAITING_PROOF',
    dueAt: null as Date | null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    amount: new Prisma.Decimal('1000'),
    currency: 'VND',
    receivingAccount: {
      id: 'receiving',
      bankName: 'Bank',
      accountNoLast4: '1234',
      bankBin: '970436',
    },
    approvalCount: 0,
    proofs: [] as Array<{ fileObjectId: string | null; files: Array<{ fileObjectId: string }> }>,
  };
  const prisma = {
    payment: {
      count: jest.fn().mockResolvedValue(0),
      aggregate: jest.fn().mockResolvedValue({ _sum: { amount: null } }),
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn().mockResolvedValue(payment),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ ...payment, status: 'EXPIRED' }),
      create: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    fileObject: { findMany: jest.fn().mockResolvedValue([readyFile]) },
    paymentProof: { findFirst: jest.fn().mockResolvedValue(null) },
    paymentProofFile: { findFirst: jest.fn().mockResolvedValue(null) },
    paymentProofRef: { findUnique: jest.fn().mockResolvedValue(null) },
    payout: { findUnique: jest.fn().mockResolvedValue(null) },
    payoutProof: { findFirst: jest.fn().mockResolvedValue(null) },
    withdrawal: {
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn().mockResolvedValue(null),
    },
    $transaction: jest.fn(),
    userRole: { findMany: jest.fn().mockResolvedValue([]) },
    retailRegistration: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    wallet: { updateMany: jest.fn() },
    order: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn() },
    orderEvent: { create: jest.fn() },
    sample: { findFirst: jest.fn() },
    supplierAccount: { findUnique: jest.fn().mockResolvedValue(null) },
    participation: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    campaignStageLog: { create: jest.fn() },
    $queryRaw: jest.fn(),
  };
  const settings = {
    get: jest
      .fn()
      .mockImplementation((key: string) =>
        key === 'payments.dualApprovalThreshold' ? 0 : key.endsWith('Mb') ? 1 : 2,
      ),
  };
  const vietQr = {
    buildForPayment: jest.fn().mockReturnValue({ qr: null }),
    renderPngForPayload: jest.fn(),
  };
  const notifications = { emit: jest.fn() };
  const receiving = {
    resolveActiveForPurpose: jest.fn().mockResolvedValue({ id: 'receiving' }),
    decryptAccountNoSafe: jest.fn().mockReturnValue(null),
  };
  const ledger = {
    post: jest.fn().mockResolvedValue({ transactionId: 'ledger-deposit', alreadyPosted: false }),
  };
  const files = {
    presignAuthorized: jest.fn().mockResolvedValue({ url: 'https://storage.test/proof' }),
  };
  const service = new PaymentsService(
    prisma as never,
    settings as never,
    notifications as never,
    {} as never,
    ledger as never,
    { runAfter: jest.fn() } as never,
    receiving as never,
    vietQr as never,
    files as never,
    {} as never,
    { log: jest.fn() } as never,
  );
  return { service, prisma, payment, files, vietQr, notifications, ledger, receiving };
}

describe('PaymentsService proof submission', () => {
  it.each([
    [{ status: 'APPROVED' }, 'INVALID_PAYMENT_STATE'],
    [{ status: 'PROOF_SUBMITTED', approvalCount: 1 }, 'PAYMENT_UNDER_REVIEW'],
    [{ status: 'EXPIRED' }, 'PAYMENT_EXPIRED'],
    [{ dueAt: new Date(0) }, 'PAYMENT_EXPIRED'],
  ])('blocks submissions for payment state %o', async (state, code) => {
    const { service, payment, prisma } = fixture();
    Object.assign(payment, state);
    await expect(service.submitProof(payer, payment.id, proof)).rejects.toMatchObject({
      response: { code },
    });
    expect(prisma.fileObject.findMany).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    [{ ...proof, fileObjectId: undefined }, 'PROOF_FILE_REQUIRED'],
    [{ ...proof, fileObjectIds: ['second', 'third'] }, 'TOO_MANY_PROOF_FILES'],
  ])('validates submission file counts', async (input, code) => {
    const { service, payment, prisma } = fixture();
    await expect(service.submitProof(payer, payment.id, input)).rejects.toMatchObject({
      response: { code },
    });
    expect(prisma.fileObject.findMany).not.toHaveBeenCalled();
  });

  it.each([
    [[{ ...readyFile, status: 'PENDING' }], 'FILE_NOT_READY'],
    [[{ ...readyFile, scanStatus: 'INFECTED' }], 'FILE_NOT_READY'],
    [[{ ...readyFile, detectedMime: 'text/plain' }], 'INVALID_PROOF_MIME'],
    [[{ ...readyFile, sizeBytes: 1_048_577 }], 'PROOF_FILE_TOO_LARGE'],
    [
      [{ ...readyFile, detectedMime: 'application/pdf', sizeBytes: 1_048_577 }],
      'PROOF_FILE_TOO_LARGE',
    ],
    [[{ ...readyFile, sha256: null }], 'PROOF_FILE_UNHASHED'],
    [[readyFile, { ...readyFile, id: 'second' }], 'DUPLICATE_PROOF_IMAGE'],
  ])('rejects invalid evidence with %s', async (rows, code) => {
    const { service, prisma, payment } = fixture();
    prisma.fileObject.findMany.mockResolvedValue(rows);
    await expect(
      service.submitProof(payer, payment.id, {
        ...proof,
        fileObjectIds: rows.map((row) => row.id),
      }),
    ).rejects.toMatchObject({ response: { code } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects missing and foreign files, and staff submissions', async () => {
    const { service, prisma, payment } = fixture();
    prisma.fileObject.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ ...readyFile, ownerId: 'other' }]);
    await expect(service.submitProof(payer, payment.id, proof)).rejects.toMatchObject({
      status: 404,
    });
    await expect(service.submitProof(payer, payment.id, proof)).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      service.submitProof({ ...payer, sub: 'staff', role: 'sales' }, payment.id, proof),
    ).rejects.toMatchObject({ status: 403 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each(['paymentProof', 'paymentProofFile', 'payoutProof', 'withdrawal'] as const)(
    'rejects a proof hash already recorded in %s',
    async (table) => {
      const { service, prisma, payment } = fixture();
      prisma[table].findFirst.mockResolvedValueOnce({ id: 'previous-proof' });
      await expect(service.submitProof(payer, payment.id, proof)).rejects.toMatchObject({
        response: { code: 'DUPLICATE_PROOF_IMAGE' },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it.each(['paymentProofRef', 'paymentProof', 'payout', 'payoutProof', 'withdrawal'] as const)(
    'rejects a reference already recorded in %s',
    async (table) => {
      const { service, prisma, payment } = fixture();
      if (table === 'paymentProof' || table === 'payoutProof') {
        prisma[table].findFirst
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce({ id: 'prior-transfer' });
      } else {
        prisma[table].findUnique.mockResolvedValueOnce({
          paymentId: 'other-payment',
          id: 'prior-transfer',
        });
      }
      await expect(service.submitProof(payer, payment.id, proof)).rejects.toMatchObject({
        response: { code: 'DUPLICATE_TRANSACTION_REF' },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );
});

describe('PaymentsService transfer instructions', () => {
  it.each(['PENDING', 'PROOF_SUBMITTED', 'REJECTED'])(
    'reports unavailable QR data for %s payments',
    async (status) => {
      const { service, payment, vietQr } = fixture();
      payment.status = status;
      vietQr.buildForPayment.mockReturnValue({ qr: null });
      await expect(
        service.getQr(payer, payment.id, { format: 'json', size: 512 }),
      ).rejects.toMatchObject({ response: { code: 'VIETQR_UNAVAILABLE' } });
    },
  );
  it('only presigns files linked to the payment, including historical single-file proofs', async () => {
    const { service, payment, files } = fixture();
    payment.proofs = [{ fileObjectId: 'legacy', files: [{ fileObjectId: 'attachment' }] }];
    await expect(service.downloadProofFile(payer, payment.id, 'legacy')).resolves.toHaveProperty(
      'url',
    );
    await expect(
      service.downloadProofFile(payer, payment.id, 'attachment', 'thumbnail'),
    ).resolves.toHaveProperty('url');
    await expect(service.downloadProofFile(payer, payment.id, 'unlinked')).rejects.toMatchObject({
      status: 404,
    });
    expect(files.presignAuthorized.mock.calls).toEqual([
      [payer, 'legacy', 'original'],
      [payer, 'attachment', 'thumbnail'],
    ]);
  });

  it.each([
    [{ status: 'REJECTED', dueAt: new Date(0) }, 'PAYMENT_EXPIRED'],
    [{ status: 'APPROVED' }, 'INVALID_PAYMENT_STATE'],
  ])('withholds QR instructions in state %o', async (state, code) => {
    const { service, payment, vietQr } = fixture();
    Object.assign(payment, state);
    await expect(
      service.getQr(payer, payment.id, { format: 'json', size: 512 }),
    ).rejects.toMatchObject({ response: { code } });
    expect(vietQr.buildForPayment).not.toHaveBeenCalled();
  });

  it('returns a PNG only after generating it from the payment QR payload', async () => {
    const { service, payment, vietQr } = fixture();
    const png = Buffer.from('png');
    vietQr.buildForPayment.mockReturnValue({ qr: { payload: 'vietqr-payload' } });
    vietQr.renderPngForPayload.mockResolvedValue(png);
    await expect(service.getQr(payer, payment.id, { format: 'png', size: 256 })).resolves.toEqual({
      contentType: 'image/png',
      body: png,
    });
    expect(vietQr.renderPngForPayload).toHaveBeenCalledWith('vietqr-payload', 256);
  });
});

describe('PaymentsService order payment requests', () => {
  const order = {
    id: 'order',
    orderNo: 'CVC-ORD-000123',
    buyerId: payer.sub,
    supplierId: 'supplier',
    currency: 'VND',
    totalAmount: new Prisma.Decimal('5000'),
    depositAmount: null,
  };

  it.each([
    ['SAMPLE_FEE', 'SAMPLING', 'FEE', '300'],
    ['DEPOSIT', 'CONTRACT', 'DEPOSIT', '5000'],
    ['FINAL', 'FINAL_PAYMENT', 'OTHER', '5000'],
  ] as const)(
    'creates a %s request using the applicable receiving purpose',
    async (kind, status, purpose, amount) => {
      const { service, payment, prisma, receiving } = fixture();
      prisma.order.findUnique.mockResolvedValue({ ...order, status });
      prisma.sample.findFirst.mockResolvedValue({ feeAmount: new Prisma.Decimal('300') });
      prisma.payment.findUnique.mockResolvedValue(null);
      prisma.payment.create.mockImplementation(async ({ data }) => ({ ...payment, ...data }));
      prisma.$transaction.mockImplementation(async (callback) => callback(prisma));
      await expect(
        service.create(payer, order.id, { kind, note: 'Requested transfer' }),
      ).resolves.toMatchObject({ amount: new Prisma.Decimal(amount), reused: false });
      expect(receiving.resolveActiveForPurpose).toHaveBeenCalledWith(purpose);
      expect(prisma.orderEvent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ orderId: order.id, type: 'payment.requested' }),
        }),
      );
      if (kind === 'SAMPLE_FEE')
        expect(prisma.payment.aggregate).toHaveBeenCalledWith(
          expect.objectContaining({ where: expect.objectContaining({ kind: 'SAMPLE_FEE' }) }),
        );
    },
  );

  it.each(['SAMPLE_FEE', 'DEPOSIT', 'FINAL'] as const)(
    'blocks %s requests in the production stage',
    async (kind) => {
      const { service, prisma } = fixture();
      prisma.order.findUnique.mockResolvedValue({ ...order, status: 'PRODUCTION' });
      await expect(service.create(payer, order.id, { kind })).rejects.toMatchObject({
        response: { code: 'ORDER_NOT_READY_FOR_PAYMENT' },
      });
      expect(prisma.payment.create).not.toHaveBeenCalled();
    },
  );

  it('charges no sample fee without an agreed amount and requires an official receiving account', async () => {
    const { service, prisma, receiving } = fixture();
    prisma.order.findUnique.mockResolvedValue({ ...order, status: 'SAMPLING' });
    prisma.sample.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ feeAmount: new Prisma.Decimal('300') });
    await expect(service.create(payer, order.id, { kind: 'SAMPLE_FEE' })).rejects.toMatchObject({
      response: { code: 'PAYMENT_ALREADY_COVERED' },
    });
    receiving.resolveActiveForPurpose.mockResolvedValueOnce(null);
    await expect(service.create(payer, order.id, { kind: 'SAMPLE_FEE' })).rejects.toMatchObject({
      response: { code: 'NO_RECEIVING_ACCOUNT' },
    });
    expect(prisma.payment.create).not.toHaveBeenCalled();
  });

  it('prevents a supplier from creating a buyer payment request and hides the order from other buyers', async () => {
    const { service, prisma } = fixture();
    prisma.order.findUnique.mockResolvedValue({ ...order, status: 'SAMPLING' });
    prisma.supplierAccount.findUnique.mockResolvedValueOnce({ supplierId: order.supplierId });
    await expect(
      service.create({ ...payer, sub: 'supplier-user', role: 'supplier' }, order.id, {
        kind: 'SAMPLE_FEE',
      }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.create({ ...payer, sub: 'other-buyer' }, order.id, { kind: 'SAMPLE_FEE' }),
    ).rejects.toMatchObject({ status: 404 });
    expect(prisma.payment.create).not.toHaveBeenCalled();
  });
});

describe('PaymentsService payment review', () => {
  const finance = { ...payer, sub: 'finance', role: 'admin' };

  it('fetches finance review filters and includes the purchasing or retail application context', async () => {
    const { service, payment, prisma } = fixture();
    prisma.$transaction.mockImplementation(async (queries: Array<Promise<unknown>>) =>
      Promise.all(queries),
    );
    prisma.payment.findMany.mockResolvedValueOnce([
      { ...payment, id: 'purchase-payment', purposeId: 'purchase' },
      { ...payment, id: 'retail-payment', purposeType: 'retail_registration', purposeId: 'retail' },
      { ...payment, id: 'legacy-payment', purposeType: 'fee', purposeId: null },
    ]);
    prisma.participation.findMany.mockResolvedValueOnce([
      {
        id: 'purchase',
        status: 'PENDING_PAYMENT',
        unitsBought: 2,
        campaign: { id: 'campaign', name: 'Campaign', stage: 'OPEN' },
      },
    ]);
    prisma.retailRegistration.findMany.mockResolvedValueOnce([
      {
        id: 'retail',
        registrationNo: 'RTL',
        quantity: 3,
        listing: { product: { name: 'Product' } },
        store: { name: 'Store' },
      },
    ]);
    const result = await service.listForAdmin({ page: 1, limit: 10 });
    expect(prisma.payment.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: {} }));
    expect(result.items).toMatchObject([
      {
        id: 'purchase-payment',
        participation: { campaignId: 'campaign', unitsBought: 2 },
        retailRegistration: null,
      },
      {
        id: 'retail-payment',
        participation: null,
        retailRegistration: { productName: 'Product', storeName: 'Store', quantity: 3 },
      },
      { id: 'legacy-payment', order: null, participation: null, retailRegistration: null },
    ]);
    await service.listForAdmin({
      page: 2,
      limit: 10,
      purposeType: 'order',
      orderId: 'order',
      overdueOnly: true,
      awaitingSecondApproval: true,
    });
    expect(prisma.payment.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        skip: 10,
        take: 10,
        where: {
          AND: expect.arrayContaining([
            { purposeType: 'order' },
            { purposeType: 'order', purposeId: 'order' },
            { status: 'PROOF_SUBMITTED', requiresSecondApproval: true, approvalCount: 1 },
          ]),
        },
      }),
    );
  });

  it('does not reopen a payable request or an expired request superseded by a paid one', async () => {
    const { service, payment, prisma } = fixture();
    const input = { extendHours: 24, reason: 'Bank transfer arrived late' };
    await expect(service.reopenExpired(finance, payment.id, input)).rejects.toMatchObject({
      response: { code: 'PAYMENT_NOT_EXPIRED' },
    });
    payment.status = 'EXPIRED';
    prisma.payment.findFirst.mockResolvedValueOnce({
      id: 'replacement',
      paymentNo: 'PAY-02',
      status: 'APPROVED',
    });
    await expect(service.reopenExpired(finance, payment.id, input)).rejects.toMatchObject({
      response: { code: 'PAYMENT_ALREADY_SUPERSEDED' },
    });
    expect(prisma.payment.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ purposeId: payment.purposeId, id: { not: payment.id } }),
      }),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('reminds each finance administrator once about overdue reviews', async () => {
    const { service, prisma, notifications } = fixture();
    const now = new Date('2026-01-02T12:00:00Z');
    await expect(service.remindOverdueReviews(now)).resolves.toEqual({ reminded: 0 });
    expect(notifications.emit).not.toHaveBeenCalled();
    prisma.payment.findMany.mockResolvedValueOnce([{ id: 'late', paymentNo: 'PAY-LATE' }]);
    prisma.userRole.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ userId: finance.sub }, { userId: finance.sub }]);
    await expect(service.remindOverdueReviews(now)).resolves.toEqual({ reminded: 1 });
    expect(prisma.payment.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['late'] } },
      data: { lastSlaRemindedAt: now },
    });
    expect(notifications.emit.mock.calls).toEqual([
      ['payment.review_overdue', finance.sub, { count: 1, slaHours: 2, paymentNos: 'PAY-LATE' }],
    ]);
  });
});

describe('PaymentsService participation and retail deposit approval', () => {
  const finance = { ...payer, sub: 'finance', role: 'admin' };

  function retailFixture() {
    const context = fixture();
    const { prisma, payment } = context;
    const registration = {
      id: 'registration',
      registrationNo: 'RTL-01',
      userId: payer.sub,
      status: 'PENDING_DEPOSIT',
      listing: { product: { name: 'Product' } },
      store: { name: 'Store' },
    };
    Object.assign(payment, {
      status: 'PROOF_SUBMITTED',
      purposeType: 'retail_registration',
      purposeId: registration.id,
      proofs: [{ fileObjectId: 'proof', files: [] }],
    });
    prisma.retailRegistration.findUnique.mockResolvedValue(registration);
    prisma.$transaction.mockImplementation(async (execute) => execute(prisma));
    prisma.payment.findUnique.mockImplementation(async ({ where }) => (where.id ? payment : null));
    prisma.payment.create.mockResolvedValue({ id: 'balance-payment' });
    prisma.payment.findUniqueOrThrow.mockResolvedValue({
      ...payment,
      id: 'balance-payment',
      amount: new Prisma.Decimal('400'),
      status: 'AWAITING_PROOF',
    });
    return { ...context, registration };
  }

  it.each([1000, 600])(
    'credits the verified %s and treats the registration according to the remaining deposit',
    async (receivedAmount) => {
      const { service, registration, payment, prisma, ledger } = retailFixture();
      const result = await service.approve(finance, payment.id, { receivedAmount });
      const received = new Prisma.Decimal(receivedAmount);
      expect(result.ledgerTransactionId).toBe('ledger-deposit');
      expect(ledger.post).toHaveBeenCalledWith(
        prisma,
        expect.objectContaining({
          idempotencyKey: `retail-deposit:${payment.id}`,
          lines: [
            expect.objectContaining({ side: 'DEBIT', amount: received }),
            expect.objectContaining({ side: 'CREDIT', amount: received }),
          ],
        }),
      );
      expect(prisma.wallet.updateMany).toHaveBeenCalledWith({
        where: { userId: registration.userId },
        data: { balance: { increment: received } },
      });
      if (receivedAmount === 1000) {
        expect(result.followUp).toBeNull();
        expect(prisma.retailRegistration.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({ data: expect.objectContaining({ status: 'ACTIVE' }) }),
        );
        expect(prisma.payment.create).not.toHaveBeenCalled();
      } else {
        expect(result.followUp).toMatchObject({ id: 'balance-payment' });
        expect(prisma.payment.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              amount: new Prisma.Decimal('400'),
              purposeId: registration.id,
            }),
          }),
        );
        expect(prisma.retailRegistration.updateMany).not.toHaveBeenCalled();
      }
    },
  );

  it('rejects overpayment, stale registration, and already posted entries', async () => {
    const { service, payment, registration, prisma, ledger } = retailFixture();
    await expect(
      service.approve(finance, payment.id, { receivedAmount: 1001 }),
    ).rejects.toMatchObject({ response: { code: 'RECEIVED_ABOVE_REQUESTED' } });
    prisma.retailRegistration.findUnique.mockResolvedValueOnce({
      ...registration,
      status: 'ACTIVE',
    });
    await expect(
      service.approve(finance, payment.id, { receivedAmount: 1000 }),
    ).rejects.toMatchObject({ response: { code: 'RETAIL_NOT_AWAITING_DEPOSIT' } });
    ledger.post.mockResolvedValueOnce({ alreadyPosted: true });
    await expect(
      service.approve(finance, payment.id, { receivedAmount: 1000 }),
    ).rejects.toMatchObject({ response: { code: 'PAYMENT_ALREADY_POSTED' } });
    expect(prisma.wallet.updateMany).not.toHaveBeenCalled();
  });

  function participationFixture() {
    const context = retailFixture();
    const { prisma, payment } = context;
    const participation = {
      id: 'participant-order',
      userId: payer.sub,
      campaignId: 'lot',
      status: 'PENDING_PAYMENT',
      amountPaid: new Prisma.Decimal('200'),
      unitsBought: 3,
      campaign: { name: 'Test lot', costPrice: new Prisma.Decimal('400'), stage: 'OPEN' },
    };
    Object.assign(payment, { purposeType: 'participation', purposeId: participation.id });
    prisma.participation.findUnique.mockResolvedValue(participation);
    return { ...context, participation };
  }

  it.each([1000, 600])(
    'accounts for the existing payment toward a lot when approving %s',
    async (receivedAmount) => {
      const { service, payment, participation, prisma, ledger } = participationFixture();
      const approved = await service.approve(finance, payment.id, { receivedAmount });
      const full = receivedAmount === 1000;
      expect(approved).toMatchObject({
        participationStatus: full ? 'ACTIVE' : 'PENDING_PAYMENT',
        followUp: full ? null : expect.objectContaining({ id: 'balance-payment' }),
      });
      expect(prisma.participation.updateMany).toHaveBeenCalledWith({
        where: { id: participation.id, status: 'PENDING_PAYMENT' },
        data: full
          ? { amountPaid: new Prisma.Decimal('1200'), status: 'ACTIVE', paidAt: expect.any(Date) }
          : { amountPaid: new Prisma.Decimal('800') },
      });
      expect(ledger.post).toHaveBeenCalledWith(
        prisma,
        expect.objectContaining({ idempotencyKey: `participation-payment:${payment.id}` }),
      );
      if (!full)
        expect(prisma.payment.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              amount: new Prisma.Decimal('400'),
              purposeId: participation.id,
            }),
          }),
        );
    },
  );

  it('requires an active purchasing account for the remaining balance and rejects a lost participation race', async () => {
    const { service, payment, prisma, receiving } = participationFixture();
    receiving.resolveActiveForPurpose.mockResolvedValueOnce(null);
    await expect(
      service.approve(finance, payment.id, { receivedAmount: 600 }),
    ).rejects.toMatchObject({ response: { code: 'NO_RECEIVING_ACCOUNT' } });
    prisma.participation.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      service.approve(finance, payment.id, { receivedAmount: 1000 }),
    ).rejects.toMatchObject({ response: { code: 'PARTICIPATION_CHANGED' } });
    expect(prisma.payment.create).not.toHaveBeenCalled();
    expect(prisma.campaignStageLog.create).not.toHaveBeenCalled();
  });

  it('requires a different reviewer to confirm the same amount at the second layer', async () => {
    const { service, prisma, payment, ledger } = participationFixture();
    const first = { ...finance, sub: 'other-finance' };
    Object.assign(payment, {
      approvalCount: 1,
      requiresSecondApproval: true,
      firstApprovedById: first.sub,
      firstApprovedAmount: new Prisma.Decimal('1000'),
      verificationChecklist: { layer1: { checkedById: first.sub } },
    });
    await expect(
      service.approve(first, payment.id, { receivedAmount: 1000 }),
    ).rejects.toMatchObject({ response: { code: 'PAYMENT_SECOND_APPROVER_REQUIRED' } });
    await expect(
      service.approve(finance, payment.id, { receivedAmount: 999 }),
    ).rejects.toMatchObject({ response: { code: 'APPROVAL_AMOUNT_MISMATCH' } });
    expect(ledger.post).not.toHaveBeenCalled();
    await expect(
      service.approve(finance, payment.id, { receivedAmount: 1000 }),
    ).resolves.toMatchObject({ awaitingSecondApproval: false });
    expect(prisma.payment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: payment.id, approvalCount: 1, status: 'PROOF_SUBMITTED' },
        data: expect.objectContaining({
          approvalCount: 2,
          secondApprovedById: finance.sub,
          verificationChecklist: expect.objectContaining({
            layer1: { checkedById: first.sub },
            layer2: expect.objectContaining({ checkedById: finance.sub }),
          }),
        }),
      }),
    );
    expect(ledger.post).toHaveBeenCalledTimes(1);
  });

  const checklist = {
    correctReceivingAccount: true,
    correctAmount: true,
    correctReference: true,
    validTransferTime: true,
    uniqueProofImage: true,
    settledInBankStatement: true,
  };
  it.each(Object.keys(checklist) as Array<keyof typeof checklist>)(
    'blocks approval when reconciliation omits %s',
    async (missing) => {
      const { service, payment, prisma, ledger } = participationFixture();
      await expect(
        service.approve(finance, payment.id, {
          receivedAmount: 1000,
          checklist: { ...checklist, [missing]: false },
        }),
      ).rejects.toMatchObject({ response: { code: 'CHECKLIST_INCOMPLETE' } });
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(ledger.post).not.toHaveBeenCalled();
    },
  );
});
