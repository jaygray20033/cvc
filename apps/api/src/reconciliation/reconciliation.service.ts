import { createHash } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type ReconciliationItemKind } from '@prisma/client';

import { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { ConservationService } from '../common/ledger/conservation.service';
import { LedgerService } from '../common/ledger/ledger.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SystemSettingsService } from '../settings/system-settings.service';
import { WalletService } from '../wallet/wallet.service';
import { parseBankStatement, type ParsedStatementRow } from './bank-statement-parser';
import type {
  AssignReconciliationItemInput,
  ImportBankStatementInput,
  ListBankStatementsInput,
  ListReconciliationRunsInput,
  ListStatementLinesInput,
  RefundExcessInput,
  ResolveDuplicateItemInput,
  RunReconciliationInput,
} from './reconciliation.dto';

// P4.27 - manual reconciliation against a bank statement.
//
// The import stores each statement line; a run suggests/creates one item per
// discrepancy. Reference codes in the memo (CVC-PAY-..., PO..., WD...) are the
// strongest signal, then amount + date. Nothing is auto-resolved: finance
// confirms (assign), ignores, refunds an excess or reverses a wrong approval.
// A reversal is a new balanced ledger transaction with the original sides
// swapped - entries are never edited (P4.23).
const PAYMENT_PAID_STATUSES = ['APPROVED', 'PARTIAL', 'CONFIRMED'] as const;
const PAYMENT_LEDGER_REF_TYPES = ['payment', 'participation_payment', 'retail_deposit'] as const;
const PAYMENT_SUGGEST_STATUSES = [
  'APPROVED',
  'PARTIAL',
  'CONFIRMED',
  'PROOF_SUBMITTED',
  'AWAITING_PROOF',
] as const;
const FINANCE_ROLES = ['admin_finance', 'admin_super'] as const;
const MAX_STATEMENT_LINES = 5000;

type DocType = 'payment' | 'payout' | 'withdrawal';

interface DocRef {
  type: DocType;
  id: string;
  no: string;
  amount: Prisma.Decimal;
  currency: string;
  status: string;
  referenceCode: string | null;
  userId?: string;
  payeeId?: string;
  date: Date | null;
}

interface DocFilter {
  matchedPaymentId?: string;
  matchedPayoutId?: string;
  matchedWithdrawalId?: string;
}

interface Suggestion {
  type: DocType;
  id: string;
  no: string;
  amount: string;
  status: string;
  date: string | null;
  score: number;
}

const REFERENCE_RE = /\b(?:CVC-[A-Z0-9]+(?:-[A-Z0-9]+)+|(?:PAY|PAR|RTL|PO|WD)[0-9A-F]{6,})\b/gi;

function extractReferences(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(REFERENCE_RE)) found.add(match[0].toUpperCase());
  return [...found];
}

