-- P4.50 — funding referral workflow.
--
-- The `funding_applications` table existed as P3.10 scaffolding (PENDING /
-- APPROVED / REJECTED). P4.50 turns it into a referral pipeline:
--   SUBMITTED → REVIEWING → NEED_MORE_DOCS → FORWARDED → DECIDED.
-- CVC is not a credit institution: it only forwards the file to an appraisal
-- partner and records their decision. The disclaimer is stored on the row.
--
-- The migration is written to be safe even if legacy rows exist: old statuses
-- are mapped, and the new NOT NULL columns are backfilled before enforcement.

-- 1) Widen the enum so legacy values can be mapped to the new pipeline.
ALTER TABLE `funding_applications`
    MODIFY COLUMN `status` ENUM('PENDING', 'APPROVED', 'REJECTED', 'SUBMITTED', 'REVIEWING', 'NEED_MORE_DOCS', 'FORWARDED', 'DECIDED') NOT NULL DEFAULT 'PENDING';

-- 2) Add the new columns (nullable first for legacy backfill).
ALTER TABLE `funding_applications`
    ADD COLUMN `applicationNo` VARCHAR(32) NULL,
    ADD COLUMN `businessName` VARCHAR(191) NULL,
    ADD COLUMN `businessType` VARCHAR(64) NULL,
    ADD COLUMN `taxCode` VARCHAR(64) NULL,
    ADD COLUMN `contactName` VARCHAR(191) NULL,
    ADD COLUMN `contactPhone` VARCHAR(32) NULL,
    ADD COLUMN `contactEmail` VARCHAR(191) NULL,
    ADD COLUMN `disclaimer` TEXT NULL,
    ADD COLUMN `disclaimerVersion` VARCHAR(16) NOT NULL DEFAULT 'v1',
    ADD COLUMN `disclaimerAcknowledgedAt` DATETIME(3) NULL,
    ADD COLUMN `forwardedTo` VARCHAR(191) NULL,
    ADD COLUMN `forwardedAt` DATETIME(3) NULL,
    ADD COLUMN `forwardedById` VARCHAR(191) NULL,
    ADD COLUMN `forwardNote` VARCHAR(1000) NULL,
    ADD COLUMN `decision` ENUM('APPROVED', 'DECLINED') NULL,
    ADD COLUMN `decisionNote` VARCHAR(1000) NULL,
    ADD COLUMN `decidedAt` DATETIME(3) NULL,
    ADD COLUMN `decidedById` VARCHAR(191) NULL;

-- 3) Map legacy rows. `decision` is assigned before `status` because MySQL
--    evaluates SET assignments left to right.
UPDATE `funding_applications`
SET
    `decision` = CASE `status`
        WHEN 'APPROVED' THEN 'APPROVED'
        WHEN 'REJECTED' THEN 'DECLINED'
        ELSE `decision`
    END,
    `status` = CASE `status`
        WHEN 'PENDING' THEN 'SUBMITTED'
        WHEN 'APPROVED' THEN 'DECIDED'
        WHEN 'REJECTED' THEN 'DECIDED'
        ELSE `status`
    END,
    `applicationNo` = CONCAT('CVC-FND-', UPPER(SUBSTRING(MD5(`id`), 1, 10))),
    `businessName` = COALESCE(`businessName`, CONCAT('Doanh nghiệp ', `userId`)),
    `disclaimer` = COALESCE(
        `disclaimer`,
        'CVC không phải tổ chức cấp tín dụng. Hồ sơ chỉ được chuyển tới đối tác thẩm định; CVC không cam kết cấp vốn.'
    ),
    `disclaimerAcknowledgedAt` = COALESCE(`disclaimerAcknowledgedAt`, `createdAt`)
WHERE `applicationNo` IS NULL;

-- 4) Narrow the enum and enforce the new required columns.
ALTER TABLE `funding_applications`
    MODIFY COLUMN `status` ENUM('SUBMITTED', 'REVIEWING', 'NEED_MORE_DOCS', 'FORWARDED', 'DECIDED') NOT NULL DEFAULT 'SUBMITTED',
    MODIFY COLUMN `applicationNo` VARCHAR(32) NOT NULL,
    MODIFY COLUMN `businessName` VARCHAR(191) NOT NULL,
    MODIFY COLUMN `disclaimer` TEXT NOT NULL,
    MODIFY COLUMN `disclaimerAcknowledgedAt` DATETIME(3) NOT NULL,
    MODIFY COLUMN `currency` VARCHAR(3) NOT NULL DEFAULT 'CNY';

CREATE UNIQUE INDEX `funding_applications_applicationNo_key` ON `funding_applications`(`applicationNo`);

ALTER TABLE `funding_applications`
    ADD CONSTRAINT `funding_applications_forwardedById_fkey` FOREIGN KEY (`forwardedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT `funding_applications_decidedById_fkey` FOREIGN KEY (`decidedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- 5) Supporting documents.
CREATE TABLE `funding_documents` (
    `id` VARCHAR(191) NOT NULL,
    `applicationId` VARCHAR(191) NOT NULL,
    `fileObjectId` VARCHAR(191) NULL,
    `kind` VARCHAR(32) NOT NULL DEFAULT 'OTHER',
    `name` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `funding_documents_applicationId_idx`(`applicationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- 6) Append-only status history.
CREATE TABLE `funding_application_events` (
    `id` VARCHAR(191) NOT NULL,
    `applicationId` VARCHAR(191) NOT NULL,
    `action` VARCHAR(64) NOT NULL,
    `fromStatus` ENUM('SUBMITTED', 'REVIEWING', 'NEED_MORE_DOCS', 'FORWARDED', 'DECIDED') NULL,
    `toStatus` ENUM('SUBMITTED', 'REVIEWING', 'NEED_MORE_DOCS', 'FORWARDED', 'DECIDED') NULL,
    `note` VARCHAR(1000) NULL,
    `actorId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `funding_application_events_applicationId_createdAt_idx`(`applicationId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `funding_documents`
    ADD CONSTRAINT `funding_documents_applicationId_fkey` FOREIGN KEY (`applicationId`) REFERENCES `funding_applications`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT `funding_documents_fileObjectId_fkey` FOREIGN KEY (`fileObjectId`) REFERENCES `files`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `funding_application_events`
    ADD CONSTRAINT `funding_application_events_applicationId_fkey` FOREIGN KEY (`applicationId`) REFERENCES `funding_applications`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT `funding_application_events_actorId_fkey` FOREIGN KEY (`actorId`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
