import { Prisma } from '@prisma/client';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import type { LedgerLine } from '../common/ledger/ledger.service';
import type { CreateFxSettlementInput } from './fx.dto';
import { FxService } from './fx.service';

const finance: AccessPayload = {
  sub: 'finance',
  role: 'admin',
  sid: 'session',
  email: 'finance@cvc.test',
};
const checklist = {
  matchedVoucher: true,
  matchedLockedRate: true,
  matchedForeignAmount: true,
  matchedQuoteAmount: true,
  matchedCounterparty: true,
};
const decimal = (value: string) => new Prisma.Decimal(value);

function fixture(
  direction: 'OUTBOUND' | 'INBOUND',
  quoteCurrency: string,
  feeCurrency: string | null,
) {
  const settlement = {
    id: 'settlement',
    settlementNo: 'FX-01',
    direction,
    status: 'PENDING_APPROVAL',
    baseCurrency: 'CNY',
    quoteCurrency,
    foreignAmount: decimal('100'),
    quoteAmount: decimal('200'),
    feeAmount: decimal(feeCurrency ? '5' : '0'),
    feeCurrency,
    lockedRate: decimal('2'),
    exchangeRate: { rate: decimal('2') },
    createdById: 'other-admin',
    files: [],
  };
  const tx = {
    internationalSettlement: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn(),
    },
  };
  const prisma = {
    exchangeRate: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'rate',
        status: 'APPROVED',
        baseCode: 'CNY',
        quoteCode: quoteCurrency,
        rate: decimal('2'),
      }),
    },
    fileObject: { findMany: jest.fn().mockResolvedValue([]) },
    internationalSettlementFile: { findFirst: jest.fn().mockResolvedValue(null) },
    payoutProof: { findFirst: jest.fn().mockResolvedValue(null) },
    paymentProofFile: { findFirst: jest.fn().mockResolvedValue(null) },
    internationalSettlement: { findUnique: jest.fn().mockResolvedValue(settlement) },
    $transaction: jest.fn(async (execute: (client: typeof tx) => Promise<unknown>) => execute(tx)),
  };
  const ledger = {
    post: jest
      .fn()
      .mockResolvedValueOnce({ transactionId: 'base-post' })
      .mockResolvedValueOnce({ transactionId: 'quote-post' }),
  };
  const service = new FxService(
    prisma as never,
    ledger as never,
    { runAfter: jest.fn() } as never,
    {} as never,
    { get: jest.fn().mockResolvedValue(1) } as never,
    { emit: jest.fn() } as never,
    { log: jest.fn() } as never,
  );
  return { service, prisma, tx, ledger, settlement };
}

describe('FxService settlement postings', () => {
  it.each([
    ['INBOUND', 'VND', 'CNY', 'CVC-BANK-CNY', 'CVC-BANK'],
    ['INBOUND', 'USD', 'USD', 'CVC-BANK-CNY', 'CVC-BANK-USD'],
    ['OUTBOUND', 'USD', 'CNY', 'SUP-CNY-INTL', 'CVC-FX-CLEARING-USD'],
    ['OUTBOUND', 'VND', null, 'SUP-CNY-INTL', 'CVC-FX-CLEARING-VND'],
  ] as const)(
    'balances %s in CNY and %s with fee currency %s',
    async (direction, quote, fee, baseAccount, quoteAccount) => {
      const { service, settlement, ledger, tx } = fixture(direction, quote, fee);
      await service.reconcileSettlement(finance, settlement.id, { checklist });
      const postings = ledger.post.mock.calls.map(
        ([, posting]) =>
          posting as { currency: string; idempotencyKey: string; lines: LedgerLine[] },
      );
      expect(postings.map(({ currency, idempotencyKey }) => [currency, idempotencyKey])).toEqual([
        ['CNY', 'fx-base:settlement'],
        [quote, 'fx-quote:settlement'],
      ]);
      expect(postings.map(({ lines }) => lines[0].accountCode)).toEqual([
        baseAccount,
        quoteAccount,
      ]);
      for (const { currency, lines } of postings) {
        const sum = (side: LedgerLine['side']) =>
          lines
            .filter((line) => line.side === side)
            .reduce((total, line) => total.plus(line.amount), decimal('0'));
        expect(sum('DEBIT').eq(sum('CREDIT'))).toBe(true);
        expect(
          lines
            .filter((line) => line.accountType === 'EXPENSE')
            .map((line) => line.amount.toString()),
        ).toEqual(currency === fee ? ['5'] : []);
      }
      expect(tx.internationalSettlement.update).toHaveBeenCalledWith({
        where: { id: settlement.id },
        data: { baseLedgerTxId: 'base-post', quoteLedgerTxId: 'quote-post' },
      });
    },
  );

  it.each(Object.keys(checklist) as Array<keyof typeof checklist>)(
    'blocks posting when %s is unchecked',
    async (key) => {
      const { service, settlement, prisma, ledger } = fixture('INBOUND', 'VND', null);
      await expect(
        service.reconcileSettlement(finance, settlement.id, {
          checklist: { ...checklist, [key]: false },
        }),
      ).rejects.toMatchObject({ response: { code: 'FX_CHECKLIST_INCOMPLETE' } });
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(ledger.post).not.toHaveBeenCalled();
    },
  );

  it('does not post again when another reviewer already claimed the settlement', async () => {
    const { service, settlement, tx, ledger } = fixture('INBOUND', 'VND', null);
    tx.internationalSettlement.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      service.reconcileSettlement(finance, settlement.id, { checklist }),
    ).rejects.toMatchObject({ response: { code: 'INVALID_FX_SETTLEMENT_STATE' } });
    expect(ledger.post).not.toHaveBeenCalled();
  });
});

