import { Prisma } from '@prisma/client';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { ReconciliationService } from './reconciliation.service';

const finance: AccessPayload = {
  sub: 'finance',
  role: 'admin',
  sid: 'session',
  email: 'finance@cvc.test',
};
const decimal = (amount: string) => new Prisma.Decimal(amount);

function fixture() {
  const item = {
    id: 'exception',
    status: 'OPEN',
    kind: 'MISMATCH',
    refType: 'payment',
    refId: 'payment',
    detail: { bankLineId: 'line' },
  };
  const payment = {
    id: 'payment',
    paymentNo: 'PAY-01',
    userId: 'buyer',
    currency: 'VND',
    status: 'APPROVED',
    amount: decimal('100'),
  };
  const line = { id: 'line', status: 'UNMATCHED', amount: decimal('100') };
  const tx = {
    ledgerTransaction: { findFirst: jest.fn().mockResolvedValue({ id: 'posting' }) },
    wallet: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ balance: decimal('100'), heldBalance: decimal('10') }),
    },
  };
  const prisma = {
    bankStatementImport: {
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    bankStatementLine: {
      findUnique: jest.fn().mockResolvedValue(line),
      findFirst: jest.fn().mockResolvedValue(null),
      update: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    reconciliationItem: {
      findUnique: jest.fn().mockResolvedValue(item),
      findMany: jest.fn().mockResolvedValue([]),
      groupBy: jest.fn().mockResolvedValue([]),
      createMany: jest.fn(),
    },
    payment: {
      findUnique: jest.fn().mockResolvedValue(payment),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      updateMany: jest.fn(),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    userRole: {
      findMany: jest.fn().mockResolvedValue([{ userId: finance.sub }, { userId: finance.sub }]),
    },
    payout: {
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
    },
    withdrawal: {
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
    },
    reconciliationRun: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ id: 'run' }),
      update: jest.fn().mockResolvedValue({ id: 'run' }),
      findUnique: jest.fn().mockResolvedValue({ id: 'run', items: [] }),
    },
    $transaction: jest.fn(async (execute: (client: typeof tx) => Promise<unknown>) => execute(tx)),
  };
  const ledger = { post: jest.fn() };
  const wallet = { credit: jest.fn() };
  const notifications = { emit: jest.fn() };
  const settings = { get: jest.fn().mockResolvedValue(undefined) };
  const audit = { log: jest.fn() };
  const service = new ReconciliationService(
    prisma as never,
    ledger as never,
    wallet as never,
    {} as never,
    notifications as never,
    settings as never,
    audit as never,
  );
  return {
    service,
    prisma,
    tx,
    ledger,
    wallet,
    item,
    line,
    payment,
    notifications,
    settings,
    audit,
  };
}

describe('ReconciliationService matching', () => {
  const transactionDate = new Date('2026-01-02');

  it.each(['payout', 'withdrawal'] as const)(
    'matches one outbound %s only and flags the repeated reference',
    async (type) => {
      const { prisma, service } = fixture();
      const line = {
        id: 'first',
        lineNo: 1,
        description: '',
        transactionDate,
        reference: 'TRANSFER-001',
        amount: decimal('-300'),
        matchedPaymentId: null,
        matchedPayoutId: null,
        matchedWithdrawalId: null,
      };
      prisma.bankStatementImport.findUnique.mockResolvedValueOnce({
        id: 'statement',
        lines: [line, { ...line, id: 'repeated', lineNo: 2 }],
      });
      prisma[type].findFirst.mockResolvedValue({
        id: 'document',
        payoutNo: 'PAYOUT-01',
        withdrawalNo: 'WITHDRAW-01',
        amount: decimal('300'),
        currency: 'VND',
        status: 'COMPLETED',
        paidAt: transactionDate,
        wallet: { userId: 'payee' },
      });
      await expect(service.run(finance, { importId: 'statement' })).resolves.toHaveProperty(
        'id',
        'run',
      );
      const matchedField = type === 'payout' ? 'matchedPayoutId' : 'matchedWithdrawalId';
      expect(prisma.bankStatementLine.update).toHaveBeenCalledTimes(1);
      expect(prisma.bankStatementLine.update).toHaveBeenCalledWith({
        where: { id: line.id },
        data: expect.objectContaining({ status: 'MATCHED', [matchedField]: 'document' }),
      });
      expect(prisma.reconciliationItem.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            kind: 'DUPLICATE',
            refType: type,
            refId: 'document',
            detail: expect.objectContaining({ bankLineId: 'repeated' }),
          }),
        ],
      });
    },
  );

  it('stores a failed run when storage returns an error during matching', async () => {
    const { prisma, service } = fixture();
    prisma.bankStatementImport.findUnique.mockResolvedValueOnce({
      id: 'statement',
      lines: [{ transactionDate }],
    });
    const failure = new Error('Database lookup failed');
    prisma.payout.findMany.mockRejectedValueOnce(failure);
    await expect(service.run(finance, { importId: 'statement' })).rejects.toThrow(failure);
    expect(prisma.reconciliationRun.update).toHaveBeenCalledWith({
      where: { id: 'run' },
      data: expect.objectContaining({ status: 'FAILED', summary: { error: failure.message } }),
    });
    expect(prisma.reconciliationItem.createMany).not.toHaveBeenCalled();
  });
});

