import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import {
  buildReportCsv,
  buildReportPdf,
  buildReportXlsx,
  type ReportDocument,
} from './report-export';
import type { ReportFormat } from './reports.dto';

// P4.28 - finance reports built directly from the ledger.
//
// Cash flow is every entry on the CVC bank account in the period (debit = in,
// credit = out), grouped by transaction type. Supplier payables and user
// liabilities are credit-normal balances on SUP-*/CUS-* accounts; held money is
// the wallet reservation cache. Every number therefore reconciles to the same
// immutable rows the ledger APIs expose.
const BANK_ACCOUNT_CODE = 'CVC-BANK';
const SUPPLIER_PREFIX = 'SUP-';
const WALLET_PREFIX = 'CUS-';

export interface CashflowReport {
  report: 'cashflow';
  period: { from: string; to: string };
  generatedAt: string;
  currency: string;
  cashflow: {
    moneyIn: string;
    moneyOut: string;
    net: string;
    byType: Array<{
      type: string;
      moneyIn: string;
      moneyOut: string;
      net: string;
      transactions: number;
    }>;
  };
  feeRevenue: {
    total: string;
    byAccount: Array<{ accountCode: string; accountName: string; amount: string }>;
  };
  supplierPayables: {
    total: string;
    byAccount: Array<{ accountCode: string; accountName: string; balance: string }>;
  };
  heldMoney: {
    total: string;
    byUser: Array<{
      userId: string;
      currency: string;
      balance: string;
      held: string;
      available: string;
    }>;
  };
  userLiabilities: { total: string };
}

export interface UserStatementReport {
  report: 'user-statement';
  user: { id: string; email: string };
  period: { from: string; to: string };
  generatedAt: string;
  currency: string;
  openingBalance: string;
  closingBalance: string;
  totalIn: string;
  totalOut: string;
  held: string;
  available: string;
  rows: Array<{
    time: string;
    transactionId: string;
    type: string;
    reference: string;
    note: string;
    side: string;
    direction: 'IN' | 'OUT';
    amount: string;
    balance: string;
  }>;
}

export interface ReportFile {
  filename: string;
  contentType: string;
  body: Buffer;
}

function zero(): Prisma.Decimal {
  return new Prisma.Decimal(0);
}

function decimal(value: Prisma.Decimal | null | undefined): Prisma.Decimal {
  return value ?? zero();
}

