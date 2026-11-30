-- P4.27 - manual reconciliation against bank statements.
--  * statement lines can match a user withdrawal as well as a payment/payout
--  * a reconciliation run records the imported statement and its date span
--  * a new item kind flags a memo that names the wrong document
ALTER TABLE `bank_statement_lines`
    ADD COLUMN `matchedWithdrawalId` VARCHAR(191) NULL;

CREATE INDEX `bank_statement_lines_matchedWithdrawalId_idx` ON `bank_statement_lines`(`matchedWithdrawalId`);

ALTER TABLE `bank_statement_lines`
    ADD CONSTRAINT `bank_statement_lines_matchedWithdrawalId_fkey`
    FOREIGN KEY (`matchedWithdrawalId`) REFERENCES `withdrawals`(`id`)
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `reconciliation_runs`
    ADD COLUMN `importId` VARCHAR(191) NULL,
    ADD COLUMN `periodStart` DATETIME(3) NULL,
    ADD COLUMN `periodEnd` DATETIME(3) NULL;

CREATE INDEX `reconciliation_runs_importId_idx` ON `reconciliation_runs`(`importId`);

ALTER TABLE `reconciliation_runs`
    ADD CONSTRAINT `reconciliation_runs_importId_fkey`
    FOREIGN KEY (`importId`) REFERENCES `bank_statement_imports`(`id`)
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `reconciliation_items`
    MODIFY `kind` ENUM('MISSING', 'MISMATCH', 'DUPLICATE', 'UNMATCHED', 'WRONG_REFERENCE') NOT NULL;
