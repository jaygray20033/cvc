-- P5.9 / P5.10 / P5.11 — Manual bank-transfer payments:
-- 1. ReceivingAccount metadata (bankBin, purpose, effective window, version, audit FKs),
--    two-layer approval queue (`receiving_account_change_requests`), and append-only history.
-- 2. FileObject image dimensions & compression tracking (`width`, `height`, `compressed`, `originalSizeBytes`).
-- 3. Multi-file immutable PaymentProof attachments (`payment_proof_files` with global unique sha256),
--    cross-payment transactionRef lock (`payment_proof_refs`), and DB immutability triggers.

ALTER TABLE `files`
    ADD COLUMN `originalSizeBytes` INTEGER NULL,
    ADD COLUMN `width` INTEGER NULL,
    ADD COLUMN `height` INTEGER NULL,
    ADD COLUMN `compressed` BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE `receiving_accounts`
    ADD COLUMN `bankBin` VARCHAR(16) NULL,
    ADD COLUMN `purpose` ENUM('DEPOSIT', 'PURCHASE', 'FEE', 'OTHER') NOT NULL DEFAULT 'OTHER',
    ADD COLUMN `branch` VARCHAR(191) NULL,
    ADD COLUMN `effectiveFrom` DATETIME(3) NULL,
    ADD COLUMN `effectiveTo` DATETIME(3) NULL,
    ADD COLUMN `note` VARCHAR(500) NULL,
    ADD COLUMN `version` INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN `createdById` VARCHAR(191) NULL,
    ADD COLUMN `updatedById` VARCHAR(191) NULL;

CREATE INDEX `receiving_accounts_isActive_purpose_isDefault_idx`
    ON `receiving_accounts`(`isActive`, `purpose`, `isDefault`);