function money(value: Prisma.Decimal): string {
  return value.toFixed(2);
}

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async cashflow(query: { from?: Date; to?: Date }): Promise<CashflowReport> {
    const period = this.period(query);

    const bank = await this.prisma.ledgerEntry.findMany({
      where: {
        account: { code: BANK_ACCOUNT_CODE },
        createdAt: { gte: period.from, lte: period.to },
      },
      select: {
        side: true,
        amount: true,
        transaction: { select: { id: true, type: true } },
      },
    });

    const byType = new Map<
      string,
      { moneyIn: Prisma.Decimal; moneyOut: Prisma.Decimal; transactions: Set<string> }
    >();
    let moneyIn = zero();
    let moneyOut = zero();
    for (const entry of bank) {
      const bucket = byType.get(entry.transaction.type) ?? {
        moneyIn: zero(),
        moneyOut: zero(),
        transactions: new Set<string>(),
      };
      bucket.transactions.add(entry.transaction.id);
      if (entry.side === 'DEBIT') {
        bucket.moneyIn = bucket.moneyIn.plus(entry.amount);
        moneyIn = moneyIn.plus(entry.amount);
      } else {
        bucket.moneyOut = bucket.moneyOut.plus(entry.amount);
        moneyOut = moneyOut.plus(entry.amount);
      }
      byType.set(entry.transaction.type, bucket);
    }

    const revenue = await this.prisma.ledgerEntry.findMany({
      where: {
        account: { type: 'REVENUE' },
        createdAt: { gte: period.from, lte: period.to },
      },
      select: {
        side: true,
        amount: true,
        account: { select: { code: true, name: true } },
      },
    });
    const feeByAccount = new Map<string, { name: string; amount: Prisma.Decimal }>();
    for (const entry of revenue) {
      const bucket = feeByAccount.get(entry.account.code) ?? {
        name: entry.account.name,
        amount: zero(),
      };
      bucket.amount =
        entry.side === 'CREDIT'
          ? bucket.amount.plus(entry.amount)
          : bucket.amount.minus(entry.amount);
      feeByAccount.set(entry.account.code, bucket);
    }
    let feeTotal = zero();
    for (const bucket of feeByAccount.values()) feeTotal = feeTotal.plus(bucket.amount);

    const [payableSums, payableAccounts] = await Promise.all([
      this.prisma.ledgerEntry.groupBy({
        by: ['accountId', 'side'],
        where: { account: { code: { startsWith: SUPPLIER_PREFIX } } },
        _sum: { amount: true },
      }),
      this.prisma.ledgerAccount.findMany({
        where: { code: { startsWith: SUPPLIER_PREFIX } },
        select: { id: true, code: true, name: true },
      }),
    ]);
    const payableByAccount = new Map<string, Prisma.Decimal>();
    for (const row of payableSums) {
      const current = payableByAccount.get(row.accountId) ?? zero();
      const amount = decimal(row._sum.amount);
      payableByAccount.set(
        row.accountId,
        row.side === 'CREDIT' ? current.plus(amount) : current.minus(amount),
      );
    }
    const payables = payableAccounts
      .map((account) => ({
        accountCode: account.code,
        accountName: account.name,
        balance: payableByAccount.get(account.id) ?? zero(),
      }))
      .sort((a, b) => b.balance.comparedTo(a.balance));
    const payableTotal = payables.reduce((sum, row) => sum.plus(row.balance), zero());

    const [wallets, liabilitySums] = await Promise.all([
      this.prisma.wallet.findMany({
        where: { heldBalance: { gt: 0 } },
        select: { userId: true, currency: true, balance: true, heldBalance: true },
        orderBy: { heldBalance: 'desc' },
      }),
      this.prisma.ledgerEntry.groupBy({
        by: ['side'],
        where: { account: { code: { startsWith: WALLET_PREFIX } } },
        _sum: { amount: true },
      }),
    ]);
    const heldTotal = wallets.reduce((sum, row) => sum.plus(row.heldBalance), zero());
    let liabilityTotal = zero();
    for (const row of liabilitySums) {
      const amount = decimal(row._sum.amount);
      liabilityTotal =
        row.side === 'CREDIT' ? liabilityTotal.plus(amount) : liabilityTotal.minus(amount);
    }

    return {
      report: 'cashflow',
      period: { from: period.from.toISOString(), to: period.to.toISOString() },
      generatedAt: new Date().toISOString(),
      currency: 'VND',
      cashflow: {
        moneyIn: money(moneyIn),
        moneyOut: money(moneyOut),
        net: money(moneyIn.minus(moneyOut)),
        byType: [...byType.entries()]
          .map(([type, bucket]) => ({
            type,
            moneyIn: money(bucket.moneyIn),
            moneyOut: money(bucket.moneyOut),
            net: money(bucket.moneyIn.minus(bucket.moneyOut)),
            transactions: bucket.transactions.size,
          }))
          .sort((a, b) => a.type.localeCompare(b.type)),
      },
      feeRevenue: {
        total: money(feeTotal),
        byAccount: [...feeByAccount.entries()].map(([accountCode, bucket]) => ({
          accountCode,
          accountName: bucket.name,
          amount: money(bucket.amount),
        })),
      },
      supplierPayables: {
        total: money(payableTotal),
        byAccount: payables.map((row) => ({
          accountCode: row.accountCode,
          accountName: row.accountName,
          balance: money(row.balance),
        })),
      },
      heldMoney: {
        total: money(heldTotal),
        byUser: wallets.map((row) => ({
          userId: row.userId,
          currency: row.currency,
          balance: money(row.balance),
          held: money(row.heldBalance),
          available: money(
            row.balance.minus(row.heldBalance).lt(0) ? zero() : row.balance.minus(row.heldBalance),
          ),
        })),
      },
      userLiabilities: { total: money(liabilityTotal) },
    };
  }

  async payables(query: { from?: Date; to?: Date }): Promise<CashflowReport> {
    return this.cashflow(query);
  }

  async userStatement(
    userId: string,
    query: { from?: Date; to?: Date },
  ): Promise<UserStatementReport> {
    const period = this.period(query);
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true },
    });
    if (!user) {
      throw new NotFoundException({
        code: 'REPORT_USER_NOT_FOUND',
        message: 'Không tìm thấy người dùng.',
      });
    }
    const wallet = await this.prisma.wallet.findUnique({ where: { userId } });
    const account = await this.prisma.ledgerAccount.findUnique({
      where: { code: `${WALLET_PREFIX}${userId}` },
      select: { id: true, currency: true },
    });

    let opening = zero();
    let totalIn = zero();
    let totalOut = zero();
    let rows: UserStatementReport['rows'] = [];
    if (account) {
      const openingSums = await this.prisma.ledgerEntry.groupBy({
        by: ['side'],
        where: { accountId: account.id, createdAt: { lt: period.from } },
        _sum: { amount: true },
      });
      for (const row of openingSums) {
        const amount = decimal(row._sum.amount);
        opening = row.side === 'CREDIT' ? opening.plus(amount) : opening.minus(amount);
      }

      const entries = await this.prisma.ledgerEntry.findMany({
        where: {
          accountId: account.id,
          createdAt: { gte: period.from, lte: period.to },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          side: true,
          amount: true,
          note: true,
          createdAt: true,
          transaction: {
            select: { id: true, type: true, refType: true, refId: true, note: true },
          },
        },
      });

      let running = opening;
      rows = entries.map((entry) => {
        if (entry.side === 'CREDIT') {
          running = running.plus(entry.amount);
          totalIn = totalIn.plus(entry.amount);
        } else {
          running = running.minus(entry.amount);
          totalOut = totalOut.plus(entry.amount);
        }
        return {
          time: entry.createdAt.toISOString(),
          transactionId: entry.transaction.id,
          type: entry.transaction.type,
          reference: [entry.transaction.refType, entry.transaction.refId]
            .filter(Boolean)
            .join(': '),
          note: entry.note ?? entry.transaction.note ?? '',
          side: entry.side,
          direction: entry.side === 'CREDIT' ? 'IN' : 'OUT',
          amount: money(entry.amount),
          balance: money(running),
        };
      });
    }

    const closing = opening.plus(totalIn).minus(totalOut);
    const held = wallet?.heldBalance ?? zero();
    const available = closing.minus(held).lt(0) ? zero() : closing.minus(held);
    return {
      report: 'user-statement',
      user,
      period: { from: period.from.toISOString(), to: period.to.toISOString() },
      generatedAt: new Date().toISOString(),
      currency: account?.currency ?? wallet?.currency ?? 'VND',
      openingBalance: money(opening),
      closingBalance: money(closing),
      totalIn: money(totalIn),
      totalOut: money(totalOut),
      held: money(held),
      available: money(available),
      rows,
    };
  }

  exportCashflow(report: CashflowReport, format: ReportFormat): ReportFile {
    const doc = this.cashflowDocument(report);
    return this.file(`cvc-cashflow-${report.period.from.slice(0, 10)}`, doc, format);
  }

  exportPayables(report: CashflowReport, format: ReportFormat): ReportFile {
    const doc: ReportDocument = {
      title: 'CVC - Công nợ nhà cung cấp & tiền đang giữ',
      subtitle: `Kỳ ${report.period.from.slice(0, 10)} -> ${report.period.to.slice(0, 10)}`,
      tables: [
        {
          name: 'Công nợ nhà cung cấp',
          headers: ['Mã tài khoản', 'Tên', 'Số dư'],
          rows: [
            ...report.supplierPayables.byAccount.map((row) => [
              row.accountCode,
              row.accountName,
              row.balance,
            ]),
            ['Tổng', '', report.supplierPayables.total],
          ],
        },
        {
          name: 'Tiền đang giữ của người dùng',
          headers: ['Người dùng', 'Tiền tệ', 'Tổng ví', 'Tạm giữ', 'Khả dụng'],
          rows: [
            ...report.heldMoney.byUser.map((row) => [
              row.userId,
              row.currency,
              row.balance,
              row.held,
              row.available,
            ]),
            ['Tổng', '', '', report.heldMoney.total, ''],
          ],
        },
        {
          name: 'Doanh thu phí trong kỳ',
          headers: ['Mã tài khoản', 'Tên', 'Số tiền'],
          rows: [
            ...report.feeRevenue.byAccount.map((row) => [
              row.accountCode,
              row.accountName,
              row.amount,
            ]),
            ['Tổng', '', report.feeRevenue.total],
          ],
        },
      ],
    };
    return this.file(`cvc-payables-${report.period.from.slice(0, 10)}`, doc, format);
  }

  exportUserStatement(report: UserStatementReport, format: ReportFormat): ReportFile {
    const doc: ReportDocument = {
      title: 'CVC - Sao kê người dùng',
      subtitle: `${report.user.email} - kỳ ${report.period.from.slice(0, 10)} -> ${report.period.to.slice(0, 10)}`,
      tables: [
        {
          name: 'Tổng hợp',
          headers: ['Chỉ tiêu', 'Số tiền'],
          rows: [
            ['Số dư đầu kỳ', report.openingBalance],
            ['Phát sinh tăng', report.totalIn],
            ['Phát sinh giảm', report.totalOut],
            ['Số dư cuối kỳ', report.closingBalance],
            ['Đang tạm giữ', report.held],
            ['Khả dụng', report.available],
          ],
        },
        {
          name: 'Bút toán',
          headers: [
            'Thời gian',
            'Mã bút toán',
            'Loại',
            'Nghiệp vụ',
            'Ghi chú',
            'Số tiền',
            'Chiều',
            'Số dư',
          ],
          rows: report.rows.map((row) => [
            row.time.slice(0, 16).replace('T', ' '),
            row.transactionId,
            row.type,
            row.reference,
            row.note,
            row.amount,
            row.direction,
            row.balance,
          ]),
        },
      ],
    };
    return this.file(`cvc-user-statement-${report.user.id}`, doc, format);
  }

  private cashflowDocument(report: CashflowReport): ReportDocument {
    return {
      title: 'CVC - Báo cáo dòng tiền & công nợ',
      subtitle: `Kỳ ${report.period.from.slice(0, 10)} -> ${report.period.to.slice(0, 10)}`,
      tables: [
        {
          name: 'Tổng hợp',
          headers: ['Chỉ tiêu', 'Số tiền'],
          rows: [
            ['Tiền vào', report.cashflow.moneyIn],
            ['Tiền ra', report.cashflow.moneyOut],
            ['Chênh lệch', report.cashflow.net],
            ['Doanh thu phí', report.feeRevenue.total],
            ['Công nợ nhà cung cấp', report.supplierPayables.total],
            ['Tiền đang giữ', report.heldMoney.total],
            ['Nợ ví người dùng', report.userLiabilities.total],
          ],
        },
        {
          name: 'Dòng tiền theo loại nghiệp vụ',
          headers: ['Loại', 'Tiền vào', 'Tiền ra', 'Chênh lệch', 'Số bút toán'],
          rows: report.cashflow.byType.map((row) => [
            row.type,
            row.moneyIn,
            row.moneyOut,
            row.net,
            row.transactions,
          ]),
        },
        {
          name: 'Công nợ nhà cung cấp',
          headers: ['Mã tài khoản', 'Tên', 'Số dư'],
          rows: report.supplierPayables.byAccount.map((row) => [
            row.accountCode,
            row.accountName,
            row.balance,
          ]),
        },
        {
          name: 'Tiền đang giữ',
          headers: ['Người dùng', 'Tiền tệ', 'Tổng ví', 'Tạm giữ', 'Khả dụng'],
          rows: report.heldMoney.byUser.map((row) => [
            row.userId,
            row.currency,
            row.balance,
            row.held,
            row.available,
          ]),
        },
        {
          name: 'Doanh thu phí',
          headers: ['Mã tài khoản', 'Tên', 'Số tiền'],
          rows: report.feeRevenue.byAccount.map((row) => [
            row.accountCode,
            row.accountName,
            row.amount,
          ]),
        },
      ],
    };
  }

  private file(prefix: string, doc: ReportDocument, format: ReportFormat): ReportFile {
    if (format === 'csv') {
      return {
        filename: `${prefix}.csv`,
        contentType: 'text/csv; charset=utf-8',
        body: buildReportCsv(doc),
      };
    }
    if (format === 'xlsx') {
      return {
        filename: `${prefix}.xlsx`,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        body: buildReportXlsx(doc),
      };
    }
    return {
      filename: `${prefix}.pdf`,
      contentType: 'application/pdf',
      body: buildReportPdf(doc),
    };
  }

  private period(input: { from?: Date; to?: Date }): { from: Date; to: Date } {
    const to = input.to ?? new Date();
    const from =
      input.from ?? new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), 1, 0, 0, 0, 0));
    if (
      Number.isNaN(from.getTime()) ||
      Number.isNaN(to.getTime()) ||
      from.getTime() > to.getTime()
    ) {
      throw new BadRequestException({
        code: 'REPORT_INVALID_PERIOD',
        message: 'Khoảng thời gian báo cáo không hợp lệ.',
      });
    }
    return { from, to };
  }
}
