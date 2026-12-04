-- P5.12 / P5.13 — Finance proof review queue & unified manual disbursements:
-- 1. Payment: two-layer approval above threshold, 6-item reconciliation checklist,
--    and review SLA reminder timestamp.
-- 2. Payout & PayoutProof: firstApprovedAt, overdue disbursement reminder tracking,
--    and cross-table proof dedupe indexes (sha256, transactionRef).
-- 3. Withdrawal: payee receipt confirmation (confirmedById, confirmedAt), overdue
--    disbursement reminder tracking, and proofSha256 index.

ALTER TABLE `payments`
    ADD COLUMN `requiresSecondApproval` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `approvalCount` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `firstApprovedById` VARCHAR(64) NULL,
    ADD COLUMN `firstApprovedAt` DATETIME(3) NULL,
    ADD COLUMN `firstApprovedAmount` DECIMAL(18, 2) NULL,
    ADD COLUMN `secondApprovedById` VARCHAR(64) NULL,
    ADD COLUMN `secondApprovedAt` DATETIME(3) NULL,
    ADD COLUMN `verificationChecklist` JSON NULL,
    ADD COLUMN `lastSlaRemindedAt` DATETIME(3) NULL;

CREATE INDEX `payments_status_proofSubmittedAt_idx`
    ON `payments`(`status`, `proofSubmittedAt`);

ALTER TABLE `payouts`
    ADD COLUMN `firstApprovedAt` DATETIME(3) NULL,
    ADD COLUMN `lastOverdueRemindedAt` DATETIME(3) NULL;

CREATE INDEX `payout_proofs_sha256_idx`
    ON `payout_proofs`(`sha256`);

CREATE INDEX `payout_proofs_transactionRef_idx`
    ON `payout_proofs`(`transactionRef`);

ALTER TABLE `withdrawals`
    ADD COLUMN `confirmedById` VARCHAR(64) NULL,
    ADD COLUMN `confirmedAt` DATETIME(3) NULL,
    ADD COLUMN `lastOverdueRemindedAt` DATETIME(3) NULL;

CREATE INDEX `withdrawals_proofSha256_idx`
    ON `withdrawals`(`proofSha256`);
