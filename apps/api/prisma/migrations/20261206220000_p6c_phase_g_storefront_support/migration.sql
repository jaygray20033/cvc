-- Phase 6C (F62 support attachments) + Phase G (G2-G8 supplier storefront full model)

-- 1. SupplierProduct listingStatus & rejectionReason (G2)
ALTER TABLE `supplier_products`
  ADD COLUMN `listingStatus` ENUM('DRAFT', 'PENDING', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'PENDING' AFTER `leadTimeDays`,
  ADD COLUMN `rejectionReason` VARCHAR(500) NULL AFTER `listingStatus`,
  ADD INDEX `supplier_products_listingStatus_idx` (`listingStatus`);

UPDATE `supplier_products`
SET `listingStatus` = 'APPROVED'
WHERE `approvedAt` IS NOT NULL;

-- 2. SupplierStore live/draft separation, terms consent & sponsorship (G2, G7, G8)
ALTER TABLE `supplier_stores`
  ADD COLUMN `industrySummary` VARCHAR(300) NULL AFTER `factoryScale`,
  ADD COLUMN `certificatesSummary` VARCHAR(500) NULL AFTER `industrySummary`,
  ADD COLUMN `draftStatus` VARCHAR(32) NOT NULL DEFAULT 'NONE' AFTER `status`,
  ADD COLUMN `publishedAt` DATETIME(3) NULL AFTER `approvedAt`,
  ADD COLUMN `termsVersion` VARCHAR(32) NULL AFTER `verifiedBadge`,
  ADD COLUMN `termsAcceptedAt` DATETIME(3) NULL AFTER `termsVersion`,
  ADD COLUMN `isSponsored` BOOLEAN NOT NULL DEFAULT false AFTER `termsAcceptedAt`,
  ADD COLUMN `sponsoredLabel` VARCHAR(100) NULL AFTER `isSponsored`,
  ADD COLUMN `sponsoredOrder` INTEGER NOT NULL DEFAULT 0 AFTER `sponsoredLabel`,
  ADD COLUMN `sponsoredStartsAt` DATETIME(3) NULL AFTER `sponsoredOrder`,
  ADD COLUMN `sponsoredEndsAt` DATETIME(3) NULL AFTER `sponsoredStartsAt`,
  ADD INDEX `supplier_stores_draftStatus_idx` (`draftStatus`),
  ADD INDEX `supplier_stores_isSponsored_sponsoredOrder_idx` (`isSponsored`, `sponsoredOrder`);

UPDATE `supplier_stores`
SET `publishedAt` = COALESCE(`approvedAt`, `createdAt`)
WHERE `status` = 'APPROVED' AND `publishedAt` IS NULL;

-- 3. SupplierStoreMedia approvalStatus (G2)
ALTER TABLE `supplier_store_media`
  ADD COLUMN `approvalStatus` ENUM('DRAFT', 'PENDING', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'APPROVED' AFTER `sortOrder`;

-- 4. SupplierStoreReview immutable moderation history (G2, G4)
CREATE TABLE `supplier_store_reviews` (
  `id` VARCHAR(191) NOT NULL,
  `storeId` VARCHAR(191) NOT NULL,
  `reviewerId` VARCHAR(64) NOT NULL,
  `decision` VARCHAR(32) NOT NULL,
  `reason` VARCHAR(500) NULL,
  `checklist` JSON NULL,
  `diffSnapshot` JSON NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `supplier_store_reviews_storeId_createdAt_idx` (`storeId`, `createdAt`),
  PRIMARY KEY (`id`),
  CONSTRAINT `supplier_store_reviews_storeId_fkey`
    FOREIGN KEY (`storeId`) REFERENCES `supplier_stores`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- 5. SupplierStoreReport user violation reports (G7)
CREATE TABLE `supplier_store_reports` (
  `id` VARCHAR(191) NOT NULL,
  `storeId` VARCHAR(191) NOT NULL,
  `reporterId` VARCHAR(64) NULL,
  `reason` VARCHAR(100) NOT NULL,
  `details` VARCHAR(1000) NULL,
  `status` VARCHAR(24) NOT NULL DEFAULT 'OPEN',
  `resolutionAction` VARCHAR(32) NULL,
  `resolutionNote` VARCHAR(500) NULL,
  `resolvedById` VARCHAR(64) NULL,
  `resolvedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  INDEX `supplier_store_reports_status_createdAt_idx` (`status`, `createdAt`),
  INDEX `supplier_store_reports_storeId_idx` (`storeId`),
  PRIMARY KEY (`id`),
  CONSTRAINT `supplier_store_reports_storeId_fkey`
    FOREIGN KEY (`storeId`) REFERENCES `supplier_stores`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- 6. PartnerBanner optional storefront link (G8)
ALTER TABLE `partner_banners`
  ADD COLUMN `storeId` VARCHAR(191) NULL AFTER `logoFileObjectId`,
  ADD INDEX `partner_banners_storeId_idx` (`storeId`),
  ADD CONSTRAINT `partner_banners_storeId_fkey`
    FOREIGN KEY (`storeId`) REFERENCES `supplier_stores`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- 7. SourcingRequest storefront attribution & targeted supplier lock (G6)
ALTER TABLE `sourcing_requests`
  ADD COLUMN `sourceStoreId` VARCHAR(191) NULL AFTER `referenceProductId`,
  ADD COLUMN `isTargeted` BOOLEAN NOT NULL DEFAULT false AFTER `sourceStoreId`,
  ADD COLUMN `targetedSupplierIds` JSON NULL AFTER `isTargeted`,
  ADD INDEX `sourcing_requests_sourceStoreId_idx` (`sourceStoreId`),
  ADD CONSTRAINT `sourcing_requests_sourceStoreId_fkey`
    FOREIGN KEY (`sourceStoreId`) REFERENCES `supplier_stores`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- 8. SupportMessageAttachment (F62 support inbox attachments)
CREATE TABLE `support_message_attachments` (
  `id` VARCHAR(191) NOT NULL,
  `messageId` VARCHAR(191) NOT NULL,
  `fileObjectId` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `support_message_attachments_messageId_fileObjectId_key` (`messageId`, `fileObjectId`),
  INDEX `support_message_attachments_fileObjectId_idx` (`fileObjectId`),
  PRIMARY KEY (`id`),
  CONSTRAINT `support_message_attachments_messageId_fkey`
    FOREIGN KEY (`messageId`) REFERENCES `support_messages`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `support_message_attachments_fileObjectId_fkey`
    FOREIGN KEY (`fileObjectId`) REFERENCES `files`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
