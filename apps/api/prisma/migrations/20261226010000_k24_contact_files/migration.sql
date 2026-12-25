CREATE TABLE `sourcing_contact_files` (
    `id` VARCHAR(191) NOT NULL,
    `logId` VARCHAR(191) NOT NULL,
    `fileObjectId` VARCHAR(191) NOT NULL,
    `addedAt` DATETIME(3) NULL,
    `addedBy` VARCHAR(191) NULL,
    UNIQUE INDEX `sourcing_contact_files_fileObjectId_key`(`fileObjectId`),
    INDEX `sourcing_contact_files_logId_idx`(`logId`),
    PRIMARY KEY (`id`),
    CONSTRAINT `sourcing_contact_files_logId_fkey` FOREIGN KEY (`logId`) REFERENCES `sourcing_customer_contact_logs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT `sourcing_contact_files_fileObjectId_fkey` FOREIGN KEY (`fileObjectId`) REFERENCES `files`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
