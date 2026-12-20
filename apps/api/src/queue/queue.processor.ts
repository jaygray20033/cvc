import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Job } from 'bullmq';
import { Worker } from 'bullmq';
import Redis from 'ioredis';

import { CampaignClosingService } from '../campaigns/campaign-closing.service';
import { CampaignReturnsService } from '../campaigns/campaign-returns.service';
import { ParticipationsService } from '../campaigns/participations.service';
import { CatalogTranslationTask } from '../catalog/catalog-translation-task';
import { catalogTranslationEnabled } from '../catalog/catalog-translations.service';
import { ConservationService } from '../common/ledger/conservation.service';
import { type MailQueueJobPayload, MailService } from '../common/mail/mail.service';
import { ContractsService } from '../contracts/contracts.service';
import { DealSupportService } from '../deal-rooms/deal-support.service';
import { FilesService } from '../files/files.service';
import { InvoicesService } from '../invoices/invoices.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PaymentsService } from '../payments/payments.service';
import { PayoutsService } from '../payouts/payouts.service';
import { PrismaService } from '../prisma/prisma.service';
import { ReconciliationService } from '../reconciliation/reconciliation.service';
import { RedisService } from '../redis/redis.service';
import { ReportHubService } from '../reports/report-hub.service';
import { ShipmentsService } from '../shipments/shipments.service';
import { ShowroomService } from '../showroom/showroom.service';
import { SourcingRequestsService } from '../sourcing/sourcing-requests.service';
import { WithdrawalsService } from '../withdrawals/withdrawals.service';
import { DistributedLockService } from './distributed-lock.service';
import { DEAD_LETTER_QUEUE, QUEUE_NAMES, type QueueName } from './queue.constants';
import { QueueService } from './queue.service';

type JobData = Record<string, unknown>;
type Handler = (data: JobData, job: Job) => Promise<unknown>;

