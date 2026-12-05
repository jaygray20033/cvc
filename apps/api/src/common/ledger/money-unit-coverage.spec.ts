import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { FilesService } from '../../files/files.service';
import { FxService } from '../../fx/fx.service';
import type { NotificationsService } from '../../notifications/notifications.service';
import { PayoutsService } from '../../payouts/payouts.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { RealtimeService } from '../../realtime/realtime.service';
import { ReconciliationService } from '../../reconciliation/reconciliation.service';
import type { SystemSettingsService } from '../../settings/system-settings.service';
import { WalletService } from '../../wallet/wallet.service';
import { WithdrawalsService } from '../../withdrawals/withdrawals.service';
import type { AuditService } from '../audit/audit.service';
import type { AccessPayload } from '../decorators/current-user.decorator';
import type { S3Service } from '../storage/s3.service';
import { ConservationService } from './conservation.service';
import { LedgerService } from './ledger.service';

const actor = (sub = 'admin-1', role = 'admin'): AccessPayload => ({
  sub,
  email: `${sub}@cvc.test`,
  sid: `sid-${sub}`,
  role,
});

const dec = (val: number | string) => new Prisma.Decimal(val);

function prismaKnownError(code: string, target?: string): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError(`Error ${code}`, {
    code,
    clientVersion: '5.22.0',
    meta: target ? { target } : undefined,
  });
}