describe('FxService settlement vouchers', () => {
  const input: CreateFxSettlementInput = {
    direction: 'OUTBOUND',
    exchangeRateId: 'rate',
    foreignAmount: 100,
    feeAmount: 0,
    externalRef: 'FX-TRANS-001',
    transferredAt: new Date('2026-01-01'),
    fileObjectIds: ['voucher'],
    voucherKind: 'REMITTANCE_SLIP',
  };
  const voucher = {
    id: 'voucher',
    ownerId: finance.sub,
    status: 'READY',
    scanStatus: 'CLEAN',
    sha256: 'unique-voucher-hash',
    sizeBytes: 1024,
    declaredMime: 'application/pdf',
    detectedMime: null,
  };

  it.each([
    [[{ ...voucher, status: 'PENDING' }], 'FILE_NOT_READY'],
    [[{ ...voucher, scanStatus: 'INFECTED' }], 'FILE_NOT_READY'],
    [[{ ...voucher, detectedMime: 'text/plain' }], 'INVALID_VOUCHER_MIME'],
    [[{ ...voucher, sha256: null }], 'PROOF_FILE_UNHASHED'],
    [[voucher, { ...voucher, id: 'another-voucher' }], 'DUPLICATE_VOUCHER_FILE'],
  ])('blocks unsafe settlement evidence with %s', async (files, code) => {
    const { service, prisma } = fixture('OUTBOUND', 'VND', null);
    prisma.fileObject.findMany.mockResolvedValue(files);
    await expect(
      service.createSettlement(finance, { ...input, fileObjectIds: files.map((file) => file.id) }),
    ).rejects.toMatchObject({ response: { code } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each(['internationalSettlementFile', 'payoutProof', 'paymentProofFile'] as const)(
    'checks prior vouchers in %s',
    async (table) => {
      const { service, prisma } = fixture('OUTBOUND', 'USD', null);
      prisma.internationalSettlement.findUnique.mockResolvedValue(null);
      prisma.fileObject.findMany.mockResolvedValue([voucher]);
      prisma[table].findFirst.mockResolvedValue({ id: 'earlier-proof' });
      await expect(service.createSettlement(finance, input)).rejects.toMatchObject({
        response: { code: 'DUPLICATE_VOUCHER_FILE' },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['externalRef', 'DUPLICATE_FX_EXTERNAL_REF'],
    ['sha256', 'DUPLICATE_VOUCHER_FILE'],
  ])('maps concurrent uniqueness conflicts for %s', async (target, code) => {
    const { service, prisma } = fixture('OUTBOUND', 'VND', null);
    prisma.internationalSettlement.findUnique.mockResolvedValue(null);
    prisma.fileObject.findMany.mockResolvedValue([voucher]);
    prisma.$transaction.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Duplicate constraint', {
        code: 'P2002',
        clientVersion: 'test',
        meta: { target },
      }),
    );
    await expect(service.createSettlement(finance, input)).rejects.toMatchObject({
      response: { code },
    });
  });
});
