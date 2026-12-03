-- P4.53 — background report exports.
--
-- A role report is rendered in a BullMQ worker and its bytes are kept with the
-- row so the download never depends on object storage. Until the worker flips
-- the row to READY, `body` is NULL, so a half-written file can never be served.
CREATE TABLE `report_exports` (
    `id` VARCHAR(191) NOT NULL,
    `reportType` VARCHAR(32) NOT NULL,
    `format` VARCHAR(8) NOT NULL,
    `periodFrom` DATETIME(3) NOT NULL,
    `periodTo` DATETIME(3) NOT NULL,
    `status` ENUM('QUEUED', 'RUNNING', 'READY', 'FAILED') NOT NULL DEFAULT 'QUEUED',
    `ownerId` VARCHAR(191) NOT NULL,
    `fileName` VARCHAR(191) NOT NULL,
    `mimeType` VARCHAR(100) NOT NULL,
    `sizeBytes` INTEGER NULL,
    `body` LONGBLOB NULL,
    `error` VARCHAR(1000) NULL,
    `jobId` VARCHAR(64) NULL,
    `readyAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `report_exports_ownerId_createdAt_idx`(`ownerId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `report_exports` ADD CONSTRAINT `report_exports_ownerId_fkey` FOREIGN KEY (`ownerId`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