ALTER TABLE `receiving_accounts`
    ADD CONSTRAINT `receiving_accounts_createdById_fkey`
    FOREIGN KEY (`createdById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT `receiving_accounts_updatedById_fkey`
    FOREIGN KEY (`updatedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE `receiving_account_change_requests` (
    `id` VARCHAR(191) NOT NULL,
    `action` ENUM('CREATE', 'UPDATE', 'TOGGLE_ACTIVE') NOT NULL,
    `receivingAccountId` VARCHAR(191) NULL,
    `status` ENUM('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED') NOT NULL DEFAULT 'PENDING_APPROVAL',
    `payload` JSON NOT NULL,
    `accountNoEnc` VARCHAR(255) NULL,
    `accountNoLast4` VARCHAR(4) NULL,
    `accountNoHash` VARCHAR(64) NULL,
    `reason` VARCHAR(500) NOT NULL,
    `requestedById` VARCHAR(191) NULL,
    `requestedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `approvedById` VARCHAR(191) NULL,
    `approvedAt` DATETIME(3) NULL,
    `rejectedById` VARCHAR(191) NULL,
    `rejectedAt` DATETIME(3) NULL,
    `rejectionReason` VARCHAR(500) NULL,
    `cancelledById` VARCHAR(191) NULL,
    `cancelledAt` DATETIME(3) NULL,
    `appliedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `receiving_account_change_requests_status_createdAt_idx`(`status`, `createdAt`),
    INDEX `receiving_account_change_requests_receivingAccountId_status_idx`(`receivingAccountId`, `status`),
    INDEX `receiving_account_change_requests_accountNoHash_idx`(`accountNoHash`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `receiving_account_change_requests`
    ADD CONSTRAINT `receiving_account_change_requests_receivingAccountId_fkey`
    FOREIGN KEY (`receivingAccountId`) REFERENCES `receiving_accounts`(`id`) ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT `receiving_account_change_requests_requestedById_fkey`
    FOREIGN KEY (`requestedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT `receiving_account_change_requests_approvedById_fkey`
    FOREIGN KEY (`approvedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT `receiving_account_change_requests_rejectedById_fkey`
    FOREIGN KEY (`rejectedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT `receiving_account_change_requests_cancelledById_fkey`
    FOREIGN KEY (`cancelledById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE `receiving_account_histories` (
    `id` VARCHAR(191) NOT NULL,
    `receivingAccountId` VARCHAR(191) NOT NULL,
    `changeRequestId` VARCHAR(191) NULL,
    `action` ENUM('CREATE', 'UPDATE', 'TOGGLE_ACTIVE') NOT NULL,
    `version` INTEGER NOT NULL,
    `beforeSnapshot` JSON NULL,
    `afterSnapshot` JSON NOT NULL,
    `reason` VARCHAR(500) NULL,
    `requestedById` VARCHAR(64) NULL,
    `approvedById` VARCHAR(64) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `receiving_account_histories_receivingAccountId_version_idx`(`receivingAccountId`, `version`),
    INDEX `receiving_account_histories_receivingAccountId_createdAt_idx`(`receivingAccountId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `receiving_account_histories`
    ADD CONSTRAINT `receiving_account_histories_receivingAccountId_fkey`
    FOREIGN KEY (`receivingAccountId`) REFERENCES `receiving_accounts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT `receiving_account_histories_changeRequestId_fkey`
    FOREIGN KEY (`changeRequestId`) REFERENCES `receiving_account_change_requests`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TRIGGER `receiving_account_histories_no_update` BEFORE UPDATE ON `receiving_account_histories` FOR EACH ROW
BEGIN
  IF @cvc_ledger_unlocked IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'RECEIVING_ACCOUNT_HISTORY_IMMUTABLE';
  END IF;
END;

CREATE TABLE `payment_proof_files` (
    `id` VARCHAR(191) NOT NULL,
    `proofId` VARCHAR(191) NOT NULL,
    `paymentId` VARCHAR(191) NOT NULL,
    `fileObjectId` VARCHAR(191) NULL,
    `sha256` VARCHAR(64) NOT NULL,
    `mime` VARCHAR(100) NOT NULL,
    `sizeBytes` INTEGER NOT NULL,
    `width` INTEGER NULL,
    `height` INTEGER NULL,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `payment_proof_files_sha256_key`(`sha256`),
    INDEX `payment_proof_files_proofId_sortOrder_idx`(`proofId`, `sortOrder`),
    INDEX `payment_proof_files_paymentId_idx`(`paymentId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `payment_proof_files`
    ADD CONSTRAINT `payment_proof_files_proofId_fkey`
    FOREIGN KEY (`proofId`) REFERENCES `payment_proofs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT `payment_proof_files_paymentId_fkey`
    FOREIGN KEY (`paymentId`) REFERENCES `payments`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT `payment_proof_files_fileObjectId_fkey`
    FOREIGN KEY (`fileObjectId`) REFERENCES `files`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE `payment_proof_refs` (
    `transactionRef` VARCHAR(100) NOT NULL,
    `paymentId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `payment_proof_refs_paymentId_idx`(`paymentId`),
    PRIMARY KEY (`transactionRef`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `payment_proof_refs`
    ADD CONSTRAINT `payment_proof_refs_paymentId_fkey`
    FOREIGN KEY (`paymentId`) REFERENCES `payments`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- Preserve existing transactionRef uniqueness into the cross-payment lock table.
INSERT IGNORE INTO `payment_proof_refs` (`transactionRef`, `paymentId`, `createdAt`)
SELECT `transactionRef`, `paymentId`, `createdAt`
FROM `payment_proofs`
WHERE `transactionRef` IS NOT NULL;

DROP INDEX `payment_proofs_transactionRef_key` ON `payment_proofs`;
CREATE INDEX `payment_proofs_transactionRef_idx` ON `payment_proofs`(`transactionRef`);

-- P5.11 DoD: submitted payment proofs and attached proof files are immutable once created.
CREATE TRIGGER `payment_proofs_no_update` BEFORE UPDATE ON `payment_proofs` FOR EACH ROW
BEGIN
  IF @cvc_ledger_unlocked IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PAYMENT_PROOF_IMMUTABLE';
  END IF;
END;

CREATE TRIGGER `payment_proofs_no_delete` BEFORE DELETE ON `payment_proofs` FOR EACH ROW
BEGIN
  IF @cvc_ledger_unlocked IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PAYMENT_PROOF_IMMUTABLE';
  END IF;
END;

CREATE TRIGGER `payment_proof_files_no_update` BEFORE UPDATE ON `payment_proof_files` FOR EACH ROW
BEGIN
  IF @cvc_ledger_unlocked IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PAYMENT_PROOF_IMMUTABLE';
  END IF;
END;

CREATE TRIGGER `payment_proof_files_no_delete` BEFORE DELETE ON `payment_proof_files` FOR EACH ROW
BEGIN
  IF @cvc_ledger_unlocked IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PAYMENT_PROOF_IMMUTABLE';
  END IF;
END;
