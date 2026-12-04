-- P5.18 / P5.19:
-- 1. Remove unused `sms`, `zns`, `push` columns from `notification_preferences` (in-app + email only).
-- 2. Add `email_delivery_logs` for queued SMTP Gmail delivery tracking, daily quota deferral, and admin failed-email inspection/retry (never stores OTP/token bodies).

ALTER TABLE `notification_preferences`
    DROP COLUMN `sms`,
    DROP COLUMN `zns`,
    DROP COLUMN `push`;

CREATE TABLE `email_delivery_logs` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(64) NULL,
    `toEmail` VARCHAR(191) NOT NULL,
    `subject` VARCHAR(255) NOT NULL,
    `event` VARCHAR(64) NULL,
    `category` ENUM('OTP', 'SECURITY', 'MANDATORY', 'OPTIONAL') NOT NULL DEFAULT 'OPTIONAL',
    `mandatory` BOOLEAN NOT NULL DEFAULT false,
    `sensitive` BOOLEAN NOT NULL DEFAULT false,
    `status` ENUM('QUEUED', 'DEFERRED', 'SENT', 'FAILED') NOT NULL DEFAULT 'QUEUED',
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `lastError` VARCHAR(500) NULL,
    `messageId` VARCHAR(191) NULL,
    `jobId` VARCHAR(100) NULL,
    `bodyHtml` MEDIUMTEXT NULL,
    `bodyText` TEXT NULL,
    `scheduledFor` DATETIME(3) NULL,
    `sentAt` DATETIME(3) NULL,
    `failedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `email_delivery_logs_status_createdAt_idx`(`status`, `createdAt`),
    INDEX `email_delivery_logs_toEmail_createdAt_idx`(`toEmail`, `createdAt`),
    INDEX `email_delivery_logs_category_status_idx`(`category`, `status`),
    INDEX `email_delivery_logs_sentAt_idx`(`sentAt`),
    CONSTRAINT `cvc_chk_email_logs_no_sensitive_body` CHECK (
        `sensitive` = false OR (`bodyHtml` IS NULL AND `bodyText` IS NULL)
    ),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
