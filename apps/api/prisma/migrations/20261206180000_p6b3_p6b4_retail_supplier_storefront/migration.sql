-- P6B.3 & P6B.4 + G10: additive schema for settlement dispute evidence,
-- bank account re-verification on change, supplier legal/bank profile, and
-- supplier storefront ("Gian hàng của tôi").

ALTER TABLE `bank_accounts`
  ADD COLUMN `verificationStatus` VARCHAR(16) NOT NULL DEFAULT 'VERIFIED',
  ADD COLUMN `verifiedAt` DATETIME(3) NULL,
  ADD COLUMN `verifiedById` VARCHAR(64) NULL;

ALTER TABLE `settlements`
  ADD COLUMN `disputeEvidence` JSON NULL;

ALTER TABLE `suppliers`
  ADD COLUMN `taxId` VARCHAR(64) NULL,
  ADD COLUMN `businessRegNo` VARCHAR(64) NULL,
  ADD COLUMN `representativeName` VARCHAR(191) NULL,
  ADD COLUMN `bankName` VARCHAR(100) NULL,
  ADD COLUMN `bankHolderName` VARCHAR(191) NULL,
  ADD COLUMN `bankAccountNoEnc` VARCHAR(255) NULL,
  ADD COLUMN `bankAccountNoLast4` VARCHAR(4) NULL,
  ADD COLUMN `bankCurrency` VARCHAR(3) NOT NULL DEFAULT 'CNY',
  ADD COLUMN `bankVerificationStatus` VARCHAR(16) NOT NULL DEFAULT 'NONE',
  ADD COLUMN `bankVerifiedAt` DATETIME(3) NULL;

ALTER TABLE `supplier_products`
  ADD COLUMN `storeVisible` BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE `supplier_stores` (
  `id` VARCHAR(191) NOT NULL,
  `supplierId` VARCHAR(191) NOT NULL,
  `slug` VARCHAR(120) NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `tagline` VARCHAR(300) NULL,
  `description` TEXT NULL,
  `logoFileId` VARCHAR(191) NULL,
  `bannerFileId` VARCHAR(191) NULL,
  `province` VARCHAR(100) NULL,
  `country` VARCHAR(2) NOT NULL DEFAULT 'CN',
  `establishedYear` INTEGER NULL,
  `factoryScale` VARCHAR(191) NULL,
  `moqSummary` VARCHAR(191) NULL,
  `leadTimeSummary` VARCHAR(191) NULL,
  `status` ENUM('DRAFT', 'PENDING_REVIEW', 'APPROVED', 'REJECTED', 'SUSPENDED') NOT NULL DEFAULT 'DRAFT',
  `draftData` JSON NULL,
  `submittedAt` DATETIME(3) NULL,
  `approvedAt` DATETIME(3) NULL,
  `approvedById` VARCHAR(64) NULL,
  `rejectedAt` DATETIME(3) NULL,
  `rejectionReason` VARCHAR(500) NULL,
  `verifiedBadge` BOOLEAN NOT NULL DEFAULT false,
  `viewCount` INTEGER NOT NULL DEFAULT 0,
  `rfqCount` INTEGER NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,

  UNIQUE INDEX `supplier_stores_supplierId_key`(`supplierId`),
  UNIQUE INDEX `supplier_stores_slug_key`(`slug`),
  INDEX `supplier_stores_status_idx`(`status`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `supplier_store_media` (
  `id` VARCHAR(191) NOT NULL,
  `storeId` VARCHAR(191) NOT NULL,
  `type` ENUM('GALLERY', 'CERTIFICATE', 'VIDEO') NOT NULL DEFAULT 'GALLERY',
  `fileObjectId` VARCHAR(191) NULL,
  `videoUrl` VARCHAR(500) NULL,
  `caption` VARCHAR(300) NULL,
  `sortOrder` INTEGER NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,

  INDEX `supplier_store_media_storeId_sortOrder_idx`(`storeId`, `sortOrder`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `supplier_stores`
  ADD CONSTRAINT `supplier_stores_supplierId_fkey`
    FOREIGN KEY (`supplierId`) REFERENCES `suppliers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `supplier_stores_logoFileId_fkey`
    FOREIGN KEY (`logoFileId`) REFERENCES `files`(`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT `supplier_stores_bannerFileId_fkey`
    FOREIGN KEY (`bannerFileId`) REFERENCES `files`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `supplier_store_media`
  ADD CONSTRAINT `supplier_store_media_storeId_fkey`
    FOREIGN KEY (`storeId`) REFERENCES `supplier_stores`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `supplier_store_media_fileObjectId_fkey`
    FOREIGN KEY (`fileObjectId`) REFERENCES `files`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