describe('ReconciliationService reporting', () => {
  const now = new Date('2026-01-03T00:00:00Z');

  it('paginates matched statement lines and preserves each document type', async () => {
    const { service, prisma, line } = fixture();
    prisma.bankStatementImport.findUnique.mockResolvedValue({ id: 'statement' });
    prisma.bankStatementLine.count.mockResolvedValue(3);
    const matched = {
      ...line,
      status: 'MATCHED',
      matchedPaymentId: null,
      matchedPayoutId: null,
      matchedWithdrawalId: null,
    };
    const rows = [
      { ...matched, matchedPaymentId: 'payment' },
      { ...matched, matchedPayoutId: 'payout', amount: decimal('-100') },
      { ...matched, matchedWithdrawalId: 'withdrawal', amount: decimal('-100') },
    ];
    prisma.bankStatementLine.findMany.mockResolvedValue(rows);
    prisma.bankStatementLine.groupBy.mockResolvedValue([
      { status: 'MATCHED', _count: { _all: 3 } },
    ]);
    const query = { page: 2, limit: 3, status: 'MATCHED' as const };
    await expect(service.listLines('statement', query)).resolves.toMatchObject({
      page: 2,
      total: 3,
      items: [
        { matched: { type: 'payment', id: 'payment' }, direction: 'IN' },
        { matched: { type: 'payout', id: 'payout' }, direction: 'OUT' },
        { matched: { type: 'withdrawal', id: 'withdrawal' }, direction: 'OUT' },
      ],
    });
    await expect(service.getImport('statement', query)).resolves.toMatchObject({
      counts: { matched: 3, unmatched: 0, ignored: 0 },
      lines: { total: 3, page: 2 },
    });
    expect(prisma.bankStatementLine.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { importId: 'statement', status: 'MATCHED' },
        skip: 3,
        take: 3,
      }),
    );
  });

  it('exports legacy discrepancies with missing metadata as a readable CSV', async () => {
    const { service, prisma, item } = fixture();
    prisma.reconciliationRun.findUnique.mockResolvedValueOnce({
      id: 'run',
      summary: null,
      import: null,
      items: [
        { ...item, refType: null, refId: null, detail: null },
        { ...item, detail: { description: 'CVC, "test"', resolution: { reason: 'Closed' } } },
      ],
    });
    const csv = await service.report('run', 'csv');
    expect(csv).toMatchObject({ body: expect.stringContaining('# run: 0 dòng, khớp 0, lệch 2') });
    expect(csv).toMatchObject({ body: expect.stringContaining('"CVC, ""test"""') });
  });

  it('returns 404 for missing statements, runs and discrepancies', async () => {
    const { service, prisma } = fixture();
    const query = { page: 1, limit: 10 };
    await expect(service.listLines('missing', query)).rejects.toMatchObject({ status: 404 });
    await expect(service.getImport('missing', query)).rejects.toMatchObject({ status: 404 });
    await expect(service.run(finance, { importId: 'missing' })).rejects.toMatchObject({
      status: 404,
    });
    prisma.reconciliationRun.findUnique.mockResolvedValueOnce(null);
    await expect(service.report('missing', 'json')).rejects.toMatchObject({ status: 404 });
    prisma.reconciliationItem.findUnique.mockResolvedValueOnce(null);
    await expect(service.getItem('missing')).rejects.toMatchObject({ status: 404 });
  });

  it('reports a missing statement but no proof alert when the queues are empty', async () => {
    const { service, notifications, settings } = fixture();
    settings.get.mockResolvedValue(Number.NaN);
    await expect(service.getAlerts(now)).resolves.toMatchObject({
      statementUploadStatus: { isStale: true, staleHoursThreshold: 24, hoursSinceLastImport: null },
      suspectedFakeProofs: { count: 0, severity: 'NONE', highlightColor: null },
      openDiscrepancies: { total: 0 },
    });
    await expect(service.scanSuspectedFakeProofs(now)).resolves.toEqual({
      detected: 0,
      alertedAdmins: 0,
      paymentNos: [],
    });
    await expect(service.dailyReminder()).resolves.toEqual({ sent: 0, openItems: 0 });
    await expect(service.sendDailyDiscrepancyReport(now)).resolves.toEqual({
      sent: 0,
      openItems: 0,
      suspectedFakeCount: 0,
    });
    expect(notifications.emit).not.toHaveBeenCalled();
  });

  it('reminds finance once when a statement reaches the configured age', async () => {
    const { service, prisma, settings, notifications } = fixture();
    const latest = new Date('2026-01-02T12:00:00Z');
    settings.get.mockResolvedValueOnce(24).mockResolvedValueOnce(12);
    prisma.bankStatementImport.findFirst.mockResolvedValue({ createdAt: latest });
    await expect(service.remindStatementUpload(now)).resolves.toEqual({
      reminded: 0,
      isStale: false,
      lastImportedAt: latest.toISOString(),
    });
    await expect(service.remindStatementUpload(now)).resolves.toEqual({
      reminded: 1,
      isStale: true,
      lastImportedAt: latest.toISOString(),
    });
    expect(notifications.emit.mock.calls).toEqual([
      [
        'reconciliation.statement_upload_reminder',
        finance.sub,
        { staleHours: 12, lastImportedAt: latest.toISOString() },
      ],
    ]);
  });

  it('reports each discrepancy category and emits one alert for a payment missing a bank line', async () => {
    const { service, prisma, payment, notifications, audit } = fixture();
    const grouped = ['MISSING', 'MISMATCH', 'DUPLICATE', 'WRONG_REFERENCE', 'UNMATCHED'].map(
      (kind) => ({ kind, _count: { _all: 2 } }),
    );
    prisma.reconciliationItem.groupBy.mockResolvedValue(grouped);
    prisma.payment.count.mockResolvedValue(1);
    prisma.payment.findMany.mockResolvedValue([{ ...payment, confirmedAt: null }]);
    await expect(service.getAlerts(now)).resolves.toMatchObject({
      suspectedFakeProofs: { severity: 'CRITICAL', items: [{ paymentId: payment.id, ageDays: 2 }] },
      openDiscrepancies: {
        total: 10,
        byKind: { MISSING: 2, MISMATCH: 2, DUPLICATE: 2, WRONG_REFERENCE: 2, UNMATCHED: 2 },
      },
    });
    await expect(service.scanSuspectedFakeProofs(now)).resolves.toEqual({
      detected: 1,
      alertedAdmins: 1,
      paymentNos: ['PAY-01'],
    });
    await expect(service.sendDailyDiscrepancyReport(now)).resolves.toEqual({
      sent: 1,
      openItems: 10,
      suspectedFakeCount: 1,
    });
    expect(prisma.payment.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [payment.id] } },
      data: { fakeProofAlertedAt: now },
    });
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ entityId: payment.id }));
    expect(notifications.emit.mock.calls.map(([event, recipient]) => [event, recipient])).toEqual([
      ['reconciliation.fake_proof_alert', finance.sub],
      ['reconciliation.daily_discrepancy_report', finance.sub],
    ]);
  });
});

