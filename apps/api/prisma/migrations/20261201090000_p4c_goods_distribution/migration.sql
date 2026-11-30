-- P4.35 — goods distribution: link hand-overs and resale listings to the
-- participation they came from, so "picked once" and the conservation check
-- (participant lines + CVC reserve == inbound) are auditable.
-- P4.34 — campaign_stage_files holds the progress media of one stage move.
-- allocations.status is also widened to the schema enum (IN_TRANSIT was missing).

CREATE TABLE `campaign_stage_files` (
    `id` VARCHAR(191) NOT NULL,
    `stageLogId` VARCHAR(191) NOT NULL,
    `fileObjectId` VARCHAR(191) NULL,
    `kind` VARCHAR(16) NOT NULL DEFAULT 'IMAGE',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `campaign_stage_files_stageLogId_fileObjectId_key`(`stageLogId`, `fileObjectId`),
    INDEX `campaign_stage_files_stageLogId_idx`(`stageLogId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `campaign_stage_files`
    ADD CONSTRAINT `campaign_stage_files_stageLogId_fkey`
    FOREIGN KEY (`stageLogId`) REFERENCES `campaign_stage_logs`(`id`)
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `campaign_stage_files`
    ADD CONSTRAINT `campaign_stage_files_fileObjectId_fkey`
    FOREIGN KEY (`fileObjectId`) REFERENCES `files`(`id`)
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `allocations`
    ADD COLUMN `participationId` VARCHAR(191) NULL,
    ADD COLUMN `kind` ENUM('PICKUP', 'RESALE') NOT NULL DEFAULT 'RESALE';

ALTER TABLE `allocations`
    MODIFY `status` ENUM('ALLOCATED', 'IN_TRANSIT', 'RECEIVED', 'CANCELLED') NOT NULL DEFAULT 'ALLOCATED';

CREATE INDEX `allocations_participationId_idx` ON `allocations`(`participationId`);

ALTER TABLE `allocations`
    ADD CONSTRAINT `allocations_participationId_fkey`
    FOREIGN KEY (`participationId`) REFERENCES `participations`(`id`)
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `resale_listings`
    ADD COLUMN `participationId` VARCHAR(191) NULL;

CREATE INDEX `resale_listings_participationId_idx` ON `resale_listings`(`participationId`);

ALTER TABLE `resale_listings`
    ADD CONSTRAINT `resale_listings_participationId_fkey`
    FOREIGN KEY (`participationId`) REFERENCES `participations`(`id`)
    ON DELETE SET NULL ON UPDATE CASCADE;
