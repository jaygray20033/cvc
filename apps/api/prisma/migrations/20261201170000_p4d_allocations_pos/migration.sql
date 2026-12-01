-- P4.41 — store transfers now carry the product/lot, the actual received
-- quantity and the discrepancy, and start in CREATED before dispatch. The
-- state machine lives in packages/shared (created -> in_transit -> received |
-- discrepancy, cancelled as the pre-dispatch exit).
ALTER TABLE `transfers` MODIFY COLUMN `status` ENUM('CREATED', 'IN_TRANSIT', 'RECEIVED', 'DISCREPANCY', 'CANCELLED') NOT NULL DEFAULT 'CREATED';

ALTER TABLE `transfers`
    ADD COLUMN `productId` VARCHAR(191) NULL,
    ADD COLUMN `lotId` VARCHAR(191) NULL,
    ADD COLUMN `receivedQuantity` INTEGER NULL,
    ADD COLUMN `discrepancyQuantity` INTEGER NULL,
    ADD COLUMN `discrepancyReason` VARCHAR(500) NULL;

CREATE INDEX `transfers_productId_idx` ON `transfers`(`productId`);
CREATE INDEX `transfers_lotId_idx` ON `transfers`(`lotId`);

ALTER TABLE `transfers`
    ADD CONSTRAINT `transfers_productId_fkey`
    FOREIGN KEY (`productId`) REFERENCES `products`(`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `transfers`
    ADD CONSTRAINT `transfers_lotId_fkey`
    FOREIGN KEY (`lotId`) REFERENCES `inventory_lots`(`id`)
    ON DELETE SET NULL ON UPDATE CASCADE;

-- P4.42 — POS sales: source/dedupe, reversal instead of deletion, and the
-- import batch link. clientRef is unique (nullable) so the same external
-- transaction cannot be recorded twice; reversalOfId is unique so a sale can
-- only be reversed once.
ALTER TABLE `sales`
    ADD COLUMN `saleNo` VARCHAR(32) NULL,
    ADD COLUMN `saleImportId` VARCHAR(191) NULL,
    ADD COLUMN `source` ENUM('MANUAL', 'IMPORT', 'SCAN', 'POS_SYNC') NOT NULL DEFAULT 'MANUAL',
    ADD COLUMN `status` ENUM('COMPLETED', 'REVERSED') NOT NULL DEFAULT 'COMPLETED',
    ADD COLUMN `kind` ENUM('SALE', 'REVERSAL') NOT NULL DEFAULT 'SALE',
    ADD COLUMN `clientRef` VARCHAR(120) NULL,
    ADD COLUMN `reversalOfId` VARCHAR(191) NULL,
    ADD COLUMN `reversedById` VARCHAR(191) NULL,
    ADD COLUMN `reversedAt` DATETIME(3) NULL,
    ADD COLUMN `reversalReason` VARCHAR(500) NULL;

CREATE UNIQUE INDEX `sales_saleNo_key` ON `sales`(`saleNo`);
CREATE UNIQUE INDEX `sales_clientRef_key` ON `sales`(`clientRef`);
CREATE UNIQUE INDEX `sales_reversalOfId_key` ON `sales`(`reversalOfId`);
CREATE INDEX `sales_saleImportId_idx` ON `sales`(`saleImportId`);
CREATE INDEX `sales_reversedById_idx` ON `sales`(`reversedById`);

ALTER TABLE `sales`
    ADD CONSTRAINT `sales_saleImportId_fkey`
    FOREIGN KEY (`saleImportId`) REFERENCES `sale_imports`(`id`)
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `sales`
    ADD CONSTRAINT `sales_reversalOfId_fkey`
    FOREIGN KEY (`reversalOfId`) REFERENCES `sales`(`id`)
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `sales`
    ADD CONSTRAINT `sales_reversedById_fkey`
    FOREIGN KEY (`reversedById`) REFERENCES `users`(`id`)
    ON DELETE SET NULL ON UPDATE CASCADE;

-- P4.42 — per-row import errors for the preview/result screen.
ALTER TABLE `sale_imports` ADD COLUMN `errors` JSON NULL;
