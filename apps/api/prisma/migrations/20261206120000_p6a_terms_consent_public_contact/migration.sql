-- F16 & F17: Legal terms consent proof per version + anonymous public contact support tickets.

ALTER TABLE `users`
    ADD COLUMN `termsVersion` VARCHAR(32) NULL,
    ADD COLUMN `termsAcceptedAt` DATETIME(3) NULL;

ALTER TABLE `support_tickets` DROP FOREIGN KEY `support_tickets_userId_fkey`;

ALTER TABLE `support_tickets`
    MODIFY `userId` VARCHAR(191) NULL,
    ADD COLUMN `guestName` VARCHAR(191) NULL,
    ADD COLUMN `guestEmail` VARCHAR(191) NULL,
    ADD COLUMN `guestPhone` VARCHAR(32) NULL;

ALTER TABLE `support_tickets`
    ADD CONSTRAINT `support_tickets_userId_fkey`
    FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE `terms_consents` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `version` VARCHAR(32) NOT NULL,
    `documentScope` VARCHAR(64) NOT NULL DEFAULT 'ALL',
    `ip` VARCHAR(64) NULL,
    `userAgent` VARCHAR(500) NULL,
    `acceptedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `terms_consents_userId_version_idx`(`userId`, `version`),
    INDEX `terms_consents_version_acceptedAt_idx`(`version`, `acceptedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `terms_consents`
    ADD CONSTRAINT `terms_consents_userId_fkey`
    FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
