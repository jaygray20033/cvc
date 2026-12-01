-- P4.46 — field inspection visits: store location, lifecycle status, exact
-- counted-vs-system totals, threshold flags and a link to the pending
-- adjustment opened for a large discrepancy.
ALTER TABLE `inspections`
    MODIFY COLUMN `result` ENUM('PASSED', 'PARTIAL', 'FAILED') NULL,
    ADD COLUMN `storeId` VARCHAR(64) NULL,
    ADD COLUMN `status` ENUM('PENDING', 'COUNTED', 'DISCREPANCY', 'INVESTIGATION') NOT NULL DEFAULT 'PENDING',
    ADD COLUMN `totalSystem` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `totalCounted` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `totalDifference` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `totalAbsoluteDifference` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `warningItems` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `requiresInvestigation` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `adjustmentId` VARCHAR(64) NULL;

CREATE INDEX `inspections_storeId_status_idx` ON `inspections`(`storeId`, `status`);
CREATE INDEX `inspections_inspectedById_idx` ON `inspections`(`inspectedById`);

ALTER TABLE `inspection_photos` ADD COLUMN `caption` VARCHAR(300) NULL;

CREATE TABLE `inspection_counts` (
    `id` VARCHAR(191) NOT NULL,
    `inspectionId` VARCHAR(191) NOT NULL,
    `lotId` VARCHAR(191) NOT NULL,
    `productId` VARCHAR(64) NOT NULL,
    `systemQuantity` INTEGER NOT NULL,
    `countedQuantity` INTEGER NOT NULL,
    `difference` INTEGER NOT NULL,
    `note` VARCHAR(500) NULL,
    `adjustmentId` VARCHAR(64) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `inspection_counts_inspectionId_lotId_key`(`inspectionId`, `lotId`),
    INDEX `inspection_counts_productId_idx`(`productId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `inspection_counts`
    ADD CONSTRAINT `inspection_counts_inspectionId_fkey`
        FOREIGN KEY (`inspectionId`) REFERENCES `inspections`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT `inspection_counts_lotId_fkey`
        FOREIGN KEY (`lotId`) REFERENCES `inventory_lots`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `inspection_counts`
    ADD CONSTRAINT `cvc_chk_inspection_counts_counted` CHECK (`countedQuantity` >= 0);

-- P4.47 — lot QC: category-aware templates, campaign link, media, defects and
-- the admin decision for a failed report.

ALTER TABLE `qc_checklist_templates`
    ADD COLUMN `categoryId` VARCHAR(191) NULL,
    ADD COLUMN `description` VARCHAR(500) NULL;

CREATE INDEX `qc_checklist_templates_categoryId_isActive_idx` ON `qc_checklist_templates`(`categoryId`, `isActive`);

ALTER TABLE `qc_checklist_templates`
    ADD CONSTRAINT `qc_checklist_templates_categoryId_fkey`
        FOREIGN KEY (`categoryId`) REFERENCES `categories`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `qc_reports`
    ADD COLUMN `campaignId` VARCHAR(191) NULL,
    ADD COLUMN `templateId` VARCHAR(191) NULL,
    ADD COLUMN `defects` JSON NULL,
    ADD COLUMN `decision` ENUM('REMEDY', 'DISCOUNT', 'REJECT_LOT', 'COMPENSATION') NULL,
    ADD COLUMN `decisionNote` VARCHAR(1000) NULL,
    ADD COLUMN `decidedById` VARCHAR(191) NULL,
    ADD COLUMN `decidedAt` DATETIME(3) NULL,
    ADD COLUMN `remedyDueAt` DATETIME(3) NULL,
    ADD COLUMN `discountAmount` DECIMAL(18, 2) NULL,
    ADD COLUMN `compensationAmount` DECIMAL(18, 2) NULL,
    ADD COLUMN `currency` VARCHAR(3) NOT NULL DEFAULT 'VND';

-- Keep the legacy orderId index: MySQL needs it for qc_reports_orderId_fkey.
CREATE INDEX `qc_reports_orderId_checkedAt_idx` ON `qc_reports`(`orderId`, `checkedAt`);
CREATE INDEX `qc_reports_lotId_checkedAt_idx` ON `qc_reports`(`lotId`, `checkedAt`);
CREATE INDEX `qc_reports_campaignId_checkedAt_idx` ON `qc_reports`(`campaignId`, `checkedAt`);

ALTER TABLE `qc_reports`
    ADD CONSTRAINT `qc_reports_campaignId_fkey`
        FOREIGN KEY (`campaignId`) REFERENCES `campaigns`(`id`) ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT `qc_reports_templateId_fkey`
        FOREIGN KEY (`templateId`) REFERENCES `qc_checklist_templates`(`id`) ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT `qc_reports_decidedById_fkey`
        FOREIGN KEY (`decidedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE `qc_report_media` (
    `id` VARCHAR(191) NOT NULL,
    `reportId` VARCHAR(191) NOT NULL,
    `fileObjectId` VARCHAR(191) NULL,
    `kind` VARCHAR(16) NOT NULL DEFAULT 'PHOTO',
    `caption` VARCHAR(300) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `qc_report_media_reportId_fileObjectId_key`(`reportId`, `fileObjectId`),
    INDEX `qc_report_media_reportId_idx`(`reportId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `qc_report_media`
    ADD CONSTRAINT `qc_report_media_reportId_fkey`
        FOREIGN KEY (`reportId`) REFERENCES `qc_reports`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT `qc_report_media_fileObjectId_fkey`
        FOREIGN KEY (`fileObjectId`) REFERENCES `files`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `qc_report_media`
    ADD CONSTRAINT `cvc_chk_qc_report_media_kind` CHECK (`kind` IN ('PHOTO', 'VIDEO'));
