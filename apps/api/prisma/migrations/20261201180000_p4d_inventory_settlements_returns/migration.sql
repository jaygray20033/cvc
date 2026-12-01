-- P4.43 — stock counts gain a status/difference/approval trail, and new
-- reasoned adjustments + restock requests keep the movement ledger append-only.

ALTER TABLE `stock_counts`
    ADD COLUMN `differenceQuantity` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `reason` VARCHAR(500) NULL,
    ADD COLUMN `status` ENUM('PENDING_APPROVAL', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'PENDING_APPROVAL',
    ADD COLUMN `approvedById` VARCHAR(64) NULL,
    ADD COLUMN `approvedAt` DATETIME(3) NULL,
    ADD COLUMN `rejectedReason` VARCHAR(500) NULL,
    ADD COLUMN `adjustmentId` VARCHAR(64) NULL;

CREATE UNIQUE INDEX `stock_counts_adjustmentId_key` ON `stock_counts`(`adjustmentId`);
CREATE INDEX `stock_counts_storeId_status_idx` ON `stock_counts`(`storeId`, `status`);

CREATE TABLE `inventory_adjustments` (
    `id` VARCHAR(191) NOT NULL,
    `storeId` VARCHAR(64) NOT NULL DEFAULT '',
    `lotId` VARCHAR(64) NOT NULL,
    `productId` VARCHAR(64) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `countedQuantity` INTEGER NULL,
    `reason` VARCHAR(500) NOT NULL,
    `status` ENUM('PENDING', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
    `requestedById` VARCHAR(64) NOT NULL,
    `approvedById` VARCHAR(64) NULL,
    `approvedAt` DATETIME(3) NULL,
    `rejectedReason` VARCHAR(500) NULL,
    `stockCountId` VARCHAR(64) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `inventory_adjustments_stockCountId_key`(`stockCountId`),
    INDEX `inventory_adjustments_storeId_status_idx`(`storeId`, `status`),
    INDEX `inventory_adjustments_lotId_idx`(`lotId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `restock_requests` (
    `id` VARCHAR(191) NOT NULL,
    `storeId` VARCHAR(64) NOT NULL,
    `productId` VARCHAR(64) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `sourceCampaignId` VARCHAR(64) NULL,
    `sourceLotId` VARCHAR(64) NULL,
    `reason` VARCHAR(500) NULL,
    `status` ENUM('OPEN', 'APPROVED', 'REJECTED', 'CANCELLED') NOT NULL DEFAULT 'OPEN',
    `requestedById` VARCHAR(64) NOT NULL,
    `decidedById` VARCHAR(64) NULL,
    `decidedAt` DATETIME(3) NULL,
    `rejectionReason` VARCHAR(500) NULL,
    `allocationId` VARCHAR(64) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `restock_requests_storeId_status_idx`(`storeId`, `status`),
    INDEX `restock_requests_productId_idx`(`productId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `restock_requests` ADD CONSTRAINT `cvc_chk_restock_requests_qty` CHECK (`quantity` > 0);

-- P4.44 — settlement state machine plus revenue/earning/debt and dispute/audit
-- timestamps. `amount` stays the remittance due for existing consumers.

ALTER TABLE `settlements`
    MODIFY COLUMN `status` ENUM('DRAFT', 'CONFIRMED_BY_RETAILER', 'PENDING', 'APPROVED', 'DISPUTED', 'PAID', 'CANCELLED') NOT NULL DEFAULT 'DRAFT',
    ADD COLUMN `storeId` VARCHAR(64) NULL,
    ADD COLUMN `periodType` VARCHAR(16) NOT NULL DEFAULT 'WEEKLY',
    ADD COLUMN `salesRevenue` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    ADD COLUMN `retailerEarning` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    ADD COLUMN `returnAmount` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    ADD COLUMN `debtAmount` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    ADD COLUMN `saleCount` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `confirmedById` VARCHAR(64) NULL,
    ADD COLUMN `confirmedAt` DATETIME(3) NULL,
    ADD COLUMN `approvedById` VARCHAR(64) NULL,
    ADD COLUMN `approvedAt` DATETIME(3) NULL,
    ADD COLUMN `paidAt` DATETIME(3) NULL,
    ADD COLUMN `disputedAt` DATETIME(3) NULL,
    ADD COLUMN `disputeReason` VARCHAR(1000) NULL,
    ADD COLUMN `ledgerTransactionId` VARCHAR(64) NULL,
    ADD COLUMN `paymentLedgerTransactionId` VARCHAR(64) NULL,
    ADD COLUMN `paymentTransactionRef` VARCHAR(100) NULL;

CREATE INDEX `settlements_storeId_status_idx` ON `settlements`(`storeId`, `status`);
CREATE INDEX `settlements_status_periodEnd_idx` ON `settlements`(`status`, `periodEnd`);

-- P4.45 — store returns/exchanges with photo evidence and line snapshots.

CREATE TABLE `retail_returns` (
    `id` VARCHAR(191) NOT NULL,
    `returnNo` VARCHAR(32) NOT NULL,
    `storeId` VARCHAR(64) NOT NULL,
    `saleId` VARCHAR(64) NULL,
    `reason` VARCHAR(1000) NOT NULL,
    `photos` JSON NULL,
    `status` ENUM('REQUESTED', 'APPROVED', 'REJECTED', 'CANCELLED') NOT NULL DEFAULT 'REQUESTED',
    `resolution` ENUM('RESTOCK', 'SCRAP', 'EXCHANGE') NULL,
    `refundAmount` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `currency` VARCHAR(3) NOT NULL DEFAULT 'VND',
    `requestedById` VARCHAR(64) NOT NULL,
    `decidedById` VARCHAR(64) NULL,
    `decidedAt` DATETIME(3) NULL,
    `decisionNote` VARCHAR(1000) NULL,
    `restockedAt` DATETIME(3) NULL,
    `settlementId` VARCHAR(64) NULL,
    `ledgerTransactionId` VARCHAR(64) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `retail_returns_returnNo_key`(`returnNo`),
    INDEX `retail_returns_storeId_status_idx`(`storeId`, `status`),
    INDEX `retail_returns_saleId_idx`(`saleId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `retail_return_lines` (
    `id` VARCHAR(191) NOT NULL,
    `retailReturnId` VARCHAR(191) NOT NULL,
    `productId` VARCHAR(64) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `unitPrice` DECIMAL(18, 2) NOT NULL,
    `amount` DECIMAL(18, 2) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `retail_return_lines_retailReturnId_productId_key`(`retailReturnId`, `productId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `retail_return_lines`
    ADD CONSTRAINT `retail_return_lines_retailReturnId_fkey`
    FOREIGN KEY (`retailReturnId`) REFERENCES `retail_returns`(`id`)
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `retail_returns` ADD CONSTRAINT `cvc_chk_retail_returns_refund` CHECK (`refundAmount` >= 0);
ALTER TABLE `retail_return_lines` ADD CONSTRAINT `cvc_chk_retail_return_lines_qty` CHECK (`quantity` > 0);
