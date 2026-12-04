-- P5.14 / P5.15 / P5.16:
-- 1. ExchangeRate manual entry + two-person approval trail (`status`, `createdById`, `enteredAt`, `approvedById/At`, `rejectedById/At`, `rejectionReason`, `note`).
-- 2. InternationalSettlement + InternationalSettlementFile for manual CNY/international settlements, dual-currency amounts, fees, locked rate, and immutable voucher files.
-- 3. Payment & PaymentProof special-case fields (`senderName`, `exceptionCode`, `fakeProofAlertedAt`, `reversedAt/ById/Reason`, `reversalLedgerTxId`).

ALTER TABLE `payments`
    ADD COLUMN `exceptionCode` VARCHAR(64) NULL,
    ADD COLUMN `fakeProofAlertedAt` DATETIME(3) NULL,
    ADD COLUMN `reversedAt` DATETIME(3) NULL,
    ADD COLUMN `reversedById` VARCHAR(64) NULL,
    ADD COLUMN `reversalReason` VARCHAR(500) NULL,
    ADD COLUMN `reversalLedgerTxId` VARCHAR(64) NULL;

ALTER TABLE `payment_proofs`
    ADD COLUMN `senderName` VARCHAR(191) NULL;

ALTER TABLE `exchange_rates`
    ADD COLUMN `status` ENUM('PENDING', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'APPROVED',
    ADD COLUMN `createdById` VARCHAR(64) NULL,
    ADD COLUMN `enteredAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    ADD COLUMN `approvedById` VARCHAR(64) NULL,
    ADD COLUMN `approvedAt` DATETIME(3) NULL,
    ADD COLUMN `rejectedById` VARCHAR(64) NULL,
    ADD COLUMN `rejectedAt` DATETIME(3) NULL,
    ADD COLUMN `rejectionReason` VARCHAR(500) NULL,
    ADD COLUMN `note` VARCHAR(500) NULL;

CREATE INDEX `exchange_rates_baseCode_quoteCode_status_effectiveAt_idx`
    ON `exchange_rates`(`baseCode`, `quoteCode`, `status`, `effectiveAt`);

CREATE TABLE `international_settlements` (
    `id` VARCHAR(191) NOT NULL,
    `settlementNo` VARCHAR(32) NOT NULL,
    `direction` ENUM('OUTBOUND', 'INBOUND') NOT NULL DEFAULT 'OUTBOUND',
    `status` ENUM('PENDING_APPROVAL', 'RECONCILED', 'REJECTED', 'CANCELLED') NOT NULL DEFAULT 'PENDING_APPROVAL',
    `baseCurrency` VARCHAR(3) NOT NULL DEFAULT 'CNY',
    `quoteCurrency` VARCHAR(3) NOT NULL DEFAULT 'VND',
    `foreignAmount` DECIMAL(18, 2) NOT NULL,
    `quoteAmount` DECIMAL(18, 2) NOT NULL,
    `feeAmount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `feeCurrency` VARCHAR(3) NOT NULL DEFAULT 'VND',
    `exchangeRateId` VARCHAR(191) NOT NULL,
    `lockedRate` DECIMAL(18, 8) NOT NULL,
    `externalRef` VARCHAR(100) NOT NULL,
    `orderId` VARCHAR(64) NULL,
    `campaignId` VARCHAR(64) NULL,
    `supplierId` VARCHAR(64) NULL,
    `counterpartyName` VARCHAR(191) NULL,
    `transferredAt` DATETIME(3) NOT NULL,
    `createdById` VARCHAR(64) NOT NULL,
    `reconciledById` VARCHAR(64) NULL,
    `reconciledAt` DATETIME(3) NULL,
    `reconciliationChecklist` JSON NULL,
    `reconciliationNote` VARCHAR(500) NULL,
    `rejectedById` VARCHAR(64) NULL,
    `rejectedAt` DATETIME(3) NULL,
    `rejectionReason` VARCHAR(500) NULL,
    `baseLedgerTxId` VARCHAR(64) NULL,
    `quoteLedgerTxId` VARCHAR(64) NULL,
    `note` VARCHAR(500) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `international_settlements_settlementNo_key`(`settlementNo`),
    UNIQUE INDEX `international_settlements_externalRef_key`(`externalRef`),
    INDEX `international_settlements_status_createdAt_idx`(`status`, `createdAt`),
    INDEX `international_settlements_orderId_idx`(`orderId`),
    INDEX `international_settlements_campaignId_idx`(`campaignId`),
    INDEX `international_settlements_supplierId_idx`(`supplierId`),
    CONSTRAINT `cvc_chk_intl_settlements_amounts` CHECK (
        `foreignAmount` > 0 AND `quoteAmount` > 0 AND `feeAmount` >= 0 AND `lockedRate` > 0
    ),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `international_settlements`
    ADD CONSTRAINT `international_settlements_exchangeRateId_fkey`
    FOREIGN KEY (`exchangeRateId`) REFERENCES `exchange_rates`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE `international_settlement_files` (
    `id` VARCHAR(191) NOT NULL,
    `settlementId` VARCHAR(191) NOT NULL,
    `fileObjectId` VARCHAR(191) NULL,
    `sha256` VARCHAR(64) NOT NULL,
    `kind` VARCHAR(32) NOT NULL DEFAULT 'REMITTANCE_SLIP',
    `mime` VARCHAR(100) NOT NULL,
    `sizeBytes` INTEGER NOT NULL,
    `uploadedById` VARCHAR(64) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `international_settlement_files_sha256_key`(`sha256`),
    INDEX `international_settlement_files_settlementId_idx`(`settlementId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `international_settlement_files`
    ADD CONSTRAINT `international_settlement_files_settlementId_fkey`
    FOREIGN KEY (`settlementId`) REFERENCES `international_settlements`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT `international_settlement_files_fileObjectId_fkey`
    FOREIGN KEY (`fileObjectId`) REFERENCES `files`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TRIGGER `intl_settlement_files_no_update`
BEFORE UPDATE ON `international_settlement_files`
FOR EACH ROW
BEGIN
    IF @cvc_ledger_unlocked IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'FX_VOUCHER_IMMUTABLE: voucher files cannot be modified';
    END IF;
END;

CREATE TRIGGER `intl_settlement_files_no_delete`
BEFORE DELETE ON `international_settlement_files`
FOR EACH ROW
BEGIN
    IF @cvc_ledger_unlocked IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'FX_VOUCHER_IMMUTABLE: voucher files cannot be deleted';
    END IF;
END;