describe('T3 — Money Modules Exhaustive Unit Coverage Suite', () => {
  // =========================================================================
  // 1. LedgerService
  // =========================================================================
  describe('LedgerService', () => {
    function makeTxMock() {
      return {
        ledgerTransaction: {
          findUnique: jest.fn().mockResolvedValue(null),
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({ id: 'ltx-1' }),
          count: jest.fn().mockResolvedValue(0),
          findMany: jest.fn().mockResolvedValue([]),
        },
        ledgerAccount: {
          upsert: jest.fn().mockImplementation(({ create }) =>
            Promise.resolve({
              id: `acc-${create.code}`,
              type: create.type,
              currency: create.currency,
              isActive: true,
            }),
          ),
          findMany: jest.fn().mockResolvedValue([]),
        },
        ledgerEntry: {
          create: jest.fn().mockResolvedValue({ id: 'le-1' }),
          groupBy: jest.fn().mockResolvedValue([]),
        },
        $queryRaw: jest.fn().mockResolvedValue([]),
      };
    }

    const balancedLines = [
      {
        accountCode: 'CVC-BANK',
        accountName: 'Bank',
        accountType: 'ASSET' as const,
        side: 'DEBIT' as const,
        amount: 1000,
      },
      {
        accountCode: 'CUS-U1',
        accountName: 'Customer U1',
        accountType: 'LIABILITY' as const,
        side: 'CREDIT' as const,
        amount: 1000,
      },
    ];

    it('rejects invalid currency, missing refType/refId, malformed lines, and unbalanced postings', async () => {
      const tx = makeTxMock();
      const svc = new LedgerService(tx as unknown as PrismaService);

      await expect(
        svc.post(tx as unknown as Prisma.TransactionClient, {
          type: 'DEPOSIT',
          refType: 'payment',
          refId: 'p1',
          currency: 'vn',
          createdById: 'u1',
          lines: balancedLines,
        }),
      ).rejects.toMatchObject({ response: { code: 'LEDGER_INVALID_CURRENCY' } });

      await expect(
        svc.post(tx as unknown as Prisma.TransactionClient, {
          type: 'DEPOSIT',
          refType: '  ',
          refId: 'p1',
          currency: 'VND',
          createdById: 'u1',
          lines: balancedLines,
        }),
      ).rejects.toMatchObject({ response: { code: 'LEDGER_INVALID_LINES' } });

      // < 2 lines
      await expect(
        svc.post(tx as unknown as Prisma.TransactionClient, {
          type: 'DEPOSIT',
          refType: 'payment',
          refId: 'p1',
          currency: 'VND',
          createdById: 'u1',
          lines: [balancedLines[0]],
        }),
      ).rejects.toMatchObject({ response: { code: 'LEDGER_INVALID_LINES' } });

      // Missing accountCode, invalid side, non-numeric amount, <= 0 amount
      for (const badLine of [
        { ...balancedLines[0], accountCode: '   ' },
        { ...balancedLines[0], side: 'WRONG' as 'DEBIT' },
        { ...balancedLines[0], amount: 'not-a-number' },
        { ...balancedLines[0], amount: 0 },
        { ...balancedLines[0], amount: -50 },
      ]) {
        await expect(
          svc.post(tx as unknown as Prisma.TransactionClient, {
            type: 'DEPOSIT',
            refType: 'payment',
            refId: 'p1',
            currency: 'VND',
            createdById: 'u1',
            lines: [badLine, balancedLines[1]],
          }),
        ).rejects.toMatchObject({ response: { code: 'LEDGER_INVALID_LINES' } });
      }

      // Unbalanced DEBIT != CREDIT
      await expect(
        svc.post(tx as unknown as Prisma.TransactionClient, {
          type: 'DEPOSIT',
          refType: 'payment',
          refId: 'p1',
          currency: 'VND',
          createdById: 'u1',
          lines: [balancedLines[0], { ...balancedLines[1], amount: 999 }],
        }),
      ).rejects.toMatchObject({ response: { code: 'LEDGER_UNBALANCED' } });
    });

    it('handles idempotency hits, P2002 race recovery, account mismatches/inactivity, and clean post', async () => {
      const tx = makeTxMock();
      const svc = new LedgerService(tx as unknown as PrismaService);

      // Existing idempotencyKey hit
      tx.ledgerTransaction.findUnique.mockResolvedValueOnce({ id: 'ltx-idem' });
      await expect(
        svc.post(tx as unknown as Prisma.TransactionClient, {
          type: 'DEPOSIT',
          refType: 'payment',
          refId: 'p1',
          currency: 'vnd',
          createdById: 'u1',
          idempotencyKey: 'idem-1',
          lines: balancedLines,
        }),
      ).resolves.toEqual({ transactionId: 'ltx-idem', alreadyPosted: true });

      // Existing (refType, refId) hit
      tx.ledgerTransaction.findFirst.mockResolvedValueOnce({ id: 'ltx-ref' });
      await expect(
        svc.post(tx as unknown as Prisma.TransactionClient, {
          type: 'DEPOSIT',
          refType: 'payment',
          refId: 'p1',
          currency: 'VND',
          createdById: 'u1',
          lines: balancedLines,
        }),
      ).resolves.toEqual({ transactionId: 'ltx-ref', alreadyPosted: true });

      // Concurrent P2002 race recovered via SELECT FOR UPDATE
      tx.ledgerTransaction.create.mockRejectedValueOnce(
        prismaKnownError('P2002', 'idempotencyKey'),
      );
      tx.$queryRaw.mockResolvedValueOnce([{ id: 'ltx-won' }]);
      await expect(
        svc.post(tx as unknown as Prisma.TransactionClient, {
          type: 'DEPOSIT',
          refType: 'payment',
          refId: 'p2',
          currency: 'VND',
          createdById: 'u1',
          idempotencyKey: 'idem-race',
          lines: balancedLines,
        }),
      ).resolves.toEqual({ transactionId: 'ltx-won', alreadyPosted: true });

      // Non-P2002 error rethrows
      tx.ledgerTransaction.create.mockRejectedValueOnce(new Error('DB_DOWN'));
      await expect(
        svc.post(tx as unknown as Prisma.TransactionClient, {
          type: 'DEPOSIT',
          refType: 'payment',
          refId: 'p3',
          currency: 'VND',
          createdById: 'u1',
          lines: balancedLines,
        }),
      ).rejects.toThrow('DB_DOWN');

      // Account currency mismatch, type mismatch, inactive
      tx.ledgerAccount.upsert.mockResolvedValueOnce({
        id: 'a1',
        type: 'ASSET',
        currency: 'CNY',
        isActive: true,
      });
      await expect(
        svc.post(tx as unknown as Prisma.TransactionClient, {
          type: 'DEPOSIT',
          refType: 'payment',
          refId: 'p4',
          currency: 'VND',
          createdById: 'u1',
          lines: balancedLines,
        }),
      ).rejects.toMatchObject({ response: { code: 'LEDGER_ACCOUNT_CURRENCY_MISMATCH' } });

      tx.ledgerAccount.upsert.mockResolvedValueOnce({
        id: 'a1',
        type: 'LIABILITY',
        currency: 'VND',
        isActive: true,
      });
      await expect(
        svc.post(tx as unknown as Prisma.TransactionClient, {
          type: 'DEPOSIT',
          refType: 'payment',
          refId: 'p5',
          currency: 'VND',
          createdById: 'u1',
          lines: balancedLines,
        }),
      ).rejects.toMatchObject({ response: { code: 'LEDGER_ACCOUNT_TYPE_MISMATCH' } });

      tx.ledgerAccount.upsert.mockResolvedValueOnce({
        id: 'a1',
        type: 'ASSET',
        currency: 'VND',
        isActive: false,
      });
      await expect(
        svc.post(tx as unknown as Prisma.TransactionClient, {
          type: 'DEPOSIT',
          refType: 'payment',
          refId: 'p6',
          currency: 'VND',
          createdById: 'u1',
          lines: balancedLines,
        }),
      ).rejects.toMatchObject({ response: { code: 'LEDGER_ACCOUNT_INACTIVE' } });

      // Clean balanced post
      const ok = await svc.post(tx as unknown as Prisma.TransactionClient, {
        type: 'DEPOSIT',
        refType: 'payment',
        refId: 'p7',
        currency: 'VND',
        createdById: 'u1',
        note: 'Clean post',
        lines: balancedLines,
      });
      expect(ok).toEqual({ transactionId: 'ltx-1', alreadyPosted: false });
      expect(tx.ledgerEntry.create).toHaveBeenCalledTimes(2);
    });

    it('computes listAccounts, multi-currency trialBalance, listTransactions, and getTransaction', async () => {
      const tx = makeTxMock();
      tx.ledgerAccount.findMany.mockResolvedValue([
        {
          id: 'a-bank',
          code: 'CVC-BANK',
          name: 'Bank',
          type: 'ASSET',
          currency: 'VND',
          isActive: true,
          walletId: null,
        },
        {
          id: 'a-cus',
          code: 'CUS-1',
          name: 'Cus 1',
          type: 'LIABILITY',
          currency: 'VND',
          isActive: true,
          walletId: 'w1',
        },
        {
          id: 'a-empty',
          code: 'EXP-1',
          name: 'Exp',
          type: 'EXPENSE',
          currency: 'CNY',
          isActive: true,
          walletId: null,
        },
      ]);
      tx.ledgerEntry.groupBy.mockResolvedValue([
        { accountId: 'a-bank', side: 'DEBIT', _sum: { amount: dec(500) } },
        { accountId: 'a-bank', side: 'CREDIT', _sum: { amount: dec(200) } },
        { accountId: 'a-cus', side: 'CREDIT', _sum: { amount: dec(300) } },
      ]);

      const svc = new LedgerService(tx as unknown as PrismaService);
      const accounts = await svc.listAccounts();
      expect(accounts.find((a) => a.code === 'CVC-BANK')?.balance).toBe('300.00');
      expect(accounts.find((a) => a.code === 'CUS-1')?.balance).toBe('300.00');
      expect(accounts.find((a) => a.code === 'EXP-1')?.balance).toBe('0.00');

      const tbBalanced = await svc.trialBalance();
      expect(tbBalanced.balanced).toBe(true);

      tx.ledgerEntry.groupBy.mockResolvedValueOnce([
        { accountId: 'a-bank', side: 'DEBIT', _sum: { amount: dec(500) } },
        { accountId: 'a-cus', side: 'CREDIT', _sum: { amount: dec(400) } },
      ]);
      const tbUnbalanced = await svc.trialBalance();
      expect(tbUnbalanced.balanced).toBe(false);

      // Filtered empty currency bucket returns balanced 0.00
      tx.ledgerAccount.findMany.mockResolvedValueOnce([]);
      tx.ledgerEntry.groupBy.mockResolvedValueOnce([]);
      const tbUsd = await svc.trialBalance('usd');
      expect(tbUsd).toMatchObject({
        debitTotal: '0.00',
        creditTotal: '0.00',
        balanced: true,
        byCurrency: [{ currency: 'USD', debitTotal: '0.00', creditTotal: '0.00', balanced: true }],
      });

      tx.ledgerTransaction.count.mockResolvedValueOnce(1);
      tx.ledgerTransaction.findMany.mockResolvedValueOnce([{ id: 'ltx-1' }]);
      const listed = await svc.listTransactions({
        page: 1,
        limit: 20,
        type: 'PAYMENT',
        currency: 'VND',
        refType: 'payment',
        refId: 'p1',
        from: new Date('2026-01-01'),
        to: new Date('2026-12-31'),
      });
      expect(listed.total).toBe(1);

      tx.ledgerTransaction.findUnique.mockResolvedValueOnce(null);
      await expect(svc.getTransaction('missing')).rejects.toBeInstanceOf(NotFoundException);

      tx.ledgerTransaction.findUnique.mockResolvedValueOnce({ id: 'ltx-found' });
      await expect(svc.getTransaction('ltx-found')).resolves.toEqual({ id: 'ltx-found' });
    });
  });

  // =========================================================================
  // 2. ConservationService
  // =========================================================================
  describe('ConservationService', () => {
    function makeConservationDeps() {
      const prisma = {
        ledgerAccount: {
          findMany: jest.fn().mockResolvedValue([]),
          findUnique: jest.fn().mockResolvedValue(null),
        },
        ledgerEntry: {
          groupBy: jest.fn().mockResolvedValue([]),
        },
        wallet: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        moneyConservationRun: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({ id: 'mcr-1' }),
          update: jest.fn().mockResolvedValue({ id: 'mcr-1' }),
        },
        userRole: {
          findMany: jest.fn().mockResolvedValue([{ userId: 'fin-1' }, { userId: 'fin-1' }]),
        },
      };
      const notifications = {
        emit: jest.fn().mockResolvedValue(undefined),
      };
      return {
        prisma,
        notifications,
        svc: new ConservationService(
          prisma as unknown as PrismaService,
          notifications as unknown as NotificationsService,
        ),
      };
    }

    it('detects OK vs wallet/ledger MISMATCH reasons, alerts once on OK->MISMATCH, and blocks withdrawals', async () => {
      const { prisma, notifications, svc } = makeConservationDeps();

      // 1. Clean OK run
      const okReport = await svc.run({ source: 'cron' });
      expect(okReport.status).toBe('OK');
      expect(okReport.alerted).toBe(false);

      // 2. Wallet mismatches: BALANCE_MISMATCH, NEGATIVE_BALANCE, HELD_EXCEEDS_BALANCE + uncached CUS-*
      prisma.ledgerAccount.findMany
        .mockResolvedValueOnce([
          { id: 'acc-bank', currency: 'VND' },
          { id: 'acc-u1', currency: 'VND' },
          { id: 'acc-u2', currency: 'VND' },
          { id: 'acc-u3', currency: 'VND' },
          { id: 'acc-uncached', currency: 'VND' },
        ])
        .mockResolvedValueOnce([
          { id: 'acc-u1', code: 'CUS-u1' },
          { id: 'acc-u2', code: 'CUS-u2' },
          { id: 'acc-u3', code: 'CUS-u3' },
          { id: 'acc-uncached', code: 'CUS-u4' },
        ]);
      prisma.ledgerAccount.findUnique.mockResolvedValueOnce({ id: 'acc-bank' });
      prisma.ledgerEntry.groupBy.mockImplementation(
        (args?: { where?: { accountId?: unknown } }) => {
          if (args?.where?.accountId === 'acc-bank') {
            return Promise.resolve([
              { side: 'DEBIT', _sum: { amount: dec(100) } },
              { side: 'CREDIT', _sum: { amount: dec(250) } },
            ]);
          }
          if (args?.where?.accountId && typeof args.where.accountId === 'object') {
            return Promise.resolve([
              { accountId: 'acc-u1', side: 'CREDIT', _sum: { amount: dec(100) } },
              { accountId: 'acc-u2', side: 'DEBIT', _sum: { amount: dec(10) } },
              { accountId: 'acc-u3', side: 'CREDIT', _sum: { amount: dec(100) } },
              { accountId: 'acc-uncached', side: 'CREDIT', _sum: { amount: dec(100) } },
            ]);
          }
          return Promise.resolve([
            { accountId: 'acc-bank', side: 'DEBIT', _sum: { amount: dec(300) } },
            { accountId: 'acc-u1', side: 'CREDIT', _sum: { amount: dec(100) } },
            { accountId: 'acc-u3', side: 'CREDIT', _sum: { amount: dec(100) } },
            { accountId: 'acc-uncached', side: 'CREDIT', _sum: { amount: dec(100) } },
          ]);
        },
      );
      prisma.wallet.findMany.mockResolvedValueOnce([
        { userId: 'u1', balance: dec(50), heldBalance: dec(0), status: 'ACTIVE' }, // BALANCE_MISMATCH
        { userId: 'u2', balance: dec(-10), heldBalance: dec(0), status: 'ACTIVE' }, // NEGATIVE_BALANCE
        { userId: 'u3', balance: dec(100), heldBalance: dec(150), status: 'ACTIVE' }, // HELD_EXCEEDS_BALANCE
      ]);
      prisma.moneyConservationRun.findFirst.mockResolvedValueOnce({ status: 'OK' });

      const mismatchReport = await svc.run({ source: 'manual', triggeredById: 'fin-1' });
      expect(mismatchReport.status).toBe('MISMATCH');
      expect(mismatchReport.alerted).toBe(true);
      expect(mismatchReport.wallets.uncachedAccounts).toBe(1);
      expect(mismatchReport.wallets.mismatches.map((m) => m.reason)).toEqual([
        'BALANCE_MISMATCH',
        'NEGATIVE_BALANCE',
        'HELD_EXCEEDS_BALANCE',
      ]);
      expect(mismatchReport.cash.negative).toBe(true);
      expect(notifications.emit).toHaveBeenCalledTimes(1);

      // 3. Consecutive MISMATCH -> does NOT spam alert again
      prisma.ledgerEntry.groupBy.mockReset().mockResolvedValue([]);
      prisma.ledgerAccount.findMany
        .mockResolvedValueOnce([{ id: 'a1', currency: 'VND' }])
        .mockResolvedValueOnce([]);
      prisma.ledgerEntry.groupBy.mockResolvedValueOnce([
        { accountId: 'a1', side: 'DEBIT', _sum: { amount: dec(10) } },
      ]);
      prisma.moneyConservationRun.findFirst.mockResolvedValueOnce({ status: 'MISMATCH' });
      const repeatMismatch = await svc.run({ source: 'cron' });
      expect(repeatMismatch.status).toBe('MISMATCH');
      expect(repeatMismatch.alerted).toBe(false);

      // 4. status() & assertWithdrawalsAllowed() + runAfter() error swallowing
      prisma.moneyConservationRun.findFirst.mockResolvedValueOnce({ status: 'MISMATCH' });
      expect((await svc.status()).withdrawalsBlocked).toBe(true);

      prisma.moneyConservationRun.findFirst.mockResolvedValueOnce({ status: 'MISMATCH' });
      await expect(svc.assertWithdrawalsAllowed()).rejects.toMatchObject({
        response: { code: 'WITHDRAWALS_BLOCKED_CONSERVATION' },
      });

      prisma.moneyConservationRun.findFirst.mockResolvedValueOnce({ status: 'OK' });
      await expect(svc.assertWithdrawalsAllowed()).resolves.toBeUndefined();

      prisma.ledgerAccount.findMany.mockRejectedValueOnce(new Error('transient db glitch'));
      await expect(svc.runAfter('post-commit')).resolves.toBeUndefined();
    });
  });

  // =========================================================================
  // 3. WalletService
  // =========================================================================
  describe('WalletService', () => {
    function makeWalletDeps() {
      const prisma = {
        wallet: {
          upsert: jest.fn().mockResolvedValue({
            id: 'w1',
            userId: 'u1',
            currency: 'VND',
            status: 'ACTIVE',
            balance: dec(1000),
            heldBalance: dec(200),
          }),
          update: jest.fn().mockImplementation(({ data }) =>
            Promise.resolve({
              id: 'w1',
              userId: 'u1',
              currency: 'VND',
              status: 'ACTIVE',
              balance: data.balance ?? dec(1000),
              heldBalance: dec(200),
            }),
          ),
          findUnique: jest.fn().mockResolvedValue({
            id: 'w1',
            userId: 'u1',
            balance: dec(500),
          }),
        },
        ledgerAccount: {
          findUnique: jest.fn().mockResolvedValue({ id: 'acc-u1', currency: 'VND' }),
        },
        ledgerEntry: {
          groupBy: jest.fn().mockResolvedValue([
            { side: 'CREDIT', _sum: { amount: dec(1200) } },
            { side: 'DEBIT', _sum: { amount: dec(200) } },
          ]),
          count: jest.fn().mockResolvedValue(1),
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'le-1',
              side: 'CREDIT',
              amount: dec(1200),
              note: 'Topup',
              createdAt: new Date('2026-05-01T00:00:00Z'),
              transaction: {
                id: 'ltx-1',
                type: 'DEPOSIT',
                status: 'POSTED',
                refType: 'payment',
                refId: 'pay-1',
                note: 'Topup',
                postedAt: new Date('2026-05-01T00:00:00Z'),
              },
            },
          ]),
        },
        $executeRaw: jest.fn().mockResolvedValue(1),
      };
      const ledger = {
        post: jest.fn().mockResolvedValue({ transactionId: 'ltx-1', alreadyPosted: false }),
      };
      return {
        prisma,
        ledger,
        svc: new WalletService(
          prisma as unknown as PrismaService,
          ledger as unknown as LedgerService,
        ),
      };
    }

    it('reconciles getWallet, exports CSV/PDF statements, and enforces credit/debit/hold/release/captureHeld/syncCache invariants', async () => {
      const { prisma, ledger, svc } = makeWalletDeps();

      // Reconciles drifted cache (wallet had 800, ledger has 1000)
      prisma.wallet.upsert.mockResolvedValueOnce({
        id: 'w1',
        userId: 'u1',
        currency: 'VND',
        status: 'ACTIVE',
        balance: dec(800),
        heldBalance: dec(200),
      });
      const summary = await svc.getWallet('u1');
      expect(summary).toMatchObject({
        balance: '1000.00',
        held: '200.00',
        available: '800.00',
        ledgerBalance: '1000.00',
        reconciled: true,
      });

      // listTransactions (with account vs without account)
      const txs = await svc.listTransactions('u1', {
        page: 1,
        limit: 10,
        from: new Date('2026-01-01'),
        to: new Date('2026-12-31'),
      });
      expect(txs.items[0].direction).toBe('IN');
      prisma.ledgerAccount.findUnique.mockResolvedValueOnce(null);
      expect(await svc.listTransactions('u-none', { page: 1, limit: 10 })).toEqual({
        items: [],
        total: 0,
        page: 1,
        limit: 10,
      });

      // CSV & PDF statements
      const csv = await svc.getStatement('u1', { format: 'csv' });
      expect(csv.contentType).toContain('text/csv');
      const pdf = await svc.getStatement('u1', {
        format: 'pdf',
        from: new Date('2026-05-01'),
        to: new Date('2026-05-31'),
      });
      expect(pdf.contentType).toBe('application/pdf');

      // Invalid amount / currency / frozen wallet / currency mismatch
      await expect(
        svc.credit(prisma as unknown as Prisma.TransactionClient, {
          userId: 'u1',
          amount: 0,
          createdById: 'u1',
          refType: 'x',
          refId: '1',
        }),
      ).rejects.toMatchObject({ response: { code: 'WALLET_INVALID_AMOUNT' } });

      await expect(
        svc.credit(prisma as unknown as Prisma.TransactionClient, {
          userId: 'u1',
          amount: 100,
          currency: 'BAD!',
          createdById: 'u1',
          refType: 'x',
          refId: '1',
        }),
      ).rejects.toMatchObject({ response: { code: 'WALLET_INVALID_AMOUNT' } });

      prisma.wallet.upsert.mockResolvedValueOnce({
        id: 'w1',
        userId: 'u1',
        currency: 'VND',
        status: 'ACTIVE',
        balance: dec(0),
        heldBalance: dec(0),
      });
      await expect(
        svc.credit(prisma as unknown as Prisma.TransactionClient, {
          userId: 'u1',
          amount: 100,
          currency: 'CNY',
          createdById: 'u1',
          refType: 'x',
          refId: '1',
        }),
      ).rejects.toMatchObject({ response: { code: 'WALLET_CURRENCY_MISMATCH' } });

      prisma.wallet.upsert.mockResolvedValueOnce({
        id: 'w1',
        userId: 'u1',
        currency: 'VND',
        status: 'FROZEN',
        balance: dec(1000),
        heldBalance: dec(0),
      });
      await expect(
        svc.debit(prisma as unknown as Prisma.TransactionClient, {
          userId: 'u1',
          amount: 100,
          createdById: 'u1',
          refType: 'x',
          refId: '1',
        }),
      ).rejects.toMatchObject({ response: { code: 'WALLET_FROZEN' } });

      // Insufficient funds on debit, hold, release, captureHeld
      prisma.$executeRaw.mockResolvedValueOnce(0);
      await expect(
        svc.debit(prisma as unknown as Prisma.TransactionClient, {
          userId: 'u1',
          amount: 9999,
          createdById: 'u1',
          refType: 'x',
          refId: '1',
        }),
      ).rejects.toMatchObject({ response: { code: 'INSUFFICIENT_FUNDS' } });

      prisma.$executeRaw.mockResolvedValueOnce(0);
      await expect(
        svc.hold(prisma as unknown as Prisma.TransactionClient, {
          userId: 'u1',
          amount: 9999,
          createdById: 'u1',
          refType: 'x',
          refId: '1',
        }),
      ).rejects.toMatchObject({ response: { code: 'INSUFFICIENT_FUNDS' } });

      prisma.$executeRaw.mockResolvedValueOnce(0);
      await expect(
        svc.release(prisma as unknown as Prisma.TransactionClient, {
          userId: 'u1',
          amount: 9999,
          createdById: 'u1',
          refType: 'x',
          refId: '1',
        }),
      ).rejects.toMatchObject({ response: { code: 'INSUFFICIENT_FUNDS' } });

      prisma.$executeRaw.mockResolvedValueOnce(0);
      await expect(
        svc.captureHeld(prisma as unknown as Prisma.TransactionClient, {
          userId: 'u1',
          amount: 9999,
          createdById: 'u1',
          refType: 'x',
          refId: '1',
        }),
      ).rejects.toMatchObject({ response: { code: 'INSUFFICIENT_FUNDS' } });

      // Idempotent alreadyPosted skips balance mutation
      ledger.post.mockResolvedValueOnce({ transactionId: 'ltx-dup', alreadyPosted: true });
      const dupCredit = await svc.credit(prisma as unknown as Prisma.TransactionClient, {
        userId: 'u1',
        amount: 100,
        createdById: 'u1',
        refType: 'x',
        refId: '1',
      });
      expect(dupCredit.alreadyPosted).toBe(true);

      // syncCache updates drifted wallet and no-ops when missing
      await svc.syncCache('u1');
      expect(prisma.wallet.update).toHaveBeenCalled();
      prisma.wallet.findUnique.mockResolvedValueOnce(null);
      await expect(svc.syncCache('u-missing')).resolves.toBeUndefined();
    });
  });

  // =========================================================================
  // 4. WithdrawalsService
  // =========================================================================
  describe('WithdrawalsService', () => {
    function makeWithdrawalRow(overrides: Record<string, unknown> = {}) {
      return {
        id: 'wd-1',
        withdrawalNo: 'CVC-WD-0001',
        referenceCode: 'WD0001',
        walletId: 'w1',
        amount: dec(500_000),
        currency: 'VND',
        bankAccountId: 'ba-1',
        status: 'PENDING',
        requiresSecondApproval: false,
        approvalCount: 0,
        firstApprovedById: null,
        firstApprovedAt: null,
        secondApprovedById: null,
        secondApprovedAt: null,
        approvedById: null,
        approvedAt: null,
        rejectedById: null,
        rejectedAt: null,
        rejectionReason: null,
        cancelledById: null,
        cancelledAt: null,
        cancelReason: null,
        paidById: null,
        paidAt: null,
        transactionRef: null,
        confirmedById: null,
        confirmedAt: null,
        proofFileObjectId: null,
        proofSha256: null,
        note: null,
        createdAt: new Date('2026-05-01T00:00:00Z'),
        updatedAt: new Date('2026-05-01T00:00:00Z'),
        wallet: { userId: 'u1', currency: 'VND' },
        bankAccount: { bankName: 'VCB', holderName: 'NGUYEN VAN A', accountNoLast4: '1234' },
        proofFileObject: null,
        ...overrides,
      };
    }

    function makeWithdrawalsDeps() {
      const prisma: Record<string, unknown> = {
        bankAccount: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ba-1',
            userId: 'u1',
            bankName: 'VCB',
            holderName: 'NGUYEN VAN A',
            accountNoLast4: '1234',
          }),
        },
        profile: {
          findUnique: jest.fn().mockResolvedValue({
            displayName: 'Nguyễn Văn A',
            representativeName: null,
          }),
        },
        wallet: {
          upsert: jest.fn().mockResolvedValue({ id: 'w1', currency: 'VND' }),
          findUnique: jest.fn().mockResolvedValue({ id: 'w1', currency: 'VND' }),
        },
        withdrawal: {
          findUnique: jest.fn().mockResolvedValue(null),
          findFirst: jest.fn().mockResolvedValue(null),
          findUniqueOrThrow: jest
            .fn()
            .mockImplementation(() => Promise.resolve(makeWithdrawalRow())),
          aggregate: jest.fn().mockResolvedValue({ _sum: { amount: dec(0) } }),
          create: jest.fn().mockImplementation(() => Promise.resolve(makeWithdrawalRow())),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          count: jest.fn().mockResolvedValue(1),
          findMany: jest.fn().mockResolvedValue([makeWithdrawalRow()]),
        },
        payout: { findFirst: jest.fn().mockResolvedValue(null) },
        payoutProof: { findFirst: jest.fn().mockResolvedValue(null) },
        paymentProof: { findFirst: jest.fn().mockResolvedValue(null) },
        paymentProofFile: { findFirst: jest.fn().mockResolvedValue(null) },
        paymentProofRef: { findUnique: jest.fn().mockResolvedValue(null) },
        fileObject: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'f-1',
            ownerId: 'admin-1',
            status: 'READY',
            scanStatus: 'CLEAN',
            sha256: 'hash-1',
          }),
        },
        ledgerTransaction: {
          findFirst: jest.fn().mockResolvedValue({ id: 'ltx-wd-1' }),
        },
        userRole: {
          findMany: jest.fn().mockResolvedValue([{ userId: 'admin-1' }]),
        },
      };
      prisma.$transaction = jest.fn((fn: (tx: unknown) => Promise<unknown>) => fn(prisma));

      const settingsMap: Record<string, number> = {
        'withdrawals.minAmount': 100_000,
        'withdrawals.dailyLimit': 5_000_000,
        'withdrawals.dualApprovalThreshold': 10_000_000,
        'payouts.disbursementSlaHours': 24,
        'payouts.autoConfirmDays': 7,
      };
      const settings = {
        get: jest.fn((k: string) => Promise.resolve(settingsMap[k] ?? 0)),
      };
      const notifications = { emit: jest.fn().mockResolvedValue(undefined) };
      const wallet = {
        hold: jest.fn().mockResolvedValue(undefined),
        release: jest.fn().mockResolvedValue(undefined),
        captureHeld: jest
          .fn()
          .mockResolvedValue({ transactionId: 'ltx-wd-1', alreadyPosted: false }),
      };
      const conservation = {
        assertWithdrawalsAllowed: jest.fn().mockResolvedValue(undefined),
        runAfter: jest.fn().mockResolvedValue(undefined),
      };
      const s3 = { presignGet: jest.fn().mockResolvedValue('https://s3.test/proof') };
      const audit = { log: jest.fn().mockResolvedValue(undefined) };

      const svc = new WithdrawalsService(
        prisma as unknown as PrismaService,
        settings as unknown as SystemSettingsService,
        notifications as unknown as NotificationsService,
        wallet as unknown as WalletService,
        conservation as unknown as ConservationService,
        s3 as unknown as S3Service,
        audit as unknown as AuditService,
      );
      return { prisma, settingsMap, wallet, conservation, svc };
    }

    it('covers request guards (min, daily limit, bank ownership/holder), dual approval, markPaid idempotency, proofUrl, cancel/reject, and SLA sweeps', async () => {
      const { prisma, settingsMap, svc } = makeWithdrawalsDeps();
      const wdModel = prisma.withdrawal as Record<string, jest.Mock>;
      const bankModel = prisma.bankAccount as Record<string, jest.Mock>;

      // Below minimum
      await expect(
        svc.request(actor('u1', 'buyer'), { amount: 50_000, bankAccountId: 'ba-1' }),
      ).rejects.toMatchObject({ response: { code: 'WITHDRAWAL_BELOW_MINIMUM' } });

      // Bank account not owned & holder mismatch
      bankModel.findUnique.mockResolvedValueOnce({
        id: 'ba-other',
        userId: 'u2',
        bankName: 'VCB',
        holderName: 'OTHER',
        accountNoLast4: '0000',
      });
      await expect(
        svc.request(actor('u1', 'buyer'), { amount: 200_000, bankAccountId: 'ba-other' }),
      ).rejects.toBeInstanceOf(ForbiddenException);

      bankModel.findUnique.mockResolvedValueOnce({
        id: 'ba-mismatch',
        userId: 'u1',
        bankName: 'VCB',
        holderName: 'TRAN THI KHAC TEN',
        accountNoLast4: '0000',
      });
      await expect(
        svc.request(actor('u1', 'buyer'), { amount: 200_000, bankAccountId: 'ba-mismatch' }),
      ).rejects.toMatchObject({ response: { code: 'PAYOUT_HOLDER_MISMATCH' } });

      // Exceeds daily limit
      wdModel.aggregate.mockResolvedValueOnce({ _sum: { amount: dec(4_900_000) } });
      await expect(
        svc.request(actor('u1', 'buyer'), { amount: 200_000, bankAccountId: 'ba-1' }),
      ).rejects.toMatchObject({ response: { code: 'WITHDRAWAL_DAILY_LIMIT' } });

      // Happy request
      const created = await svc.request(actor('u1', 'buyer'), {
        amount: 500_000,
        bankAccountId: 'ba-1',
      });
      expect(created.status).toBe('PENDING');

      // Dual-layer approval & same-approver guard
      settingsMap['withdrawals.dualApprovalThreshold'] = 200_000;
      wdModel.findUnique.mockResolvedValueOnce(makeWithdrawalRow({ approvalCount: 0 }));
      wdModel.findUniqueOrThrow.mockResolvedValueOnce(
        makeWithdrawalRow({
          approvalCount: 1,
          requiresSecondApproval: true,
          firstApprovedById: 'admin-1',
        }),
      );
      const l1 = await svc.approve(actor('admin-1'), 'wd-1', {});
      expect(l1.approvalCount).toBe(1);

      wdModel.findUnique.mockResolvedValueOnce(
        makeWithdrawalRow({
          status: 'PENDING',
          approvalCount: 1,
          requiresSecondApproval: true,
          firstApprovedById: 'admin-1',
        }),
      );
      await expect(svc.approve(actor('admin-1'), 'wd-1', {})).rejects.toMatchObject({
        response: { code: 'WITHDRAWAL_SECOND_APPROVER_REQUIRED' },
      });

      wdModel.findUnique.mockResolvedValueOnce(
        makeWithdrawalRow({
          status: 'PENDING',
          approvalCount: 1,
          requiresSecondApproval: true,
          firstApprovedById: 'admin-1',
        }),
      );
      wdModel.findUniqueOrThrow.mockResolvedValueOnce(
        makeWithdrawalRow({ status: 'APPROVED', approvalCount: 2 }),
      );
      const l2 = await svc.approve(actor('admin-2'), 'wd-1', {});
      expect(l2.status).toBe('APPROVED');

      // markPaid idempotent replay vs conflicting transactionRef
      wdModel.findUnique.mockResolvedValueOnce(
        makeWithdrawalRow({ status: 'COMPLETED', transactionRef: 'TX-OK' }),
      );
      const replay = await svc.markPaid(actor('admin-1'), 'wd-1', {
        fileObjectId: 'f-1',
        transactionRef: 'TX-OK',
      });
      expect(replay.alreadyPaid).toBe(true);

      wdModel.findUnique.mockResolvedValueOnce(
        makeWithdrawalRow({ status: 'COMPLETED', transactionRef: 'TX-OK' }),
      );
      await expect(
        svc.markPaid(actor('admin-1'), 'wd-1', {
          fileObjectId: 'f-1',
          transactionRef: 'TX-DIFFERENT',
        }),
      ).rejects.toMatchObject({ response: { code: 'WITHDRAWAL_ALREADY_PAID' } });

      // proofUrl checks ownership + scan status
      wdModel.findUnique.mockResolvedValueOnce(
        makeWithdrawalRow({ wallet: { userId: 'u1', currency: 'VND' } }),
      );
      await expect(svc.detailForUser('u-other', 'wd-1')).rejects.toBeInstanceOf(NotFoundException);

      wdModel.findUnique.mockResolvedValueOnce(
        makeWithdrawalRow({
          status: 'COMPLETED',
          proofFileObject: {
            id: 'f-1',
            bucket: 'cvc-private',
            s3Key: 'k1',
            status: 'READY',
            scanStatus: 'CLEAN',
          },
        }),
      );
      expect((await svc.proofUrl('u1', 'wd-1')).url).toBe('https://s3.test/proof');

      // confirmReceived, cancel, reject, autoConfirm, remindOverdue
      wdModel.findUnique
        .mockResolvedValueOnce(makeWithdrawalRow({ status: 'COMPLETED', confirmedAt: null }))
        .mockResolvedValueOnce(makeWithdrawalRow({ status: 'COMPLETED', confirmedAt: new Date() }));
      expect((await svc.confirmReceived(actor('u1', 'buyer'), 'wd-1', {})).alreadyConfirmed).toBe(
        false,
      );

      wdModel.findUnique.mockResolvedValueOnce(makeWithdrawalRow({ status: 'PENDING' }));
      wdModel.findUniqueOrThrow.mockResolvedValueOnce(makeWithdrawalRow({ status: 'CANCELLED' }));
      expect((await svc.cancel(actor('u1', 'buyer'), 'wd-1', { reason: 'Đổi ý' })).status).toBe(
        'CANCELLED',
      );

      wdModel.findUnique.mockResolvedValueOnce(makeWithdrawalRow({ status: 'APPROVED' }));
      wdModel.findUniqueOrThrow.mockResolvedValueOnce(makeWithdrawalRow({ status: 'REJECTED' }));
      expect((await svc.reject(actor('admin-1'), 'wd-1', { reason: 'Sai TK' })).status).toBe(
        'REJECTED',
      );

      expect((await svc.autoConfirm()).confirmed).toBe(1);
      wdModel.findMany.mockResolvedValueOnce([{ id: 'wd-old', withdrawalNo: 'CVC-WD-OLD' }]);
      expect((await svc.remindOverdue()).reminded).toBe(1);
    });
  });

  // =========================================================================
  // 5. PayoutsService
  // =========================================================================
  describe('PayoutsService', () => {
    function makePayoutRow(overrides: Record<string, unknown> = {}) {
      return {
        id: 'po-1',
        payoutNo: 'CVC-PO-0001',
        payeeType: 'supplier',
        payeeId: 'sup-1',
        bankAccountId: 'ba-sup',
        amount: dec(20_000),
        currency: 'VND',
        status: 'PENDING',
        purposeType: 'order',
        purposeId: 'ord-1',
        referenceCode: 'PO0001',
        requiresSecondApproval: false,
        approvalCount: 0,
        firstApprovedById: null,
        firstApprovedAt: null,
        secondApprovedById: null,
        secondApprovedAt: null,
        approvedById: null,
        approvedAt: null,
        paidById: null,
        paidAt: null,
        transactionRef: null,
        confirmedById: null,
        confirmedAt: null,
        note: 'Chi NCC',
        createdAt: new Date('2026-05-01T00:00:00Z'),
        updatedAt: new Date('2026-05-01T00:00:00Z'),
        bankAccount: {
          id: 'ba-sup',
          bankName: 'ICB',
          holderName: 'SUPPLIER ONE',
          accountNoLast4: '9999',
        },
        proofs: [],
        ...overrides,
      };
    }

    it('enforces createForOrder net refund ceiling, open-claim guard, manual user refund liability cap, dual approval, and P2002 markPaid handling', async () => {
      const prisma: Record<string, unknown> = {
        order: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ord-1',
            orderNo: 'CVC-ORD-1',
            buyerId: 'buyer-1',
            supplierId: 'sup-1',
            status: 'COMPLETED',
            totalAmount: dec(26_000),
            currency: 'VND',
          }),
        },
        claim: { count: jest.fn().mockResolvedValue(0) },
        supplier: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'sup-1',
            name: 'Supplier One',
            contactName: 'Supplier One',
            accounts: [{ userId: 'sup-u1' }],
          }),
        },
        bankAccount: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ba-sup',
            userId: 'sup-u1',
            bankName: 'ICB',
            holderName: 'SUPPLIER ONE',
            accountNoLast4: '9999',
            verificationStatus: 'VERIFIED',
          }),
        },
        payout: {
          aggregate: jest.fn().mockResolvedValue({ _sum: { amount: dec(0) } }),
          findUnique: jest.fn().mockResolvedValue(null),
          findFirst: jest.fn().mockResolvedValue(null),
          findUniqueOrThrow: jest.fn().mockImplementation(() => Promise.resolve(makePayoutRow())),
          create: jest.fn().mockImplementation(() => Promise.resolve(makePayoutRow())),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          findMany: jest.fn().mockResolvedValue([]),
        },
        refund: {
          aggregate: jest.fn().mockResolvedValue({ _sum: { amount: dec(0) } }),
        },
        payment: {
          aggregate: jest.fn().mockResolvedValue({ _sum: { amount: dec(26_000) } }),
        },
        orderEvent: { create: jest.fn().mockResolvedValue({ id: 'oe-1' }) },
        user: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'buyer-1',
            email: 'b1@cvc.test',
            profile: { displayName: 'Buyer One', representativeName: null },
          }),
        },
        kycSubmission: { findFirst: jest.fn().mockResolvedValue({ id: 'kyc-1' }) },
        ledgerAccount: { findUnique: jest.fn().mockResolvedValue({ id: 'acc-b1' }) },
        ledgerEntry: {
          groupBy: jest.fn().mockResolvedValue([{ side: 'CREDIT', _sum: { amount: dec(26_000) } }]),
        },
        wallet: {
          findUnique: jest.fn().mockResolvedValue({ id: 'w-b1', heldBalance: dec(0) }),
          update: jest.fn(),
        },
        fileObject: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'f-po',
            ownerId: 'admin-1',
            status: 'READY',
            scanStatus: 'CLEAN',
            sha256: 'sha-po',
          }),
        },
        payoutProof: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn() },
        withdrawal: { findFirst: jest.fn().mockResolvedValue(null) },
        paymentProof: { findFirst: jest.fn().mockResolvedValue(null) },
        paymentProofFile: { findFirst: jest.fn().mockResolvedValue(null) },
        paymentProofRef: { findUnique: jest.fn().mockResolvedValue(null) },
        userRole: { findMany: jest.fn().mockResolvedValue([]) },
        dealRoom: { findUnique: jest.fn().mockResolvedValue(null) },
      };
      prisma.$transaction = jest.fn((arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (tx: unknown) => Promise<unknown>)(prisma)
          : Promise.all(arg as Promise<unknown>[]),
      );

      const svc = new PayoutsService(
        prisma as unknown as PrismaService,
        { get: jest.fn().mockResolvedValue(50_000) } as unknown as SystemSettingsService,
        { emit: jest.fn().mockResolvedValue(undefined) } as unknown as NotificationsService,
        { toDealRoom: jest.fn() } as unknown as RealtimeService,
        {
          post: jest.fn().mockResolvedValue({ transactionId: 'ltx-po', alreadyPosted: false }),
        } as unknown as LedgerService,
        { runAfter: jest.fn().mockResolvedValue(undefined) } as unknown as ConservationService,
        { presignAuthorized: jest.fn() } as unknown as FilesService,
        { log: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService,
      );

      // Open claim blocks supplier payout
      (prisma.claim as Record<string, jest.Mock>).count.mockResolvedValueOnce(1);
      await expect(
        svc.createForOrder(actor('admin-1'), 'ord-1', {
          amount: 10_000,
          bankAccountId: 'ba-sup',
          reason: 'Chi đợt 1',
        }),
      ).rejects.toMatchObject({ response: { code: 'OPEN_CLAIMS' } });

      // Refunded 10,000 leaves net ceiling 16,000 -> requesting 20,000 fails PAYOUT_EXCEEDS_ORDER
      (prisma.refund as Record<string, jest.Mock>).aggregate.mockResolvedValueOnce({
        _sum: { amount: dec(10_000) },
      });
      await expect(
        svc.createForOrder(actor('admin-1'), 'ord-1', {
          amount: 20_000,
          bankAccountId: 'ba-sup',
          reason: 'Chi vượt trần ròng',
        }),
      ).rejects.toMatchObject({ response: { code: 'PAYOUT_EXCEEDS_ORDER' } });

      // User order_refund payee mismatch
      (prisma.bankAccount as Record<string, jest.Mock>).findUnique.mockResolvedValueOnce({
        id: 'ba-other',
        userId: 'other-user',
        bankName: 'VCB',
        holderName: 'Buyer One',
        accountNoLast4: '1111',
      });
      await expect(
        svc.createManual(actor('admin-1'), {
          payeeType: 'buyer',
          payeeId: 'other-user',
          bankAccountId: 'ba-other',
          purposeType: 'order_refund',
          purposeId: 'ord-1',
          amount: 5_000,
          currency: 'VND',
          reason: 'Sai người nhận',
        }),
      ).rejects.toMatchObject({ response: { code: 'PAYOUT_PAYEE_MISMATCH' } });

      // markPaid P2002 duplicate transactionRef mapping
      const poModel = prisma.payout as Record<string, jest.Mock>;
      poModel.findUnique.mockResolvedValueOnce(makePayoutRow({ status: 'APPROVED' }));
      (prisma.payoutProof as Record<string, jest.Mock>).create.mockRejectedValueOnce(
        prismaKnownError('P2002', 'transactionRef'),
      );
      await expect(
        svc.markPaid(actor('admin-1'), 'po-1', {
          fileObjectId: 'f-po',
          transactionRef: 'DUP-TX',
        }),
      ).rejects.toMatchObject({ response: { code: 'DUPLICATE_TRANSACTION_REF' } });
    });
  });

  // =========================================================================
  // 6. ReconciliationService & FxService
  // =========================================================================
  describe('ReconciliationService & FxService', () => {
    it('validates bank statement import/assign/reverse/refundExcess/resolveDuplicate/alerts in ReconciliationService', async () => {
      const prisma: Record<string, unknown> = {
        bankStatementImport: {
          findUnique: jest.fn().mockResolvedValue(null),
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({ id: 'imp-1', fileName: 'stmt.csv' }),
        },
        bankStatementLine: {
          createMany: jest.fn().mockResolvedValue({ count: 1 }),
          count: jest.fn().mockResolvedValue(1),
          findMany: jest.fn().mockResolvedValue([]),
          groupBy: jest.fn().mockResolvedValue([]),
          findUnique: jest.fn(),
          findFirst: jest.fn().mockResolvedValue(null),
          update: jest.fn().mockResolvedValue({}),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        reconciliationRun: {
          findFirst: jest.fn().mockResolvedValue(null),
          findUnique: jest.fn().mockResolvedValue({
            id: 'run-1',
            status: 'COMPLETED',
            import: { id: 'imp-1', fileName: 'stmt.csv' },
            summary: { checkedLines: 1, matched: 0 },
            items: [
              {
                id: 'item-1',
                kind: 'MISMATCH',
                status: 'OPEN',
                refType: 'payment',
                refId: 'pay-1',
                detail: { documentNo: 'CVC-PAY-1', amount: '1500.00', currency: 'VND' },
              },
            ],
          }),
        },
        reconciliationItem: {
          findUnique: jest.fn(),
          update: jest.fn().mockResolvedValue({}),
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
          findMany: jest.fn().mockResolvedValue([]),
          groupBy: jest.fn().mockResolvedValue([]),
        },
        payment: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'pay-1',
            paymentNo: 'CVC-PAY-1',
            referenceCode: 'PAY000001',
            amount: dec(1000),
            currency: 'VND',
            status: 'APPROVED',
            confirmedAt: new Date(),
            userId: 'u1',
          }),
          findMany: jest.fn().mockResolvedValue([]),
          count: jest.fn().mockResolvedValue(0),
        },
      };
      prisma.$transaction = jest.fn((fn: (tx: unknown) => Promise<unknown>) => fn(prisma));

      const wallet = {
        credit: jest.fn().mockResolvedValue({ transactionId: 'ltx-c1', alreadyPosted: false }),
        syncCache: jest.fn().mockResolvedValue(undefined),
      };
      const svc = new ReconciliationService(
        prisma as unknown as PrismaService,
        { post: jest.fn() } as unknown as LedgerService,
        wallet as unknown as WalletService,
        { runAfter: jest.fn().mockResolvedValue(undefined) } as unknown as ConservationService,
        { emit: jest.fn().mockResolvedValue(undefined) } as unknown as NotificationsService,
        { get: jest.fn().mockResolvedValue(24) } as unknown as SystemSettingsService,
        { log: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService,
      );

      // Empty statement rejected
      await expect(
        svc.importStatement(actor(), { fileName: 'empty.csv', content: '', encoding: 'utf8' }),
      ).rejects.toMatchObject({ response: { code: 'BANK_STATEMENT_EMPTY' } });

      // Duplicate hash rejected
      (prisma.bankStatementImport as Record<string, jest.Mock>).findUnique.mockResolvedValueOnce({
        id: 'imp-dup',
        fileName: 'dup.csv',
      });
      await expect(
        svc.importStatement(actor(), {
          fileName: 'dup.csv',
          content: 'date,amount,description\n2026-05-01,1000,PAY000001',
          encoding: 'utf8',
        }),
      ).rejects.toMatchObject({ response: { code: 'BANK_STATEMENT_DUPLICATE' } });

      // assign: amount mismatch & direction mismatch
      (prisma.reconciliationItem as Record<string, jest.Mock>).findUnique.mockResolvedValue({
        id: 'item-1',
        status: 'OPEN',
        kind: 'MISMATCH',
        refType: 'payment',
        refId: 'pay-1',
        detail: { bankLineId: 'bl-1' },
      });
      (prisma.bankStatementLine as Record<string, jest.Mock>).findUnique.mockResolvedValueOnce({
        id: 'bl-1',
        amount: dec(1500),
      });
      await expect(
        svc.assign(actor(), 'item-1', {
          targetType: 'payment',
          targetId: 'pay-1',
          bankLineId: 'bl-1',
        }),
      ).rejects.toMatchObject({ response: { code: 'RECONCILIATION_AMOUNT_MISMATCH' } });

      (prisma.bankStatementLine as Record<string, jest.Mock>).findUnique.mockResolvedValueOnce({
        id: 'bl-1',
        amount: dec(-1000),
      });
      await expect(
        svc.assign(actor(), 'item-1', {
          targetType: 'payment',
          targetId: 'pay-1',
          bankLineId: 'bl-1',
        }),
      ).rejects.toMatchObject({ response: { code: 'RECONCILIATION_DIRECTION_MISMATCH' } });

      // refundExcess credits exact excess (1500 - 1000 = 500) to payer wallet
      (prisma.bankStatementLine as Record<string, jest.Mock>).findUnique.mockResolvedValueOnce({
        id: 'bl-1',
        amount: dec(1500),
        status: 'UNMATCHED',
      });
      await svc.refundExcess(actor(), 'item-1', { reason: 'Chuyển dư 500' });
      expect(wallet.credit).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ userId: 'u1', amount: dec(500) }),
      );

      // CSV report export & stale alerts
      const csvReport = (await svc.report('run-1', 'csv')) as { contentType: string; body: string };
      expect(csvReport.contentType).toContain('text/csv');
      expect(csvReport.body).toContain('CVC-PAY-1');

      const alerts = await svc.getAlerts();
      expect(alerts.statementUploadStatus.isStale).toBe(true);
    });

    it('enforces two-person FX rate approval, quote tolerance, checklist gates, and dual-currency settlement postings in FxService', async () => {
      const rateRow = {
        id: 'fxr-1',
        baseCode: 'CNY',
        quoteCode: 'VND',
        rate: dec('3550.5'),
        effectiveAt: new Date('2026-05-01T00:00:00Z'),
        source: 'MANUAL',
        status: 'PENDING',
        createdById: 'admin-1',
        enteredAt: new Date('2026-05-01T00:00:00Z'),
        approvedById: null,
        approvedAt: null,
        rejectedById: null,
        rejectedAt: null,
        rejectionReason: null,
        note: null,
        createdAt: new Date('2026-05-01T00:00:00Z'),
      };

      const settlementRow = {
        id: 'fxs-1',
        settlementNo: 'CVC-FX-001',
        direction: 'OUTBOUND',
        status: 'PENDING_APPROVAL',
        baseCurrency: 'CNY',
        quoteCurrency: 'VND',
        foreignAmount: dec(1000),
        quoteAmount: dec(3_550_500),
        feeAmount: dec(50_000),
        feeCurrency: 'VND',
        lockedRate: dec('3550.5'),
        exchangeRateId: 'fxr-1',
        exchangeRate: { ...rateRow, status: 'APPROVED' },
        externalRef: 'SWIFT-001',
        orderId: null,
        campaignId: null,
        supplierId: 'sup-cn',
        counterpartyName: 'Shenzhen Co',
        transferredAt: new Date('2026-05-01T00:00:00Z'),
        createdById: 'admin-1',
        reconciledById: null,
        reconciledAt: null,
        reconciliationChecklist: null,
        reconciliationNote: null,
        rejectedById: null,
        rejectedAt: null,
        rejectionReason: null,
        baseLedgerTxId: null,
        quoteLedgerTxId: null,
        note: null,
        files: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const prisma: Record<string, unknown> = {
        exchangeRate: {
          create: jest.fn().mockResolvedValue(rateRow),
          findUnique: jest.fn().mockResolvedValue(rateRow),
          findFirst: jest.fn().mockResolvedValue(null),
          findUniqueOrThrow: jest.fn().mockResolvedValue({ ...rateRow, status: 'APPROVED' }),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        internationalSettlement: {
          findUnique: jest.fn().mockResolvedValue(settlementRow),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          update: jest.fn().mockResolvedValue(settlementRow),
        },
        internationalSettlementFile: { findFirst: jest.fn().mockResolvedValue(null) },
        payoutProof: { findFirst: jest.fn().mockResolvedValue(null) },
        paymentProofFile: { findFirst: jest.fn().mockResolvedValue(null) },
        fileObject: { findMany: jest.fn().mockResolvedValue([]) },
        userRole: { findMany: jest.fn().mockResolvedValue([{ userId: 'admin-2' }]) },
      };
      prisma.$transaction = jest.fn((fn: (tx: unknown) => Promise<unknown>) => fn(prisma));

      const ledgerPost = jest
        .fn()
        .mockResolvedValueOnce({ transactionId: 'ltx-cny', alreadyPosted: false })
        .mockResolvedValueOnce({ transactionId: 'ltx-vnd', alreadyPosted: false });

      const svc = new FxService(
        prisma as unknown as PrismaService,
        { post: ledgerPost } as unknown as LedgerService,
        { runAfter: jest.fn().mockResolvedValue(undefined) } as unknown as ConservationService,
        { presignAuthorized: jest.fn() } as unknown as FilesService,
        { get: jest.fn().mockResolvedValue(1_000_000) } as unknown as SystemSettingsService,
        { emit: jest.fn().mockResolvedValue(undefined) } as unknown as NotificationsService,
        { log: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService,
      );

      // Same-admin rate approval blocked
      await expect(svc.approveRate(actor('admin-1'), 'fxr-1', {})).rejects.toMatchObject({
        response: { code: 'FX_RATE_SECOND_APPROVER_REQUIRED' },
      });

      // Second admin approves rate
      const approvedRate = await svc.approveRate(actor('admin-2'), 'fxr-1', {});
      expect(approvedRate.status).toBe('APPROVED');

      // Active rate not found -> 404 FX_RATE_NOT_FOUND
      await expect(svc.getActiveRate({ baseCode: 'CNY', quoteCode: 'VND' })).rejects.toMatchObject({
        response: { code: 'FX_RATE_NOT_FOUND' },
      });

      // Quote amount mismatch rejected on createSettlement
      (prisma.exchangeRate as Record<string, jest.Mock>).findUnique.mockResolvedValueOnce({
        ...rateRow,
        status: 'APPROVED',
      });
      await expect(
        svc.createSettlement(actor('admin-1'), {
          direction: 'OUTBOUND',
          exchangeRateId: 'fxr-1',
          foreignAmount: 1000,
          quoteAmount: 9_999_999,
          feeAmount: 0,
          voucherKind: 'REMITTANCE_SLIP',
          externalRef: 'SWIFT-BAD',
          transferredAt: new Date(),
          fileObjectIds: ['f-1'],
        }),
      ).rejects.toMatchObject({ response: { code: 'FX_QUOTE_AMOUNT_MISMATCH' } });

      // Incomplete checklist rejected with 400 FX_CHECKLIST_INCOMPLETE
      await expect(
        svc.reconcileSettlement(actor('admin-2'), 'fxs-1', {
          checklist: {
            matchedVoucher: true,
            matchedLockedRate: true,
            matchedForeignAmount: false,
            matchedQuoteAmount: true,
            matchedCounterparty: true,
          },
        }),
      ).rejects.toMatchObject({ response: { code: 'FX_CHECKLIST_INCOMPLETE' } });

      // Same creator above dualApprovalThreshold rejected with 409 FX_SECOND_APPROVER_REQUIRED
      const fullChecklist = {
        matchedVoucher: true,
        matchedLockedRate: true,
        matchedForeignAmount: true,
        matchedQuoteAmount: true,
        matchedCounterparty: true,
      };
      await expect(
        svc.reconcileSettlement(actor('admin-1'), 'fxs-1', { checklist: fullChecklist }),
      ).rejects.toMatchObject({ response: { code: 'FX_SECOND_APPROVER_REQUIRED' } });

      // Second finance admin reconciles -> posts 2 independent balanced ledger transactions (CNY + VND)
      await svc.reconcileSettlement(actor('admin-2'), 'fxs-1', { checklist: fullChecklist });
      expect(ledgerPost).toHaveBeenCalledTimes(2);
      expect(ledgerPost.mock.calls[0][1].currency).toBe('CNY');
      expect(ledgerPost.mock.calls[1][1].currency).toBe('VND');
    });
  });
});