function csvCell(value: unknown): string {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

@Injectable()
export class ReconciliationService {
  private readonly logger = new Logger(ReconciliationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly wallet: WalletService,
    private readonly conservation: ConservationService,
    private readonly notifications: NotificationsService,
    private readonly settings: SystemSettingsService,
    private readonly audit: AuditService,
  ) {}

  // ---- statement imports ----

  async importStatement(actor: AccessPayload, input: ImportBankStatementInput) {
    const buffer =
      input.encoding === 'base64'
        ? Buffer.from(input.content, 'base64')
        : Buffer.from(input.content, 'utf8');
    if (buffer.length === 0) {
      throw this.badRequest('BANK_STATEMENT_EMPTY', 'Tệp sao kê rỗng.');
    }
    const fileHash = createHash('sha256').update(buffer).digest('hex');
    const existing = await this.prisma.bankStatementImport.findUnique({
      where: { fileHash },
      select: { id: true, fileName: true },
    });
    if (existing) {
      throw new ConflictException({
        code: 'BANK_STATEMENT_DUPLICATE',
        message: `Sao kê này đã được nhập (${existing.fileName}).`,
        importId: existing.id,
      });
    }

    let rows: ParsedStatementRow[];
    try {
      rows = parseBankStatement(buffer, input.fileName);
    } catch (error) {
      throw this.badRequest(
        'BANK_STATEMENT_PARSE_FAILED',
        `Không đọc được sao kê: ${error instanceof Error ? error.message : 'định dạng không hỗ trợ'}.`,
      );
    }
    if (rows.length === 0) {
      throw this.badRequest('BANK_STATEMENT_EMPTY', 'Sao kê không có dòng giao dịch hợp lệ.');
    }
    if (rows.length > MAX_STATEMENT_LINES) {
      throw this.badRequest(
        'BANK_STATEMENT_TOO_LARGE',
        `Sao kê tối đa ${MAX_STATEMENT_LINES} dòng mỗi lần nhập.`,
      );
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const statement = await tx.bankStatementImport.create({
        data: {
          fileName: input.fileName.slice(0, 255),
          fileHash,
          status: 'COMPLETED',
          totalLines: rows.length,
          importedById: actor.sub,
        },
      });
      await tx.bankStatementLine.createMany({
        data: rows.map((row) => ({
          importId: statement.id,
          lineNo: row.lineNo,
          transactionDate: row.transactionDate,
          description: row.description,
          amount: row.amount,
          reference: row.reference,
        })),
      });
      return statement;
    });

    await this.audit.log({
      actorId: actor.sub,
      action: 'reconciliation.import',
      entityType: 'BankStatementImport',
      entityId: created.id,
      after: { fileName: created.fileName, lines: rows.length, fileHash },
    });
    this.logger.log({ importId: created.id, lines: rows.length }, 'bank statement imported');
    return this.getImport(created.id, { page: 1, limit: 50 });
  }

  async listImports(query: ListBankStatementsInput) {
    const [total, rows] = await Promise.all([
      this.prisma.bankStatementImport.count(),
      this.prisma.bankStatementImport.findMany({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          fileName: true,
          status: true,
          totalLines: true,
          createdAt: true,
          importedBy: { select: { id: true, email: true } },
          _count: { select: { runs: true } },
        },
      }),
    ]);
    return { items: rows, total, page: query.page, limit: query.limit };
  }

  async getImport(importId: string, query: ListStatementLinesInput) {
    const statement = await this.prisma.bankStatementImport.findUnique({
      where: { id: importId },
      select: {
        id: true,
        fileName: true,
        status: true,
        totalLines: true,
        createdAt: true,
        importedBy: { select: { id: true, email: true } },
      },
    });
    if (!statement) throw this.importNotFound();

    const where: Prisma.BankStatementLineWhereInput = { importId };
    if (query.status) where.status = query.status;
    const [total, lines, counts, latestRun] = await Promise.all([
      this.prisma.bankStatementLine.count({ where }),
      this.prisma.bankStatementLine.findMany({
        where,
        orderBy: [{ lineNo: 'asc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.bankStatementLine.groupBy({
        by: ['status'],
        where: { importId },
        _count: { _all: true },
      }),
      this.prisma.reconciliationRun.findFirst({
        where: { importId },
        orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
        select: { id: true, status: true, summary: true, startedAt: true, finishedAt: true },
      }),
    ]);
    const byStatus = Object.fromEntries(counts.map((row) => [row.status, row._count._all]));
    return {
      ...statement,
      counts: {
        matched: byStatus.MATCHED ?? 0,
        unmatched: byStatus.UNMATCHED ?? 0,
        ignored: byStatus.IGNORED ?? 0,
      },
      latestRun,
      lines: {
        items: lines.map((line) => this.viewLine(line)),
        total,
        page: query.page,
        limit: query.limit,
      },
    };
  }

  async listLines(importId: string, query: ListStatementLinesInput) {
    const exists = await this.prisma.bankStatementImport.findUnique({
      where: { id: importId },
      select: { id: true },
    });
    if (!exists) throw this.importNotFound();
    const where: Prisma.BankStatementLineWhereInput = { importId };
    if (query.status) where.status = query.status;
    const [total, rows] = await Promise.all([
      this.prisma.bankStatementLine.count({ where }),
      this.prisma.bankStatementLine.findMany({
        where,
        orderBy: [{ lineNo: 'asc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);
    return {
      items: rows.map((row) => this.viewLine(row)),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  // ---- reconciliation runs ----

  async run(actor: AccessPayload, input: RunReconciliationInput) {
    const statement = await this.prisma.bankStatementImport.findUnique({
      where: { id: input.importId },
      include: { lines: { orderBy: { lineNo: 'asc' } } },
    });
    if (!statement) throw this.importNotFound();
    if (statement.lines.length === 0) {
      throw this.badRequest('BANK_STATEMENT_EMPTY', 'Sao kê chưa có dòng giao dịch.');
    }

    const dates = statement.lines.map((line) => line.transactionDate.getTime());
    const periodStart = new Date(Math.min(...dates));
    const periodEnd = new Date(Math.max(...dates) + 86_400_000 - 1);

    const run = await this.prisma.reconciliationRun.create({
      data: {
        scope: 'bank_statement',
        importId: statement.id,
        periodStart,
        periodEnd,
        ranById: actor.sub,
        status: 'RUNNING',
      },
    });

    try {
      const summary = await this.process(statement.lines, run.id, statement.id);
      const finished = await this.prisma.reconciliationRun.update({
        where: { id: run.id },
        data: { status: 'COMPLETED', finishedAt: new Date(), summary },
      });
      await this.audit.log({
        actorId: actor.sub,
        action: 'reconciliation.run',
        entityType: 'ReconciliationRun',
        entityId: run.id,
        after: summary,
      });
      // P5.15: immediately surface any approved payment past N days with no bank line.
      await this.scanSuspectedFakeProofs();
      this.logger.log({ runId: run.id, ...summary }, 'reconciliation run completed');
      return this.getRun(finished.id);
    } catch (error) {
      await this.prisma.reconciliationRun.update({
        where: { id: run.id },
        data: {
          status: 'FAILED',
          finishedAt: new Date(),
          summary: { error: error instanceof Error ? error.message : String(error) },
        },
      });
      throw error;
    }
  }

  async listRuns(query: ListReconciliationRunsInput) {
    const where: Prisma.ReconciliationRunWhereInput = query.status ? { status: query.status } : {};
    const [total, rows] = await Promise.all([
      this.prisma.reconciliationRun.count({ where }),
      this.prisma.reconciliationRun.findMany({
        where,
        orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          status: true,
          scope: true,
          periodStart: true,
          periodEnd: true,
          startedAt: true,
          finishedAt: true,
          summary: true,
          import: { select: { id: true, fileName: true } },
          ranBy: { select: { id: true, email: true } },
          _count: { select: { items: true } },
        },
      }),
    ]);
    return { items: rows, total, page: query.page, limit: query.limit };
  }

  async getRun(runId: string) {
    const run = await this.prisma.reconciliationRun.findUnique({
      where: { id: runId },
      select: {
        id: true,
        status: true,
        scope: true,
        periodStart: true,
        periodEnd: true,
        startedAt: true,
        finishedAt: true,
        summary: true,
        import: { select: { id: true, fileName: true } },
        ranBy: { select: { id: true, email: true } },
        items: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            kind: true,
            status: true,
            refType: true,
            refId: true,
            detail: true,
            resolvedAt: true,
            resolvedBy: { select: { id: true, email: true } },
            createdAt: true,
          },
        },
      },
    });
    if (!run) throw this.runNotFound();
    return {
      ...run,
      counts: run.items.reduce<Record<string, number>>((acc, item) => {
        acc[item.kind] = (acc[item.kind] ?? 0) + 1;
        return acc;
      }, {}),
    };
  }

  // POST /admin/reconciliation/items/:id/assign - manual match confirmation.
  async assign(actor: AccessPayload, itemId: string, input: AssignReconciliationItemInput) {
    const item = await this.loadOpenItem(itemId);
    const [line, doc] = await Promise.all([
      this.prisma.bankStatementLine.findUnique({ where: { id: input.bankLineId } }),
      this.loadDoc(input.targetType, input.targetId),
    ]);
    if (!line) throw this.lineNotFound();
    if (line.amount.abs().cmp(doc.amount) !== 0) {
      throw new ConflictException({
        code: 'RECONCILIATION_AMOUNT_MISMATCH',
        message: `Số tiền sao kê ${line.amount.abs()} khác chứng từ ${doc.amount}.`,
      });
    }
    if (!this.directionMatches(doc.type, line.amount)) {
      throw new ConflictException({
        code: 'RECONCILIATION_DIRECTION_MISMATCH',
        message: 'Chiều tiền của sao kê không khớp loại chứng từ.',
      });
    }
    const already = await this.prisma.bankStatementLine.findFirst({
      where: { ...this.docFilter(doc), id: { not: line.id } },
      select: { id: true },
    });
    if (already) {
      throw new ConflictException({
        code: 'RECONCILIATION_ALREADY_MATCHED',
        message: 'Chứng từ này đã được khớp với một dòng sao kê khác.',
      });
    }

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.bankStatementLine.update({
        where: { id: line.id },
        data: { ...this.matchData(doc), status: 'MATCHED', matchedAt: now },
      });
      await tx.reconciliationItem.update({
        where: { id: item.id },
        data: {
          status: 'RESOLVED',
          resolvedById: actor.sub,
          resolvedAt: now,
          detail: this.withResolution(item.detail, {
            action: 'assign',
            targetType: doc.type,
            targetId: doc.id,
            bankLineId: line.id,
            note: input.note ?? null,
          }),
        },
      });
      await this.resolveRelated(tx, actor.sub, now, doc, line.id, item.id);
    });

    await this.audit.log({
      actorId: actor.sub,
      action: 'reconciliation.assign',
      entityType: 'ReconciliationItem',
      entityId: item.id,
      after: { targetType: doc.type, targetId: doc.id, bankLineId: line.id },
    });
    return this.getItem(item.id);
  }

  // POST /admin/reconciliation/items/:id/ignore
  async ignore(actor: AccessPayload, itemId: string, reason: string) {
    const item = await this.loadOpenItem(itemId);
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.reconciliationItem.update({
        where: { id: item.id },
        data: {
          status: 'IGNORED',
          resolvedById: actor.sub,
          resolvedAt: now,
          detail: this.withResolution(item.detail, { action: 'ignore', reason }),
        },
      });
      // A bank line the admin dismissed must not stay UNMATCHED forever.
      if (item.refType === 'bank_statement_line' && item.refId) {
        await tx.bankStatementLine.updateMany({
          where: { id: item.refId, status: 'UNMATCHED' },
          data: { status: 'IGNORED' },
        });
      }
    });
    await this.audit.log({
      actorId: actor.sub,
      action: 'reconciliation.ignore',
      entityType: 'ReconciliationItem',
      entityId: item.id,
      after: { reason },
    });
    return this.getItem(item.id);
  }

  // POST /admin/reconciliation/items/:id/reverse - wrong approval: post the
  // mirrored transaction, close the document, and notify the affected user
  // (P5.16). Entries themselves stay untouched.
  async reverse(actor: AccessPayload, itemId: string, reason: string) {
    const item = await this.loadOpenItem(itemId);
    if (!item.refType || !item.refId || !this.isDocType(item.refType)) {
      throw this.conflict('RECONCILIATION_NO_DOCUMENT', 'Dòng này không gắn với chứng từ để đảo.');
    }
    const doc = await this.loadDoc(item.refType, item.refId);
    const now = new Date();

    const result = await this.prisma.$transaction(async (tx) => {
      const original = await tx.ledgerTransaction.findFirst({
        where:
          doc.type === 'payment'
            ? { refType: { in: [...PAYMENT_LEDGER_REF_TYPES] }, refId: doc.id }
            : { refType: doc.type, refId: doc.id },
        include: { entries: { include: { account: true } } },
      });
      if (!original) {
        throw new ConflictException({
          code: 'RECONCILIATION_NO_LEDGER_ENTRY',
          message: 'Chứng từ này chưa có bút toán sổ cái để đảo.',
        });
      }

      if (doc.type === 'payment' && doc.userId) {
        const wallet = await tx.wallet.findUnique({
          where: { userId: doc.userId },
          select: { balance: true, heldBalance: true },
        });
        if (wallet && wallet.balance.minus(wallet.heldBalance).lt(doc.amount)) {
          throw new ConflictException({
            code: 'WALLET_INSUFFICIENT_FOR_REVERSAL',
            message:
              'Số dư khả dụng trong ví người dùng không đủ để đảo bút toán tự động (đã phát sinh rút/chi). Vui lòng đóng băng ví và xử lý thủ công theo Runbook.',
          });
        }
      }

      const posted = await this.ledger.post(tx, {
        type: 'ADJUSTMENT',
        refType: 'reversal',
        refId: original.id,
        currency: original.currency,
        createdById: actor.sub,
        note: `Đảo bút toán duyệt nhầm (${doc.no}): ${reason}`,
        idempotencyKey: `reversal:${original.id}`,
        lines: original.entries.map((entry) => ({
          accountCode: entry.account.code,
          accountName: entry.account.name,
          accountType: entry.account.type,
          side: entry.side === 'DEBIT' ? 'CREDIT' : 'DEBIT',
          amount: entry.amount,
          note: `Đảo ${entry.id}`,
        })),
      });

      if (doc.type === 'payment') {
        const paymentRow = await tx.payment.findUnique({
          where: { id: doc.id },
          select: { purposeType: true, purposeId: true, amount: true },
        });
        await tx.payment.update({
          where: { id: doc.id },
          data: {
            status: 'REJECTED',
            exceptionCode: 'APPROVAL_REVERSED',
            reversedAt: now,
            reversedById: actor.sub,
            reversalReason: reason,
            reversalLedgerTxId: posted.transactionId,
            note: `Đảo duyệt nhầm: ${reason}`.slice(0, 500),
          },
        });
        if (paymentRow?.purposeType && paymentRow.purposeId) {
          await tx.payment.updateMany({
            where: {
              purposeType: paymentRow.purposeType,
              purposeId: paymentRow.purposeId,
              id: { not: doc.id },
              status: 'AWAITING_PROOF',
              note: { contains: doc.no },
            },
            data: {
              status: 'EXPIRED',
              expiredAt: now,
              note: `Hủy tự động do đảo thanh toán gốc ${doc.no}`.slice(0, 500),
            },
          });
          if (paymentRow.purposeType === 'participation') {
            const part = await tx.participation.findUnique({
              where: { id: paymentRow.purposeId },
              select: { id: true, amountPaid: true, status: true },
            });
            if (part) {
              const nextPaid = Prisma.Decimal.max(
                new Prisma.Decimal(0),
                part.amountPaid.minus(paymentRow.amount),
              );
              await tx.participation.update({
                where: { id: part.id },
                data: {
                  amountPaid: nextPaid,
                  ...(part.status === 'ACTIVE' ? { status: 'PENDING_PAYMENT', paidAt: null } : {}),
                },
              });
            }
          } else if (paymentRow.purposeType === 'retail_registration') {
            await tx.retailRegistration.updateMany({
              where: { id: paymentRow.purposeId, status: 'ACTIVE' },
              data: { status: 'PENDING_DEPOSIT', depositPaidAt: null, activatedAt: null },
            });
          }
        }
      } else if (doc.type === 'payout') {
        await tx.payout.update({
          where: { id: doc.id },
          data: { status: 'REJECTED', note: `Đảo duyệt nhầm: ${reason}`.slice(0, 500) },
        });
      } else {
        await tx.withdrawal.update({
          where: { id: doc.id },
          data: { status: 'FAILED', note: `Đảo duyệt nhầm: ${reason}`.slice(0, 500) },
        });
      }

      await tx.reconciliationItem.update({
        where: { id: item.id },
        data: {
          status: 'RESOLVED',
          resolvedById: actor.sub,
          resolvedAt: now,
          detail: this.withResolution(item.detail, {
            action: 'reverse',
            reason,
            reversalTransactionId: posted.transactionId,
            originalTransactionId: original.id,
          }),
        },
      });
      await this.resolveRelated(tx, actor.sub, now, doc, null, item.id);
      return { reversalTransactionId: posted.transactionId, alreadyReversed: posted.alreadyPosted };
    });

    // Reversing a wallet entry changes the cached liability.
    for (const code of await this.ledgerAccountsFor(doc.type, doc.id)) {
      if (code.startsWith('CUS-')) await this.wallet.syncCache(code.slice(4));
    }
    await this.conservation.runAfter('reconciliation.reverse');
    await this.audit.log({
      actorId: actor.sub,
      action: 'reconciliation.reverse',
      entityType: 'ReconciliationItem',
      entityId: item.id,
      after: { targetType: doc.type, targetId: doc.id, reason, ...result },
    });
    await this.notifyReversedDocument(doc, reason);
    return { ...(await this.getItem(item.id)), ...result };
  }

  // POST /admin/reconciliation/items/:id/refund-excess - the bank transfer was
  // larger than the approved document; credit the difference to the payer.
  async refundExcess(actor: AccessPayload, itemId: string, input: RefundExcessInput) {
    const item = await this.loadOpenItem(itemId);
    if (item.kind !== 'MISMATCH' || item.refType !== 'payment' || !item.refId) {
      throw this.conflict(
        'RECONCILIATION_NOT_OVERPAYMENT',
        'Chỉ hoàn phần thừa cho dòng lệch số tiền của thanh toán.',
      );
    }
    const detail = this.detailObject(item.detail);
    const bankLineId = typeof detail.bankLineId === 'string' ? detail.bankLineId : null;
    if (!bankLineId) {
      throw this.conflict('RECONCILIATION_NO_BANK_LINE', 'Dòng đối soát thiếu dòng sao kê.');
    }
    const [line, payment] = await Promise.all([
      this.prisma.bankStatementLine.findUnique({ where: { id: bankLineId } }),
      this.prisma.payment.findUnique({
        where: { id: item.refId },
        select: { id: true, userId: true, amount: true, currency: true },
      }),
    ]);
    if (!line || !payment)
      throw this.conflict('RECONCILIATION_NOT_FOUND', 'Không tìm thấy dữ liệu.');
    const excess = line.amount.abs().minus(payment.amount);
    if (excess.lte(0)) {
      throw this.conflict('RECONCILIATION_NO_EXCESS', 'Sao kê không vượt số tiền đã duyệt.');
    }

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await this.wallet.credit(tx, {
        userId: payment.userId,
        amount: excess,
        currency: payment.currency,
        createdById: actor.sub,
        refType: 'reconciliation_excess',
        refId: item.id,
        idempotencyKey: `recon-excess:${item.id}`,
        note: input.reason ?? `Hoàn phần thừa đối soát sao kê (${payment.id})`,
      });
      await tx.bankStatementLine.update({
        where: { id: line.id },
        data: {
          status: 'MATCHED',
          matchedAt: now,
          matchedPaymentId: payment.id,
          matchedPayoutId: null,
          matchedWithdrawalId: null,
        },
      });
      await tx.reconciliationItem.update({
        where: { id: item.id },
        data: {
          status: 'RESOLVED',
          resolvedById: actor.sub,
          resolvedAt: now,
          detail: this.withResolution(item.detail, {
            action: 'refund_excess',
            excess: excess.toFixed(2),
            bankLineId: line.id,
            note: input.reason ?? null,
          }),
        },
      });
      await this.resolveRelated(
        tx,
        actor.sub,
        now,
        { type: 'payment', id: payment.id } as DocRef,
        line.id,
        item.id,
      );
    });

    await this.conservation.runAfter('reconciliation.refund_excess');
    await this.audit.log({
      actorId: actor.sub,
      action: 'reconciliation.refund_excess',
      entityType: 'ReconciliationItem',
      entityId: item.id,
      after: { paymentId: payment.id, excess: excess.toFixed(2) },
    });
    return this.getItem(item.id);
  }

  // POST /admin/reconciliation/items/:id/resolve-duplicate (P5.16) - customer
  // accidentally transferred twice with the same payment reference; credit the
  // second incoming bank line to their wallet so they can withdraw or request
  // a manual refund payout.
  async resolveDuplicate(actor: AccessPayload, itemId: string, input: ResolveDuplicateItemInput) {
    const item = await this.loadOpenItem(itemId);
    if (item.kind !== 'DUPLICATE' || item.refType !== 'payment' || !item.refId) {
      throw this.conflict(
        'RECONCILIATION_NOT_DUPLICATE_PAYMENT',
        'Chỉ xử lý ghi có cho dòng chuyển khoản trùng của thanh toán khách hàng.',
      );
    }
    const detail = this.detailObject(item.detail);
    const bankLineId = typeof detail.bankLineId === 'string' ? detail.bankLineId : null;
    if (!bankLineId) {
      throw this.conflict('RECONCILIATION_NO_BANK_LINE', 'Dòng đối soát thiếu dòng sao kê.');
    }
    const [line, payment] = await Promise.all([
      this.prisma.bankStatementLine.findUnique({ where: { id: bankLineId } }),
      this.prisma.payment.findUnique({
        where: { id: item.refId },
        select: { id: true, paymentNo: true, userId: true, currency: true },
      }),
    ]);
    if (!line || !payment) {
      throw this.conflict('RECONCILIATION_NOT_FOUND', 'Không tìm thấy dữ liệu.');
    }
    if (line.status === 'MATCHED') {
      throw this.conflict('RECONCILIATION_ALREADY_MATCHED', 'Dòng sao kê này đã được khớp.');
    }
    if (line.amount.lte(0)) {
      throw this.conflict(
        'RECONCILIATION_DIRECTION_MISMATCH',
        'Dòng sao kê trùng phải là dòng tiền vào (> 0).',
      );
    }

    const dupAmount = line.amount.abs();
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await this.wallet.credit(tx, {
        userId: payment.userId,
        amount: dupAmount,
        currency: payment.currency,
        createdById: actor.sub,
        refType: 'reconciliation_duplicate',
        refId: item.id,
        idempotencyKey: `recon-dup:${item.id}`,
        note: input.reason ?? `Ghi nhận khoản chuyển khoản trùng (${payment.paymentNo})`,
      });
      await tx.bankStatementLine.update({
        where: { id: line.id },
        data: {
          status: 'MATCHED',
          matchedAt: now,
          matchedPaymentId: payment.id,
          matchedPayoutId: null,
          matchedWithdrawalId: null,
        },
      });
      await tx.reconciliationItem.update({
        where: { id: item.id },
        data: {
          status: 'RESOLVED',
          resolvedById: actor.sub,
          resolvedAt: now,
          detail: this.withResolution(item.detail, {
            action: 'resolve_duplicate',
            creditedAmount: dupAmount.toFixed(2),
            bankLineId: line.id,
            note: input.reason ?? null,
          }),
        },
      });
    });

    await this.conservation.runAfter('reconciliation.resolve_duplicate');
    await this.audit.log({
      actorId: actor.sub,
      action: 'reconciliation.resolve_duplicate',
      entityType: 'ReconciliationItem',
      entityId: item.id,
      after: {
        paymentId: payment.id,
        paymentNo: payment.paymentNo,
        creditedAmount: dupAmount.toFixed(2),
        bankLineId: line.id,
      },
    });
    await this.notifications.emit('payment.duplicate_credited', payment.userId, {
      documentNo: payment.paymentNo,
      amount: dupAmount.toFixed(2),
      currency: payment.currency,
    });
    return this.getItem(item.id);
  }

  async getItem(itemId: string) {
    const item = await this.prisma.reconciliationItem.findUnique({
      where: { id: itemId },
      select: {
        id: true,
        runId: true,
        kind: true,
        status: true,
        refType: true,
        refId: true,
        detail: true,
        resolvedAt: true,
        resolvedBy: { select: { id: true, email: true } },
        createdAt: true,
        updatedAt: true,
      },
    });
    if (!item) throw this.itemNotFound();
    return item;
  }

  // GET /admin/reconciliation/runs/:id/report?format=csv|json
  async report(runId: string, format: 'csv' | 'json') {
    const run = await this.getRun(runId);
    if (format === 'json') return run;

    const header = [
      'Mã dòng',
      'Loại lệch',
      'Trạng thái',
      'Loại chứng từ',
      'Mã chứng từ',
      'Số tiền',
      'Tiền tệ',
      'Diễn giải sao kê',
      'Lý do',
      'Ghi chú xử lý',
    ];
    const lines = [header.map(csvCell).join(',')];
    for (const item of run.items) {
      const detail = this.detailObject(item.detail);
      lines.push(
        [
          item.id,
          item.kind,
          item.status,
          item.refType ?? '',
          typeof detail.documentNo === 'string' ? detail.documentNo : (item.refId ?? ''),
          typeof detail.amount === 'string' ? detail.amount : '',
          typeof detail.currency === 'string' ? detail.currency : 'VND',
          typeof detail.description === 'string' ? detail.description : '',
          typeof detail.reason === 'string' ? detail.reason : '',
          detail.resolution ? JSON.stringify(detail.resolution) : '',
        ]
          .map(csvCell)
          .join(','),
      );
    }
    const summary = run.summary as { matched?: number; checkedLines?: number } | null;
    lines.push(
      `# ${run.import?.fileName ?? run.id}: ${summary?.checkedLines ?? 0} dòng, khớp ${
        summary?.matched ?? 0
      }, lệch ${run.items.length}`,
    );
    return {
      filename: `cvc-reconciliation-${runId}.csv`,
      contentType: 'text/csv; charset=utf-8',
      body: `\uFEFF${lines.join('\r\n')}\r\n`,
    };
  }

  // Daily cron: nudge finance while discrepancies are still open.
  async dailyReminder(): Promise<{ sent: number; openItems: number }> {
    const since = new Date(Date.now() - 7 * 86_400_000);
    const open = await this.prisma.reconciliationItem.findMany({
      where: { status: 'OPEN', createdAt: { gte: since } },
      select: { kind: true },
    });
    if (open.length === 0) return { sent: 0, openItems: 0 };

    const counts = open.reduce<Record<string, number>>((acc, item) => {
      acc[item.kind] = (acc[item.kind] ?? 0) + 1;
      return acc;
    }, {});
    const roles = await this.prisma.userRole.findMany({
      where: { role: { in: [...FINANCE_ROLES] } },
      select: { userId: true },
    });
    const userIds = [...new Set(roles.map((row) => row.userId))];
    for (const userId of userIds) {
      await this.notifications.emit('reconciliation.daily_reminder', userId, {
        openItems: open.length,
        missing: counts.MISSING ?? 0,
        unmatched: (counts.UNMATCHED ?? 0) + (counts.WRONG_REFERENCE ?? 0),
      });
    }
    return { sent: userIds.length, openItems: open.length };
  }

  // P5.15: GET /admin/reconciliation/alerts — surfaces stale statement upload
  // warning, red alerts on approved proofs with no bank money received after N
  // days (suspected fake/edited proofs), and open discrepancy breakdown.
  async getAlerts(now = new Date()) {
    const [staleHours, missingDays, latestImport, openItems] = await Promise.all([
      this.settingNumber('reconciliation.statementStaleHours', 24),
      this.settingNumber('reconciliation.missingBankLineDays', 2),
      this.prisma.bankStatementImport.findFirst({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true, fileName: true, totalLines: true, createdAt: true },
      }),
      this.prisma.reconciliationItem.findMany({
        where: { status: 'OPEN' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 100,
        select: {
          id: true,
          runId: true,
          kind: true,
          status: true,
          refType: true,
          refId: true,
          detail: true,
          createdAt: true,
        },
      }),
    ]);

    const cutoffFake = new Date(now.getTime() - missingDays * 86_400_000);
    const suspectedRows = await this.prisma.payment.findMany({
      where: {
        status: { in: [...PAYMENT_PAID_STATUSES] },
        confirmedAt: { lte: cutoffFake },
        statementLines: { none: {} },
      },
      orderBy: [{ confirmedAt: 'asc' }, { id: 'asc' }],
      take: 100,
      select: {
        id: true,
        paymentNo: true,
        referenceCode: true,
        amount: true,
        currency: true,
        status: true,
        purposeType: true,
        purposeId: true,
        confirmedAt: true,
        confirmedById: true,
        fakeProofAlertedAt: true,
        user: { select: { id: true, email: true } },
      },
    });

    const openCountsRows = await this.prisma.reconciliationItem.groupBy({
      by: ['kind'],
      where: { status: 'OPEN' },
      _count: { _all: true },
    });
    const countsByKind = Object.fromEntries(
      openCountsRows.map((row) => [row.kind, row._count._all]),
    );
    const totalOpen = openCountsRows.reduce((sum, row) => sum + row._count._all, 0);

    const hoursSinceImport = latestImport
      ? Math.floor(((now.getTime() - latestImport.createdAt.getTime()) / 3_600_000) * 10) / 10
      : null;
    const isStatementStale =
      !latestImport || now.getTime() - latestImport.createdAt.getTime() >= staleHours * 3_600_000;

    return {
      statementUploadStatus: {
        staleHoursThreshold: staleHours,
        isStale: isStatementStale,
        hoursSinceLastImport: hoursSinceImport,
        latestImport,
      },
      suspectedFakeProofs: {
        missingBankLineDaysThreshold: missingDays,
        count: suspectedRows.length,
        severity: suspectedRows.length > 0 ? ('CRITICAL' as const) : ('NONE' as const),
        highlightColor: suspectedRows.length > 0 ? ('red' as const) : null,
        items: suspectedRows.map((row) => {
          const ageDays = row.confirmedAt
            ? Math.floor(((now.getTime() - row.confirmedAt.getTime()) / 86_400_000) * 10) / 10
            : missingDays;
          return {
            paymentId: row.id,
            paymentNo: row.paymentNo,
            referenceCode: row.referenceCode,
            amount: row.amount.toFixed(2),
            currency: row.currency,
            status: row.status,
            purposeType: row.purposeType,
            purposeId: row.purposeId,
            confirmedAt: row.confirmedAt,
            confirmedById: row.confirmedById,
            fakeProofAlertedAt: row.fakeProofAlertedAt,
            ageDays,
            alertCode: 'SUSPECTED_FAKE_PROOF',
            payer: row.user,
          };
        }),
      },
      openDiscrepancies: {
        total: totalOpen,
        byKind: {
          MISSING: countsByKind.MISSING ?? 0,
          MISMATCH: countsByKind.MISMATCH ?? 0,
          DUPLICATE: countsByKind.DUPLICATE ?? 0,
          WRONG_REFERENCE: countsByKind.WRONG_REFERENCE ?? 0,
          UNMATCHED: countsByKind.UNMATCHED ?? 0,
        },
        items: openItems,
      },
    };
  }

  // P5.15 daily cron: remind finance admins when no bank statement has been
  // uploaded within `reconciliation.statementStaleHours`.
  async remindStatementUpload(now = new Date()): Promise<{
    reminded: number;
    isStale: boolean;
    lastImportedAt: string | null;
  }> {
    const staleHours = await this.settingNumber('reconciliation.statementStaleHours', 24);
    const latest = await this.prisma.bankStatementImport.findFirst({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { createdAt: true },
    });
    const isStale = !latest || now.getTime() - latest.createdAt.getTime() >= staleHours * 3_600_000;
    if (!isStale) {
      return {
        reminded: 0,
        isStale: false,
        lastImportedAt: latest?.createdAt.toISOString() ?? null,
      };
    }

    const userIds = await this.financeAdminIds();
    const lastImportedAt = latest ? latest.createdAt.toISOString() : null;
    for (const userId of userIds) {
      await this.notifications.emit('reconciliation.statement_upload_reminder', userId, {
        staleHours,
        lastImportedAt: lastImportedAt ?? '',
      });
    }
    this.logger.log(
      { reminded: userIds.length, staleHours, lastImportedAt },
      'statement upload reminder sent',
    );
    return { reminded: userIds.length, isStale: true, lastImportedAt };
  }

  // P5.15 daily + post-run scan: detect approved/partial payments whose
  // `confirmedAt` is older than `reconciliation.missingBankLineDays` with NO
  // matched BankStatementLine -> suspected fake/edited proof alert.
  async scanSuspectedFakeProofs(now = new Date()): Promise<{
    detected: number;
    alertedAdmins: number;
    paymentNos: string[];
  }> {
    const days = await this.settingNumber('reconciliation.missingBankLineDays', 2);
    const cutoff = new Date(now.getTime() - days * 86_400_000);
    const cooldown = new Date(now.getTime() - 24 * 3_600_000);

    const rows = await this.prisma.payment.findMany({
      where: {
        status: { in: [...PAYMENT_PAID_STATUSES] },
        confirmedAt: { lte: cutoff },
        statementLines: { none: {} },
        OR: [{ fakeProofAlertedAt: null }, { fakeProofAlertedAt: { lt: cooldown } }],
      },
      orderBy: [{ confirmedAt: 'asc' }],
      take: 50,
      select: { id: true, paymentNo: true, amount: true, currency: true, confirmedAt: true },
    });
    if (rows.length === 0) return { detected: 0, alertedAdmins: 0, paymentNos: [] };

    const paymentNos = rows.map((row) => row.paymentNo);
    await this.prisma.payment.updateMany({
      where: { id: { in: rows.map((row) => row.id) } },
      data: { fakeProofAlertedAt: now },
    });

    await this.audit.log({
      action: 'reconciliation.suspected_fake_proof_detected',
      entityType: 'Payment',
      entityId: rows[0].id,
      after: {
        count: rows.length,
        daysThreshold: days,
        paymentIds: rows.map((row) => row.id),
        paymentNos,
      },
    });

    const userIds = await this.financeAdminIds();
    for (const userId of userIds) {
      await this.notifications.emit('reconciliation.fake_proof_alert', userId, {
        count: rows.length,
        days,
        paymentNos: paymentNos.slice(0, 10).join(', '),
      });
    }
    this.logger.warn(
      { detected: rows.length, days, paymentNos },
      'suspected fake proofs detected (approved without bank statement line)',
    );
    return { detected: rows.length, alertedAdmins: userIds.length, paymentNos };
  }

  // P5.15 daily discrepancy report (in-app + email) sent to finance admins.
  async sendDailyDiscrepancyReport(now = new Date()): Promise<{
    sent: number;
    openItems: number;
    suspectedFakeCount: number;
  }> {
    const missingDays = await this.settingNumber('reconciliation.missingBankLineDays', 2);
    const cutoffFake = new Date(now.getTime() - missingDays * 86_400_000);
    const [grouped, suspectedFakeCount] = await Promise.all([
      this.prisma.reconciliationItem.groupBy({
        by: ['kind'],
        where: { status: 'OPEN' },
        _count: { _all: true },
      }),
      this.prisma.payment.count({
        where: {
          status: { in: [...PAYMENT_PAID_STATUSES] },
          confirmedAt: { lte: cutoffFake },
          statementLines: { none: {} },
        },
      }),
    ]);

    const counts = Object.fromEntries(grouped.map((row) => [row.kind, row._count._all]));
    const openItems = grouped.reduce((sum, row) => sum + row._count._all, 0);
    if (openItems === 0 && suspectedFakeCount === 0) {
      return { sent: 0, openItems: 0, suspectedFakeCount: 0 };
    }

    const userIds = await this.financeAdminIds();
    for (const userId of userIds) {
      await this.notifications.emit('reconciliation.daily_discrepancy_report', userId, {
        openItems,
        suspectedFakeCount,
        missing: counts.MISSING ?? 0,
        mismatch: counts.MISMATCH ?? 0,
        duplicate: counts.DUPLICATE ?? 0,
        wrongReference: counts.WRONG_REFERENCE ?? 0,
        unmatched: counts.UNMATCHED ?? 0,
      });
    }
    return { sent: userIds.length, openItems, suspectedFakeCount };
  }

  // ---- matching internals ----

  private async process(
    lines: Array<{
      id: string;
      lineNo: number;
      transactionDate: Date;
      description: string;
      amount: Prisma.Decimal;
      reference: string | null;
      matchedPaymentId: string | null;
      matchedPayoutId: string | null;
      matchedWithdrawalId: string | null;
    }>,
    runId: string,
    importId: string,
  ) {
    const dates = lines.map((line) => line.transactionDate.getTime());
    const from = new Date(Math.min(...dates));
    const to = new Date(Math.max(...dates) + 86_400_000 - 1);

    const [payments, payouts, withdrawals] = await Promise.all([
      this.prisma.payment.findMany({
        where: {
          status: { in: [...PAYMENT_PAID_STATUSES] },
          confirmedAt: { gte: from, lte: to },
        },
        select: {
          id: true,
          paymentNo: true,
          referenceCode: true,
          amount: true,
          currency: true,
          status: true,
          confirmedAt: true,
          userId: true,
        },
      }),
      this.prisma.payout.findMany({
        where: { status: 'COMPLETED', paidAt: { gte: from, lte: to } },
        select: {
          id: true,
          payoutNo: true,
          referenceCode: true,
          amount: true,
          currency: true,
          status: true,
          paidAt: true,
          payeeId: true,
        },
      }),
      this.prisma.withdrawal.findMany({
        where: { status: 'COMPLETED', paidAt: { gte: from, lte: to } },
        select: {
          id: true,
          withdrawalNo: true,
          referenceCode: true,
          amount: true,
          currency: true,
          status: true,
          paidAt: true,
          wallet: { select: { userId: true } },
        },
      }),
    ]);

    const claimed = new Set<string>();
    const flagged = new Set<string>();
    const items: Prisma.ReconciliationItemCreateManyInput[] = [];
    let matched = 0;

    for (const line of lines) {
      // Already reconciled (e.g. re-running the same import) - keep it.
      if (line.matchedPaymentId || line.matchedPayoutId || line.matchedWithdrawalId) {
        matched += 1;
        continue;
      }
      const absAmount = line.amount.abs();
      const direction = line.amount.gt(0) ? 'IN' : 'OUT';
      const text = `${line.description} ${line.reference ?? ''}`;
      const refs = extractReferences(text);
      if (line.reference && line.reference.trim().length > 0) {
        const raw = line.reference.trim().toUpperCase();
        if (!refs.includes(raw)) refs.push(raw);
      }

      const referenced = refs.length ? await this.resolveReference(refs) : null;
      if (referenced) {
        const key = `${referenced.type}:${referenced.id}`;
        if (!this.directionMatches(referenced.type, line.amount)) {
          flagged.add(key);
          items.push(
            this.item(runId, 'WRONG_REFERENCE', referenced.type, referenced.id, {
              bankLineId: line.id,
              documentNo: referenced.no,
              amount: absAmount.toFixed(2),
              currency: referenced.currency,
              description: line.description,
              reason: 'DIRECTION_MISMATCH',
            }),
          );
          continue;
        }
        if (!referenced.amount.equals(absAmount)) {
          const alternatives = await this.findByAmount(direction, absAmount, line.transactionDate);
          const kind: ReconciliationItemKind = alternatives.length ? 'WRONG_REFERENCE' : 'MISMATCH';
          flagged.add(key);
          items.push(
            this.item(runId, kind, referenced.type, referenced.id, {
              bankLineId: line.id,
              documentNo: referenced.no,
              amount: absAmount.toFixed(2),
              expectedAmount: referenced.amount.toFixed(2),
              currency: referenced.currency,
              description: line.description,
              reason: kind === 'MISMATCH' ? 'AMOUNT_MISMATCH' : 'MEMO_NAMES_ANOTHER_DOCUMENT',
              suggestions: alternatives,
            }),
          );
          continue;
        }
        if (claimed.has(key) || (await this.docMatchedElsewhere(referenced, importId))) {
          flagged.add(key);
          items.push(
            this.item(runId, 'DUPLICATE', referenced.type, referenced.id, {
              bankLineId: line.id,
              documentNo: referenced.no,
              amount: absAmount.toFixed(2),
              currency: referenced.currency,
              description: line.description,
              reason: 'DOCUMENT_ALREADY_MATCHED',
            }),
          );
          continue;
        }
        await this.prisma.bankStatementLine.update({
          where: { id: line.id },
          data: { ...this.matchData(referenced), status: 'MATCHED', matchedAt: new Date() },
        });
        claimed.add(key);
        matched += 1;
        continue;
      }

      if (refs.length > 0) {
        items.push(
          this.item(runId, 'WRONG_REFERENCE', 'bank_statement_line', line.id, {
            bankLineId: line.id,
            documentNo: refs[0],
            amount: absAmount.toFixed(2),
            currency: 'VND',
            description: line.description,
            reason: 'UNKNOWN_REFERENCE',
          }),
        );
        continue;
      }

      const suggestions = await this.findSuggestions(direction, absAmount, line.transactionDate);
      items.push(
        this.item(runId, 'UNMATCHED', 'bank_statement_line', line.id, {
          bankLineId: line.id,
          amount: absAmount.toFixed(2),
          currency: 'VND',
          description: line.description,
          reason: suggestions.length
            ? direction === 'IN'
              ? 'MONEY_WITHOUT_PROOF'
              : 'NO_MATCHING_DOCUMENT'
            : 'NO_MATCH',
          suggestions,
        }),
      );
    }

    const missingBankLineDays = await this.settingNumber('reconciliation.missingBankLineDays', 2);
    const referenceClock = Math.max(Date.now(), to.getTime());
    const docs: DocRef[] = [
      ...payments.map((row) => this.paymentDoc(row)),
      ...payouts.map((row) => this.payoutDoc(row)),
      ...withdrawals.map((row) => this.withdrawalDoc({ ...row, userId: row.wallet.userId })),
    ];
    for (const doc of docs) {
      if (claimed.has(`${doc.type}:${doc.id}`)) continue;
      if (flagged.has(`${doc.type}:${doc.id}`)) continue;
      if (await this.docMatchedElsewhere(doc, importId)) continue;
      const ageDays =
        doc.type === 'payment' && doc.date
          ? Math.max(0, Math.floor(((referenceClock - doc.date.getTime()) / 86_400_000) * 10) / 10)
          : 0;
      const suspectedFakeProof = doc.type === 'payment' && ageDays >= missingBankLineDays;
      items.push(
        this.item(runId, 'MISSING', doc.type, doc.id, {
          documentNo: doc.no,
          amount: doc.amount.toFixed(2),
          currency: doc.currency,
          expectedDate: doc.date ? doc.date.toISOString() : null,
          reason: 'APPROVED_WITHOUT_BANK_LINE',
          ageDays,
          suspectedFakeProof,
          alertCode: suspectedFakeProof ? 'SUSPECTED_FAKE_PROOF' : null,
          severity: suspectedFakeProof ? 'CRITICAL' : 'HIGH',
        }),
      );
    }

    if (items.length > 0) {
      await this.prisma.reconciliationItem.createMany({ data: items });
    }

    const counts = items.reduce<Record<string, number>>((acc, item) => {
      const kind = String(item.kind);
      acc[kind] = (acc[kind] ?? 0) + 1;
      return acc;
    }, {});
    return {
      checkedLines: lines.length,
      matched,
      documentsChecked: docs.length,
      items: counts,
      periodStart: from.toISOString(),
      periodEnd: to.toISOString(),
    };
  }

  private async resolveReference(refs: string[]): Promise<DocRef | null> {
    for (const ref of refs) {
      const payment = await this.prisma.payment.findFirst({
        where: { OR: [{ paymentNo: ref }, { referenceCode: ref }] },
        select: {
          id: true,
          paymentNo: true,
          referenceCode: true,
          amount: true,
          currency: true,
          status: true,
          confirmedAt: true,
          userId: true,
        },
      });
      if (payment) return this.paymentDoc(payment);

      const payout = await this.prisma.payout.findFirst({
        where: { OR: [{ payoutNo: ref }, { referenceCode: ref }] },
        select: {
          id: true,
          payoutNo: true,
          referenceCode: true,
          amount: true,
          currency: true,
          status: true,
          paidAt: true,
          payeeId: true,
        },
      });
      if (payout) return this.payoutDoc(payout);

      const withdrawal = await this.prisma.withdrawal.findFirst({
        where: {
          OR: [{ withdrawalNo: ref }, { referenceCode: ref }, { transactionRef: ref }],
        },
        select: {
          id: true,
          withdrawalNo: true,
          referenceCode: true,
          amount: true,
          currency: true,
          status: true,
          paidAt: true,
          wallet: { select: { userId: true } },
        },
      });
      if (withdrawal) {
        return this.withdrawalDoc({ ...withdrawal, userId: withdrawal.wallet.userId });
      }
    }
    return null;
  }

  private async findByAmount(
    direction: 'IN' | 'OUT',
    amount: Prisma.Decimal,
    date: Date,
  ): Promise<Suggestion[]> {
    return (await this.findSuggestions(direction, amount, date, true)).map((row) => ({
      ...row,
      score: row.score + 10,
    }));
  }

  private async findSuggestions(
    direction: 'IN' | 'OUT',
    amount: Prisma.Decimal,
    date: Date,
    exactOnly = false,
  ): Promise<Suggestion[]> {
    const windowDays = await this.settingNumber('reconciliation.matchWindowDays');
    const from = new Date(date.getTime() - windowDays * 86_400_000);
    const to = new Date(date.getTime() + windowDays * 86_400_000);
    const rows: Suggestion[] = [];

    if (direction === 'IN') {
      const payments = await this.prisma.payment.findMany({
        where: {
          status: { in: [...PAYMENT_SUGGEST_STATUSES] },
          ...(exactOnly ? { amount } : { OR: [{ amount }, { requestedAmount: amount }] }),
          AND: [
            {
              OR: [
                { confirmedAt: { gte: from, lte: to } },
                { receivedAt: { gte: from, lte: to } },
                { createdAt: { gte: from, lte: to } },
              ],
            },
          ],
        },
        select: {
          id: true,
          paymentNo: true,
          amount: true,
          status: true,
          confirmedAt: true,
          receivedAt: true,
          createdAt: true,
        },
        take: 10,
      });
      for (const row of payments) {
        const when = row.confirmedAt ?? row.receivedAt ?? row.createdAt;
        rows.push({
          type: 'payment',
          id: row.id,
          no: row.paymentNo,
          amount: row.amount.toFixed(2),
          status: row.status,
          date: when.toISOString(),
          score: this.score(when, date),
        });
      }
    } else {
      const [payouts, withdrawals] = await Promise.all([
        this.prisma.payout.findMany({
          where: {
            status: 'COMPLETED',
            amount,
            paidAt: { gte: from, lte: to },
          },
          select: { id: true, payoutNo: true, amount: true, status: true, paidAt: true },
          take: 10,
        }),
        this.prisma.withdrawal.findMany({
          where: {
            status: 'COMPLETED',
            amount,
            paidAt: { gte: from, lte: to },
          },
          select: { id: true, withdrawalNo: true, amount: true, status: true, paidAt: true },
          take: 10,
        }),
      ]);
      for (const row of payouts) {
        rows.push({
          type: 'payout',
          id: row.id,
          no: row.payoutNo,
          amount: row.amount.toFixed(2),
          status: row.status,
          date: row.paidAt ? row.paidAt.toISOString() : null,
          score: this.score(row.paidAt, date),
        });
      }
      for (const row of withdrawals) {
        rows.push({
          type: 'withdrawal',
          id: row.id,
          no: row.withdrawalNo,
          amount: row.amount.toFixed(2),
          status: row.status,
          date: row.paidAt ? row.paidAt.toISOString() : null,
          score: this.score(row.paidAt, date),
        });
      }
    }
    return rows.sort((a, b) => b.score - a.score).slice(0, 5);
  }

  private score(when: Date | null, target: Date): number {
    if (!when) return 10;
    const days = Math.abs(when.getTime() - target.getTime()) / 86_400_000;
    return Math.max(1, 30 - Math.floor(days) * 5);
  }

  private async docMatchedElsewhere(doc: DocRef, importId: string): Promise<boolean> {
    const line = await this.prisma.bankStatementLine.findFirst({
      where: { ...this.docFilter(doc), importId: { not: importId } },
      select: { id: true },
    });
    return Boolean(line);
  }

  private docFilter(doc: DocRef): DocFilter {
    if (doc.type === 'payment') return { matchedPaymentId: doc.id };
    if (doc.type === 'payout') return { matchedPayoutId: doc.id };
    return { matchedWithdrawalId: doc.id };
  }

  private matchData(doc: DocRef) {
    if (doc.type === 'payment') {
      return { matchedPaymentId: doc.id, matchedPayoutId: null, matchedWithdrawalId: null };
    }
    if (doc.type === 'payout') {
      return { matchedPaymentId: null, matchedPayoutId: doc.id, matchedWithdrawalId: null };
    }
    return { matchedPaymentId: null, matchedPayoutId: null, matchedWithdrawalId: doc.id };
  }

  private directionMatches(type: DocType, amount: Prisma.Decimal): boolean {
    return type === 'payment' ? amount.gt(0) : amount.lt(0);
  }

  private async loadDoc(type: DocType, id: string): Promise<DocRef> {
    if (type === 'payment') {
      const row = await this.prisma.payment.findUnique({
        where: { id },
        select: {
          id: true,
          paymentNo: true,
          referenceCode: true,
          amount: true,
          currency: true,
          status: true,
          confirmedAt: true,
          userId: true,
        },
      });
      if (!row) throw this.docNotFound();
      return this.paymentDoc(row);
    }
    if (type === 'payout') {
      const row = await this.prisma.payout.findUnique({
        where: { id },
        select: {
          id: true,
          payoutNo: true,
          referenceCode: true,
          amount: true,
          currency: true,
          status: true,
          paidAt: true,
          payeeId: true,
        },
      });
      if (!row) throw this.docNotFound();
      return this.payoutDoc(row);
    }
    const row = await this.prisma.withdrawal.findUnique({
      where: { id },
      select: {
        id: true,
        withdrawalNo: true,
        referenceCode: true,
        amount: true,
        currency: true,
        status: true,
        paidAt: true,
        wallet: { select: { userId: true } },
      },
    });
    if (!row) throw this.docNotFound();
    return this.withdrawalDoc({ ...row, userId: row.wallet.userId });
  }

  private paymentDoc(row: {
    id: string;
    paymentNo: string;
    referenceCode: string | null;
    amount: Prisma.Decimal;
    currency: string;
    status: string;
    confirmedAt: Date | null;
    userId: string;
  }): DocRef {
    return {
      type: 'payment',
      id: row.id,
      no: row.paymentNo,
      amount: row.amount,
      currency: row.currency,
      status: row.status,
      referenceCode: row.referenceCode,
      userId: row.userId,
      date: row.confirmedAt,
    };
  }

  private payoutDoc(row: {
    id: string;
    payoutNo: string;
    referenceCode: string | null;
    amount: Prisma.Decimal;
    currency: string;
    status: string;
    paidAt: Date | null;
    payeeId: string;
  }): DocRef {
    return {
      type: 'payout',
      id: row.id,
      no: row.payoutNo,
      amount: row.amount,
      currency: row.currency,
      status: row.status,
      referenceCode: row.referenceCode,
      payeeId: row.payeeId,
      date: row.paidAt,
    };
  }

  private withdrawalDoc(row: {
    id: string;
    withdrawalNo: string;
    referenceCode: string | null;
    amount: Prisma.Decimal;
    currency: string;
    status: string;
    paidAt: Date | null;
    userId: string;
  }): DocRef {
    return {
      type: 'withdrawal',
      id: row.id,
      no: row.withdrawalNo,
      amount: row.amount,
      currency: row.currency,
      status: row.status,
      referenceCode: row.referenceCode,
      userId: row.userId,
      date: row.paidAt,
    };
  }

  private item(
    runId: string,
    kind: ReconciliationItemKind,
    refType: string,
    refId: string,
    detail: Record<string, unknown>,
  ): Prisma.ReconciliationItemCreateManyInput {
    return {
      runId,
      kind,
      refType,
      refId,
      detail: detail as Prisma.InputJsonValue,
    };
  }

  private async resolveRelated(
    tx: Prisma.TransactionClient,
    actorId: string,
    now: Date,
    doc: DocRef,
    bankLineId: string | null,
    exceptItemId: string,
  ): Promise<void> {
    const or: Prisma.ReconciliationItemWhereInput[] = [{ refType: doc.type, refId: doc.id }];
    if (bankLineId) or.push({ refType: 'bank_statement_line', refId: bankLineId });
    await tx.reconciliationItem.updateMany({
      where: { status: 'OPEN', id: { not: exceptItemId }, OR: or },
      data: { status: 'RESOLVED', resolvedById: actorId, resolvedAt: now },
    });
  }

  private async ledgerAccountsFor(type: DocType, id: string): Promise<string[]> {
    const transaction = await this.prisma.ledgerTransaction.findFirst({
      where:
        type === 'payment'
          ? { refType: { in: [...PAYMENT_LEDGER_REF_TYPES] }, refId: id }
          : { refType: type, refId: id },
      select: { entries: { select: { account: { select: { code: true } } } } },
    });
    return transaction?.entries.map((entry) => entry.account.code) ?? [];
  }

  private async financeAdminIds(): Promise<string[]> {
    const roles = await this.prisma.userRole.findMany({
      where: { role: { in: [...FINANCE_ROLES] } },
      select: { userId: true },
    });
    return [...new Set(roles.map((row) => row.userId))];
  }

  private async notifyReversedDocument(doc: DocRef, reason: string): Promise<void> {
    if (doc.type === 'payment' && doc.userId) {
      await this.notifications.emit('payment.approval_reversed', doc.userId, {
        paymentNo: doc.no,
        amount: doc.amount.toFixed(2),
        currency: doc.currency,
        reason,
      });
      return;
    }
    if (doc.type === 'withdrawal' && doc.userId) {
      await this.notifications.emit('withdrawal.approval_reversed', doc.userId, {
        withdrawalNo: doc.no,
        amount: doc.amount.toFixed(2),
        currency: doc.currency,
        reason,
      });
      return;
    }
    if (doc.type === 'payout') {
      const payout = await this.prisma.payout.findUnique({
        where: { id: doc.id },
        select: { payeeType: true, payeeId: true },
      });
      if (!payout) return;
      let recipients: string[] = [];
      if (payout.payeeType === 'supplier') {
        const accounts = await this.prisma.supplierAccount.findMany({
          where: { supplierId: payout.payeeId },
          select: { userId: true },
        });
        recipients = accounts.map((row) => row.userId);
      } else if (payout.payeeType !== 'cvc') {
        recipients = [payout.payeeId];
      }
      for (const userId of [...new Set(recipients)]) {
        await this.notifications.emit('payout.approval_reversed', userId, {
          payoutNo: doc.no,
          amount: doc.amount.toFixed(2),
          currency: doc.currency,
          reason,
        });
      }
    }
  }

  private async loadOpenItem(itemId: string) {
    const item = await this.prisma.reconciliationItem.findUnique({ where: { id: itemId } });
    if (!item) throw this.itemNotFound();
    if (item.status !== 'OPEN') {
      throw this.conflict('RECONCILIATION_ITEM_CLOSED', 'Dòng đối soát đã được xử lý.');
    }
    return item;
  }

  private detailObject(value: Prisma.JsonValue): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private withResolution(
    detail: Prisma.JsonValue,
    resolution: Record<string, unknown>,
  ): Prisma.InputJsonValue {
    return { ...this.detailObject(detail), resolution } as Prisma.InputJsonValue;
  }

  private isDocType(value: string): value is DocType {
    return value === 'payment' || value === 'payout' || value === 'withdrawal';
  }

  private async settingNumber(key: string, fallback = 3): Promise<number> {
    const value = await this.settings.get<number>(key);
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  }

  private viewLine(line: {
    id: string;
    lineNo: number;
    transactionDate: Date;
    description: string;
    amount: Prisma.Decimal;
    reference: string | null;
    status: string;
    matchedPaymentId: string | null;
    matchedPayoutId: string | null;
    matchedWithdrawalId: string | null;
    matchedAt: Date | null;
  }) {
    return {
      id: line.id,
      lineNo: line.lineNo,
      transactionDate: line.transactionDate,
      description: line.description,
      amount: line.amount.toFixed(2),
      direction: line.amount.gt(0) ? 'IN' : 'OUT',
      reference: line.reference,
      status: line.status,
      matched:
        line.matchedPaymentId || line.matchedPayoutId || line.matchedWithdrawalId
          ? {
              type: line.matchedPaymentId
                ? 'payment'
                : line.matchedPayoutId
                  ? 'payout'
                  : 'withdrawal',
              id: line.matchedPaymentId ?? line.matchedPayoutId ?? line.matchedWithdrawalId,
            }
          : null,
      matchedAt: line.matchedAt,
    };
  }

  private importNotFound() {
    return new NotFoundException({
      code: 'BANK_STATEMENT_NOT_FOUND',
      message: 'Không tìm thấy sao kê ngân hàng.',
    });
  }

  private lineNotFound() {
    return new NotFoundException({
      code: 'BANK_STATEMENT_LINE_NOT_FOUND',
      message: 'Không tìm thấy dòng sao kê.',
    });
  }

  private runNotFound() {
    return new NotFoundException({
      code: 'RECONCILIATION_RUN_NOT_FOUND',
      message: 'Không tìm thấy lần đối soát.',
    });
  }

  private itemNotFound() {
    return new NotFoundException({
      code: 'RECONCILIATION_ITEM_NOT_FOUND',
      message: 'Không tìm thấy dòng đối soát.',
    });
  }

  private docNotFound() {
    return new NotFoundException({
      code: 'RECONCILIATION_DOCUMENT_NOT_FOUND',
      message: 'Không tìm thấy chứng từ cần khớp.',
    });
  }

  private badRequest(code: string, message: string) {
    return new BadRequestException({ code, message });
  }

  private conflict(code: string, message: string) {
    return new ConflictException({ code, message });
  }
}