// Queue consumers (P2.19). Workers run in every process that boots AppModule
// (api + dedicated worker + tests): BullMQ load-balances and at-most-once
// delivery per job is guaranteed by Redis. Jobs that exhaust their attempts
// are mirrored into the dead-letter queue for admin inspection.
@Injectable()
export class QueueProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(QueueProcessor.name);
  private readonly workers: Worker[] = [];
  private readonly connection: Redis;

  constructor(
    private readonly queues: QueueService,
    private readonly lock: DistributedLockService,
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly notifications: NotificationsService,
    private readonly files: FilesService,
    private readonly invoices: InvoicesService,
    private readonly contracts: ContractsService,
    private readonly redis: RedisService,
    private readonly sourcing: SourcingRequestsService,
    private readonly dealSupport: DealSupportService,
    private readonly payments: PaymentsService,
    private readonly shipments: ShipmentsService,
    private readonly payouts: PayoutsService,
    private readonly conservation: ConservationService,
    private readonly reconciliation: ReconciliationService,
    private readonly participations: ParticipationsService,
    private readonly campaignClosing: CampaignClosingService,
    private readonly campaignReturns: CampaignReturnsService,
    private readonly showroom: ShowroomService,
    private readonly reportHub: ReportHubService,
    private readonly withdrawals: WithdrawalsService,
    private readonly catalogTask: CatalogTranslationTask,
    private readonly config: ConfigService,
  ) {
    this.connection = new Redis(config.get<string>('redis.url', 'redis://localhost:6379'), {
      maxRetriesPerRequest: null,
    });
  }

  // Handler registry: queue -> jobName -> handler. Placeholders for queues
  // whose business modules land in P4/P5.
  private handlers(queue: QueueName): Record<string, Handler> {
    switch (queue) {
      case 'catalog':
        return {
          'catalog.translate': (data, job) => {
            if (typeof data.id !== 'string' || !/^c[a-z0-9]{24}$/.test(data.id))
              throw new Error('INVALID_TRANSLATION_ID');
            return this.catalogTask.run(data.id, job.attemptsMade + 1 >= (job.opts.attempts ?? 1));
          },
        };
      case 'mail':
        return {
          // P5.19: queued SMTP delivery with retry/backoff, daily quota & dead-letter.
          'mail.deliver': (d, job) =>
            this.mail.processQueuedJob(
              d as unknown as MailQueueJobPayload,
              job.attemptsMade,
              job.opts.attempts ?? 3,
            ),
        };
      case 'notifications':
        return {
          // { event, userId, data }
          'notification.deliver': (d) =>
            this.notifications.emit(String(d.event), String(d.userId), (d.data as JobData) ?? {}),
        };
      case 'files':
        return {
          // { fileId } — virus scan + thumbnail post-processing.
          'file.post-process': (d) => this.files.postProcessById(String(d.fileId)),
        };
      case 'contracts':
        return {
          // { eventId } — apply a persisted callback once (idempotent by row).
          'contract.process-event': (d) => this.contracts.processProviderEvent(String(d.eventId)),
          // { contractId } — download the signed PDF/ZIP after MOIT_DONE.
          'contract.download-signed': (d) => this.contracts.syncSignedFile(String(d.contractId)),
        };
      case 'payments':
        return {
          // Test hooks: always fail (dead-letter flow) and flaky (retry flow).
          'test.fail': async () => {
            throw new Error('intentional test failure');
          },
          'test.flaky': async (d) => {
            if (d.fail === true) throw new Error('flaky failure');
            return { ok: true };
          },
          // Counts every run of the job in Redis — used to verify that
          // enqueueIdempotent really deduplicates (P2.19).
          'test.count': async (d) => {
            await this.redis.incrementWithTtl(`qtest:count:${String(d.marker)}`, 3600);
            return { ok: true };
          },
        };
      case 'reports':
        return {
          // { exportId } — builds one role report and stores the file bytes.
          'report.export': (d) => this.reportHub.runExport(String(d.exportId)),
        };
      case 'reconcile':
      case 'campaign':
      case 'claims':
        return {
          'placeholder.run': async (d) => {
            this.logger.log({ d }, 'placeholder job (business module lands later)');
            return { ok: true };
          },
        };
      case 'cron':
        return {
          // Scheduled sweeps: distributed lock keeps a single runner.
          'kyc.sla-sweep': () => this.sweepKycSla(),
          'files.rescan-stuck': () => this.rescanStuckFiles(),
          'sourcing.sla-remind': () => this.remindSourcingSla(),
          'deal.support-sweep': () =>
            this.lock.withLock('deal-support-sweep', 55000, () => this.dealSupport.sweep()),
          'payments.expire': () => this.expirePayments(),
          'shipping.remind-stale': () => this.remindStaleShipments(),
          'payouts.auto-confirm': () => this.autoConfirmPayouts(),
          'money.conservation': () => this.runConservation(),
          // P4.27: daily nudge for open bank-statement discrepancies.
          'reconcile.daily-remind': () => this.remindReconciliation(),
          // P5.15: daily statement upload reminder, fake-proof scan, and discrepancy report.
          'reconcile.remind-upload': () => this.remindStatementUpload(),
          'reconcile.fake-proof-scan': () => this.scanSuspectedFakeProofs(),
          'reconcile.daily-report': () => this.sendDailyReconciliationReport(),
          // P4.32: signed slots past the payment deadline return their allowance.
          'participations.expire': () => this.expireParticipations(),
          // P4.33: lots whose registration deadline passed get closed.
          'campaigns.close-due': () => this.closeDueCampaigns(),
          // P4.36: offer the 45-day return program to slots whose window opened.
          'returns.suggest': () => this.suggestReturns(),
          // P4.51: remind bookers before their showroom visit.
          'showroom.remind': () => this.remindShowroomVisits(),
          // P5.3: vContract only retries callbacks 3 times; poll unfinished ones.
          'contracts.reconcile': () => this.reconcileContracts(),
          // P5.5: nudge parties that have not signed, then expire stale contracts.
          'contracts.remind': () => this.remindContracts(),
          'contracts.expire': () => this.expireContracts(),
          // P5.12 / P5.13: overdue finance review & manual disbursement SLA reminders.
          'disbursements.remind-overdue': () => this.remindOverdueFinanceQueues(),
          // P5.20: daily nudge for collected fees/payments without an invoice or exemption.
          'invoices.remind-unbilled': () => this.remindUnbilledInvoices(),
          // P5.23: daily lifecycle sweep removing abandoned UPLOADING files/objects.
          'files.cleanup-stale': () => this.cleanupStaleUploads(),
        };
      default:
        return {};
    }
  }

  async onModuleInit(): Promise<void> {
    // Eagerly create queues so bull-board can attach to all of them.
    for (const name of QUEUE_NAMES) this.queues.getQueue(name);

    for (const name of QUEUE_NAMES) {
      if (name === 'catalog' && !catalogTranslationEnabled(this.config)) continue;
      const worker = new Worker(
        name,
        async (job) => {
          const handler = this.handlers(name)[job.name];
          if (!handler) throw new Error(`No handler for job ${name}/${job.name}`);
          return handler(job.data as JobData, job);
        },
        {
          connection: this.connection,
          ...(name === 'catalog' && this.config.get('app.nodeEnv') === 'production'
            ? { concurrency: 1, limiter: { max: 1, duration: 4000 } }
            : { concurrency: 5 }),
        },
      );
      worker.on(
        'failed',
        (job: Job | undefined, err: Error) => void this.handleFailure(name, job, err),
      );
      worker.on('error', (err: Error) =>
        this.logger.error({ err: String(err) }, `worker error (${name})`),
      );
      this.workers.push(worker);
    }
    // Dead-letter queue has no worker: jobs pile up as the failure archive.
    this.queues.getQueue(DEAD_LETTER_QUEUE);

    await this.scheduleCronJobs();
    this.logger.log(`queue workers started (${QUEUE_NAMES.join(', ')})`);
  }

  // Final failures (attempts exhausted) are archived into the dead-letter
  // queue with the original context so admins can inspect/requeue them.
  private async handleFailure(queue: string, job: Job | undefined, err: Error): Promise<void> {
    if (!job) return;
    const attempts = job.opts.attempts ?? 1;
    if (job.attemptsMade < attempts) return; // will retry
    try {
      const rawData = (job.data ?? {}) as Record<string, unknown>;
      // P5.19: never archive OTP or verification/reset bodies in dead-letter.
      const safeData =
        job.name === 'mail.deliver' || queue === 'mail'
          ? rawData.sensitive === true
            ? { ...rawData, html: '[REDACTED]', text: '[REDACTED]' }
            : rawData
          : rawData;
      await this.queues.getQueue(DEAD_LETTER_QUEUE).add('dead', {
        queue,
        jobId: job.id,
        name: job.name,
        data: safeData,
        error: err.message,
        failedAt: new Date().toISOString(),
      });
      this.logger.warn({ queue, jobId: job.id, name: job.name }, 'job moved to dead-letter');
    } catch (e) {
      this.logger.error({ err: String(e) }, 'dead-letter write failed');
    }
  }

  // Cron jobs (P2.19): repeatable + distributed lock inside each handler.
  private async scheduleCronJobs(): Promise<void> {
    const cron = this.queues.getQueue('cron');
    await cron.add(
      'kyc.sla-sweep',
      {},
      { repeat: { pattern: '*/15 * * * *' }, jobId: 'cron-kyc-sla-sweep' },
    );
    await cron.add(
      'files.rescan-stuck',
      {},
      { repeat: { pattern: '*/5 * * * *' }, jobId: 'cron-files-rescan' },
    );
    await cron.add(
      'deal.support-sweep',
      {},
      { repeat: { pattern: '* * * * *' }, jobId: 'cron-deal-support-sweep' },
    );
    await cron.add(
      'sourcing.sla-remind',
      {},
      { repeat: { pattern: '*/10 * * * *' }, jobId: 'cron-sourcing-sla-remind' },
    );
    await cron.add(
      'payments.expire',
      {},
      { repeat: { pattern: '*/10 * * * *' }, jobId: 'cron-payments-expire' },
    );
    await cron.add(
      'shipping.remind-stale',
      {},
      { repeat: { pattern: '0 * * * *' }, jobId: 'cron-shipping-remind-stale' },
    );
    await cron.add(
      'payouts.auto-confirm',
      {},
      { repeat: { pattern: '0 2 * * *' }, jobId: 'cron-payouts-auto-confirm' },
    );
    await cron.add(
      'money.conservation',
      {},
      { repeat: { pattern: '*/15 * * * *' }, jobId: 'cron-money-conservation' },
    );
    // P4.27: daily nudge for open bank-statement discrepancies.
    await cron.add(
      'reconcile.daily-remind',
      {},
      { repeat: { pattern: '0 8 * * *' }, jobId: 'cron-reconcile-daily-remind' },
    );
    // P5.15: remind finance to upload daily bank statement, scan suspected fake
    // proofs (> N days without bank line), and email daily discrepancy summary.
    await cron.add(
      'reconcile.daily-report',
      {},
      { repeat: { pattern: '15 8 * * *' }, jobId: 'cron-reconcile-daily-report' },
    );
    await cron.add(
      'reconcile.remind-upload',
      {},
      { repeat: { pattern: '30 8 * * *' }, jobId: 'cron-reconcile-remind-upload' },
    );
    await cron.add(
      'reconcile.fake-proof-scan',
      {},
      { repeat: { pattern: '0 9 * * *' }, jobId: 'cron-reconcile-fake-proof-scan' },
    );
    // P4.32: release allowances of slots that were never paid.
    await cron.add(
      'participations.expire',
      {},
      { repeat: { pattern: '*/10 * * * *' }, jobId: 'cron-participations-expire' },
    );
    // P4.33: close lots once their registration deadline passed.
    await cron.add(
      'campaigns.close-due',
      {},
      { repeat: { pattern: '*/10 * * * *' }, jobId: 'cron-campaigns-close-due' },
    );
    // P4.36: one pass a day proposing returns for slots past the campaign window.
    await cron.add(
      'returns.suggest',
      {},
      { repeat: { pattern: '0 9 * * *' }, jobId: 'cron-returns-suggest' },
    );
    // P4.51: remind bookers inside the configured lead window.
    await cron.add(
      'showroom.remind',
      {},
      { repeat: { pattern: '*/15 * * * *' }, jobId: 'cron-showroom-remind' },
    );
    // P5.3: missed/lost vContract callbacks are recovered by polling.
    await cron.add(
      'contracts.reconcile',
      {},
      { repeat: { pattern: '*/5 * * * *' }, jobId: 'cron-contracts-reconcile' },
    );
    // P5.5: one daily reminder pass (the setting controls the interval) and a
    // short expiry sweep so a lapsed contract releases its owner quickly.
    await cron.add(
      'contracts.remind',
      {},
      { repeat: { pattern: '0 9 * * *' }, jobId: 'cron-contracts-remind' },
    );
    await cron.add(
      'contracts.expire',
      {},
      { repeat: { pattern: '*/15 * * * *' }, jobId: 'cron-contracts-expire' },
    );
    await cron.add(
      'disbursements.remind-overdue',
      {},
      { repeat: { pattern: '0 * * * *' }, jobId: 'cron-disbursements-remind-overdue' },
    );
    await cron.add(
      'invoices.remind-unbilled',
      {},
      { repeat: { pattern: '0 9 * * *' }, jobId: 'cron-invoices-remind-unbilled' },
    );
    await cron.add(
      'files.cleanup-stale',
      {},
      { repeat: { pattern: '0 3 * * *' }, jobId: 'cron-files-cleanup-stale' },
    );
  }

  // KYC SLA sweep: log pending submissions older than the SLA (manual ops).
  private async sweepKycSla(): Promise<unknown> {
    return this.lock.withLock('kyc-sla-sweep', 10 * 60 * 1000, async () => {
      const slaHours = 48;
      const overdue = await this.prisma.kycSubmission.count({
        where: { status: 'PENDING', createdAt: { lt: new Date(Date.now() - slaHours * 3600_000) } },
      });
      if (overdue > 0) {
        this.logger.warn({ overdue }, `kyc sla: ${overdue} pending submissions past ${slaHours}h`);
      }
      return { overdue };
    });
  }

  // Rescan files stuck in PENDING scan (worker crash, scan outage).
  private async rescanStuckFiles(): Promise<unknown> {
    return this.lock.withLock('files-rescan-stuck', 10 * 60 * 1000, async () => {
      const stuck = await this.prisma.fileObject.findMany({
        where: { scanStatus: 'PENDING', updatedAt: { lt: new Date(Date.now() - 30 * 60_000) } },
        select: { id: true },
        take: 10,
      });
      for (const file of stuck) {
        await this.files.postProcessById(file.id).catch(() => undefined);
      }
      return { rescanned: stuck.length };
    });
  }

  // P4.8: nudge assignees about overdue RFQs (once per SLA assignment).
  private async remindSourcingSla(): Promise<unknown> {
    return this.lock.withLock('sourcing-sla-remind', 10 * 60 * 1000, () =>
      this.sourcing.remindOverdueSla(),
    );
  }

  // P4.19: payment requests past their proof deadline become EXPIRED.
  private async expirePayments(): Promise<unknown> {
    return this.lock.withLock('payments-expire', 5 * 60 * 1000, () => this.payments.expireDue());
  }

  // P4.19: nudges on shipments with no new milestone for N days.
  private async remindStaleShipments(): Promise<unknown> {
    return this.lock.withLock('shipping-remind-stale', 10 * 60 * 1000, () =>
      this.shipments.remindStale(),
    );
  }

  // P4.20 / P5.13: auto-confirm completed payouts & withdrawals after the configured days.
  private async autoConfirmPayouts(): Promise<unknown> {
    return this.lock.withLock('payouts-auto-confirm', 10 * 60 * 1000, async () => {
      const [payouts, withdrawals] = await Promise.all([
        this.payouts.autoConfirm(),
        this.withdrawals.autoConfirm(),
      ]);
      return { payouts: payouts.confirmed, withdrawals: withdrawals.confirmed };
    });
  }

  // P4.25: periodic conservation check (ledger + wallet caches + cash).
  private async runConservation(): Promise<unknown> {
    return this.lock.withLock('money-conservation', 10 * 60 * 1000, () =>
      this.conservation.run({ source: 'cron' }),
    );
  }

  // P4.27: remind finance while reconciliation items are still open.
  private async remindReconciliation(): Promise<unknown> {
    return this.lock.withLock('reconcile-daily-remind', 10 * 60 * 1000, () =>
      this.reconciliation.dailyReminder(),
    );
  }

  // P5.15: remind finance when no bank statement was uploaded in the past N hours.
  private async remindStatementUpload(): Promise<unknown> {
    return this.lock.withLock('reconcile-remind-upload', 10 * 60 * 1000, () =>
      this.reconciliation.remindStatementUpload(),
    );
  }

  // P5.15: detect approved proofs older than N days with zero bank statement lines.
  private async scanSuspectedFakeProofs(): Promise<unknown> {
    return this.lock.withLock('reconcile-fake-proof-scan', 10 * 60 * 1000, () =>
      this.reconciliation.scanSuspectedFakeProofs(),
    );
  }

  // P5.15: daily discrepancy report (in-app + email) for finance admins.
  private async sendDailyReconciliationReport(): Promise<unknown> {
    return this.lock.withLock('reconcile-daily-report', 10 * 60 * 1000, () =>
      this.reconciliation.sendDailyDiscrepancyReport(),
    );
  }

  // P4.32: unpaid participations past their payment deadline expire and give
  // their units back to the lot (release runs once per slot).
  private async expireParticipations(): Promise<unknown> {
    return this.lock.withLock('participations-expire', 5 * 60 * 1000, () =>
      this.participations.expireDue(),
    );
  }

  // P4.33: registration deadline reached -> produce or cancel + refund.
  private async closeDueCampaigns(): Promise<unknown> {
    return this.lock.withLock('campaigns-close-due', 10 * 60 * 1000, () =>
      this.campaignClosing.closeDueLots(),
    );
  }

  // P4.36: create ELIGIBLE offers once a lot's goods are past returnAfterDays.
  private async suggestReturns(): Promise<unknown> {
    return this.lock.withLock('returns-suggest', 10 * 60 * 1000, () =>
      this.campaignReturns.suggestEligible(),
    );
  }

  // P4.51: one reminder per visit, inside the configured lead window.
  private async remindShowroomVisits(): Promise<unknown> {
    return this.lock.withLock('showroom-remind', 10 * 60 * 1000, () =>
      this.showroom.remindDueVisits(),
    );
  }

  // P5.3: poll vContract for contracts whose callback never arrived/was lost.
  private async reconcileContracts(): Promise<unknown> {
    return this.lock.withLock('contracts-reconcile', 5 * 60 * 1000, () =>
      this.contracts.reconcilePending(),
    );
  }

  // P5.5: email/in-app reminders for parties still owing a signature.
  private async remindContracts(): Promise<unknown> {
    return this.lock.withLock('contracts-remind', 60 * 60 * 1000, () =>
      this.contracts.remindUnsignedParties(),
    );
  }

  // P5.5: EXPIRED contracts return their owner (order/participation/retail).
  private async expireContracts(): Promise<unknown> {
    return this.lock.withLock('contracts-expire', 10 * 60 * 1000, () => this.contracts.expireDue());
  }

  // P5.12 / P5.13: remind finance admins on overdue payment reviews, payouts & withdrawals.
  private async remindOverdueFinanceQueues(): Promise<unknown> {
    return this.lock.withLock('disbursements-remind-overdue', 10 * 60 * 1000, async () => {
      const [payments, payouts, withdrawals] = await Promise.all([
        this.payments.remindOverdueReviews(),
        this.payouts.remindOverdue(),
        this.withdrawals.remindOverdue(),
      ]);
      return {
        paymentsReminded: payments.reminded,
        payoutsReminded: payouts.reminded,
        withdrawalsReminded: withdrawals.reminded,
      };
    });
  }

  // P5.20: remind finance admins when collected payments/settlements lack invoices.
  private async remindUnbilledInvoices(): Promise<unknown> {
    return this.lock.withLock('invoices-remind-unbilled', 10 * 60 * 1000, () =>
      this.invoices.remindUnbilled(),
    );
  }

  // P5.23: lifecycle cleanup of abandoned UPLOADING files past TTL.
  private async cleanupStaleUploads(): Promise<unknown> {
    return this.lock.withLock('files-cleanup-stale', 10 * 60 * 1000, () =>
      this.files.cleanupStaleUploads(),
    );
  }

  isReady(): boolean {
    return (
      this.connection.status === 'ready' &&
      this.workers.length > 0 &&
      this.workers.every((worker) => worker.isRunning() && !worker.isPaused())
    );
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all(this.workers.map((w) => w.close()));
    await this.connection.quit();
  }
}