describe('ReconciliationService safeguards', () => {
  it.each([
    ['csv', '', 'BANK_STATEMENT_EMPTY'],
    ['xlsx', Buffer.from('invalid workbook').toString('base64'), 'BANK_STATEMENT_PARSE_FAILED'],
    ['csv', 'Date,Amount\n2026-01-01,0', 'BANK_STATEMENT_EMPTY'],
  ])('rejects unusable %s input before writing an import', async (ext, content, code) => {
    const { service, prisma } = fixture();
    await expect(
      service.importStatement(finance, {
        fileName: `statement.${ext}`,
        content,
        encoding: ext === 'xlsx' ? 'base64' : 'utf8',
      }),
    ).rejects.toMatchObject({ response: { code } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('returns the prior import ID for duplicate statement content', async () => {
    const { service, prisma } = fixture();
    prisma.bankStatementImport.findUnique.mockResolvedValueOnce({
      id: 'prior',
      fileName: 'prior.csv',
    });
    await expect(
      service.importStatement(finance, {
        fileName: 'renamed.csv',
        content: 'Date,Amount\n2026-01-01,500',
        encoding: 'utf8',
      }),
    ).rejects.toMatchObject({ response: { code: 'BANK_STATEMENT_DUPLICATE', importId: 'prior' } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    ['99', false, 'RECONCILIATION_AMOUNT_MISMATCH'],
    ['-100', false, 'RECONCILIATION_DIRECTION_MISMATCH'],
    ['100', true, 'RECONCILIATION_ALREADY_MATCHED'],
  ])(
    'rejects an invalid manual match (amount %s, duplicate %s)',
    async (amount, duplicate, code) => {
      const { service, prisma, item, line } = fixture();
      line.amount = decimal(amount);
      if (duplicate) prisma.bankStatementLine.findFirst.mockResolvedValueOnce({ id: 'other-line' });
      await expect(
        service.assign(finance, item.id, {
          bankLineId: line.id,
          targetType: 'payment',
          targetId: 'payment',
        }),
      ).rejects.toMatchObject({ response: { code } });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it.each(['payment', 'payout', 'withdrawal'] as const)(
    'rejects manual matches to a missing %s',
    async (targetType) => {
      const { service, prisma, item, line } = fixture();
      prisma[targetType].findUnique.mockResolvedValueOnce(null);
      await expect(
        service.assign(finance, item.id, { bankLineId: line.id, targetType, targetId: 'missing' }),
      ).rejects.toMatchObject({ status: 404 });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('requires a linked ledger posting and enough available wallet balance to reverse it', async () => {
    const { service, ledger, tx, item } = fixture();
    tx.ledgerTransaction.findFirst.mockResolvedValueOnce(null);
    await expect(service.reverse(finance, item.id, 'Entered incorrectly')).rejects.toMatchObject({
      response: { code: 'RECONCILIATION_NO_LEDGER_ENTRY' },
    });
    await expect(service.reverse(finance, item.id, 'Entered incorrectly')).rejects.toMatchObject({
      response: { code: 'WALLET_INSUFFICIENT_FOR_REVERSAL' },
    });
    expect(ledger.post).not.toHaveBeenCalled();
  });

  it('rejects an excess refund when the bank and approved amounts agree', async () => {
    const { service, wallet, item, prisma } = fixture();
    await expect(service.refundExcess(finance, item.id, {})).rejects.toMatchObject({
      response: { code: 'RECONCILIATION_NO_EXCESS' },
    });
    expect(wallet.credit).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each(['refundExcess', 'resolveDuplicate'] as const)(
    'requires an open, linked bank line for %s',
    async (method) => {
      const { service, prisma, item, wallet } = fixture();
      const correctKind = method === 'refundExcess' ? 'MISMATCH' : 'DUPLICATE';
      const notEligible =
        method === 'refundExcess'
          ? 'RECONCILIATION_NOT_OVERPAYMENT'
          : 'RECONCILIATION_NOT_DUPLICATE_PAYMENT';
      item.status = 'RESOLVED';
      await expect(service[method](finance, item.id, {})).rejects.toMatchObject({
        response: { code: 'RECONCILIATION_ITEM_CLOSED' },
      });
      item.status = 'OPEN';
      item.kind = 'UNMATCHED';
      await expect(service[method](finance, item.id, {})).rejects.toMatchObject({
        response: { code: notEligible },
      });
      item.kind = correctKind;
      prisma.reconciliationItem.findUnique.mockResolvedValueOnce({ ...item, refId: null });
      await expect(service[method](finance, item.id, {})).rejects.toMatchObject({
        response: { code: notEligible },
      });
      prisma.reconciliationItem.findUnique.mockResolvedValueOnce({ ...item, detail: ['legacy'] });
      await expect(service[method](finance, item.id, {})).rejects.toMatchObject({
        response: { code: 'RECONCILIATION_NO_BANK_LINE' },
      });
      prisma.bankStatementLine.findUnique.mockResolvedValueOnce(null);
      await expect(service[method](finance, item.id, {})).rejects.toMatchObject({
        response: { code: 'RECONCILIATION_NOT_FOUND' },
      });
      prisma.payment.findUnique.mockResolvedValueOnce(null);
      await expect(service[method](finance, item.id, {})).rejects.toMatchObject({
        response: { code: 'RECONCILIATION_NOT_FOUND' },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(wallet.credit).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['MATCHED', '100', 'RECONCILIATION_ALREADY_MATCHED'],
    ['UNMATCHED', '-100', 'RECONCILIATION_DIRECTION_MISMATCH'],
  ])(
    'rejects duplicate credits when the bank line is %s with amount %s',
    async (status, amount, code) => {
      const { service, wallet, item, line, prisma } = fixture();
      item.kind = 'DUPLICATE';
      line.status = status;
      line.amount = decimal(amount);
      await expect(service.resolveDuplicate(finance, item.id, {})).rejects.toMatchObject({
        response: { code },
      });
      expect(wallet.credit).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );
});
