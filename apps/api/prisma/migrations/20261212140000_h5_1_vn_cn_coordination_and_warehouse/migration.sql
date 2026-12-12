-- H5.1 — VN <-> CN 48h Sourcing Coordination & Reusable Supplier/Quote Warehouse.
-- Additive only: introduces internal intake, CN sourcing tasks, clarifications,
-- warehouse supplier/product/time-series quote tables, and buyer option proposals.

-- CreateTable
CREATE TABLE `sourcing_staff_profiles` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `sourcingRole` ENUM('VN_INTAKE', 'VN_INTAKE_LEAD', 'CN_SOURCING', 'CN_SOURCING_LEAD') NOT NULL,
    `cnTeamCodes` JSON NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `sourcing_staff_profiles_userId_key`(`userId`),
    INDEX `sourcing_staff_profiles_sourcingRole_isActive_idx`(`sourcingRole`, `isActive`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sourcing_intake_sheets` (
    `id` VARCHAR(191) NOT NULL,
    `requestId` VARCHAR(191) NOT NULL,
    `status` ENUM('NEW', 'IN_REVIEW', 'WAITING_CUSTOMER_INFO', 'READY_FOR_CN', 'SENT_TO_CN', 'CN_ACCEPTED', 'CN_QUOTED', 'PROPOSALS_PUBLISHED', 'DEAL_ROOM_OPENED') NOT NULL DEFAULT 'NEW',
    `claimedByVnUserId` VARCHAR(191) NULL,
    `claimedAt` DATETIME(3) NULL,
    `slaDueAt` DATETIME(3) NOT NULL,
    `slaPausedAt` DATETIME(3) NULL,
    `slaPausedTotalMs` INTEGER NOT NULL DEFAULT 0,
    `slaBreached` BOOLEAN NOT NULL DEFAULT false,
    `normalizedProductNameVi` VARCHAR(200) NULL,
    `normalizedProductNameZh` VARCHAR(200) NULL,
    `confirmedCategoryId` VARCHAR(191) NULL,
    `targetCnTeamCode` VARCHAR(8) NULL,
    `normalizedSpecs` JSON NULL,
    `normalizedQuantity` INTEGER NULL,
    `normalizedUnit` VARCHAR(32) NULL,
    `internalNotesForCn` TEXT NULL,
    `checklistState` JSON NULL,
    `dispatchedToCnAt` DATETIME(3) NULL,
    `proposalsPublishedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `sourcing_intake_sheets_requestId_key`(`requestId`),
    INDEX `sourcing_intake_sheets_status_slaDueAt_idx`(`status`, `slaDueAt`),
    INDEX `sourcing_intake_sheets_claimedByVnUserId_status_idx`(`claimedByVnUserId`, `status`),
    INDEX `sourcing_intake_sheets_targetCnTeamCode_status_idx`(`targetCnTeamCode`, `status`),
    INDEX `sourcing_intake_sheets_slaBreached_status_idx`(`slaBreached`, `status`),
    INDEX `sourcing_intake_sheets_confirmedCategoryId_idx`(`confirmedCategoryId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sourcing_customer_contact_logs` (
    `id` VARCHAR(191) NOT NULL,
    `intakeSheetId` VARCHAR(191) NOT NULL,
    `channel` ENUM('PHONE', 'ZALO', 'EMAIL', 'WEB_CHAT') NOT NULL,
    `staffUserId` VARCHAR(191) NOT NULL,
    `contactedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `summary` TEXT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `sourcing_customer_contact_logs_intakeSheetId_contactedAt_idx`(`intakeSheetId`, `contactedAt`),
    INDEX `sourcing_customer_contact_logs_staffUserId_idx`(`staffUserId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `cn_sourcing_tasks` (
    `id` VARCHAR(191) NOT NULL,
    `intakeSheetId` VARCHAR(191) NOT NULL,
    `requestId` VARCHAR(191) NOT NULL,
    `teamCode` VARCHAR(8) NOT NULL,
    `taskKind` ENUM('FULL_SOURCING', 'REQUOTE_FAST_TRACK') NOT NULL DEFAULT 'FULL_SOURCING',
    `dispatchedByVnUserId` VARCHAR(191) NULL,
    `dispatchedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `acceptedByCnUserId` VARCHAR(191) NULL,
    `acceptedAt` DATETIME(3) NULL,
    `sourcingChannelsUsed` JSON NULL,
    `cnResultNotes` TEXT NULL,
    `completedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `cn_sourcing_tasks_teamCode_acceptedAt_completedAt_idx`(`teamCode`, `acceptedAt`, `completedAt`),
    INDEX `cn_sourcing_tasks_intakeSheetId_idx`(`intakeSheetId`),
    INDEX `cn_sourcing_tasks_requestId_idx`(`requestId`),
    INDEX `cn_sourcing_tasks_acceptedByCnUserId_idx`(`acceptedByCnUserId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `cn_sourcing_clarifications` (
    `id` VARCHAR(191) NOT NULL,
    `cnTaskId` VARCHAR(191) NOT NULL,
    `authorUserId` VARCHAR(191) NOT NULL,
    `authorSide` ENUM('VN', 'CN') NOT NULL,
    `message` TEXT NOT NULL,
    `replyToId` VARCHAR(191) NULL,
    `resolvedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `cn_sourcing_clarifications_cnTaskId_createdAt_idx`(`cnTaskId`, `createdAt`),
    INDEX `cn_sourcing_clarifications_authorUserId_idx`(`authorUserId`),
    INDEX `cn_sourcing_clarifications_replyToId_idx`(`replyToId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `warehouse_suppliers` (
    `id` VARCHAR(191) NOT NULL,
    `supplierId` VARCHAR(191) NULL,
    `legalNameZh` VARCHAR(191) NOT NULL,
    `displayNameVi` VARCHAR(191) NULL,
    `unifiedSocialCreditCode` VARCHAR(64) NULL,
    `province` VARCHAR(100) NULL,
    `city` VARCHAR(100) NULL,
    `industrialCluster` VARCHAR(191) NULL,
    `establishedYear` INTEGER NULL,
    `factoryScale` VARCHAR(191) NULL,
    `certificationsSummary` VARCHAR(500) NULL,
    `source1688Url` VARCHAR(500) NULL,
    `websiteUrl` VARCHAR(500) NULL,
    `contactName` VARCHAR(100) NULL,
    `contactPhone` VARCHAR(64) NULL,
    `contactWechat` VARCHAR(100) NULL,
    `businessCardFileId` VARCHAR(191) NULL,
    `businessLicenseFileId` VARCHAR(191) NULL,
    `legalVerificationStatus` ENUM('VERIFIED', 'PENDING', 'FLAGGED') NOT NULL DEFAULT 'PENDING',
    `legalVerifiedById` VARCHAR(191) NULL,
    `legalVerifiedAt` DATETIME(3) NULL,
    `internalNotes` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `warehouse_suppliers_supplierId_key`(`supplierId`),
    UNIQUE INDEX `warehouse_suppliers_unifiedSocialCreditCode_key`(`unifiedSocialCreditCode`),
    INDEX `warehouse_suppliers_legalNameZh_idx`(`legalNameZh`),
    INDEX `warehouse_suppliers_province_industrialCluster_idx`(`province`, `industrialCluster`),
    INDEX `warehouse_suppliers_legalVerificationStatus_idx`(`legalVerificationStatus`),
    INDEX `warehouse_suppliers_businessCardFileId_idx`(`businessCardFileId`),
    INDEX `warehouse_suppliers_businessLicenseFileId_idx`(`businessLicenseFileId`),
    INDEX `warehouse_suppliers_legalVerifiedById_idx`(`legalVerifiedById`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `warehouse_product_specs` (
    `id` VARCHAR(191) NOT NULL,
    `catalogProductId` VARCHAR(191) NULL,
    `categoryId` VARCHAR(191) NULL,
    `nameVi` VARCHAR(200) NOT NULL,
    `nameZh` VARCHAR(200) NULL,
    `canonicalSpecs` JSON NOT NULL,
    `imageFileIds` JSON NULL,
    `searchKeywords` VARCHAR(500) NULL,
    `defaultUnit` VARCHAR(32) NOT NULL DEFAULT 'Cái',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `warehouse_product_specs_categoryId_idx`(`categoryId`),
    INDEX `warehouse_product_specs_catalogProductId_idx`(`catalogProductId`),
    INDEX `warehouse_product_specs_nameVi_idx`(`nameVi`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `warehouse_quote_histories` (
    `id` VARCHAR(191) NOT NULL,
    `warehouseSupplierId` VARCHAR(191) NOT NULL,
    `warehouseProductId` VARCHAR(191) NOT NULL,
    `rfqId` VARCHAR(191) NULL,
    `cnTaskId` VARCHAR(191) NULL,
    `quotedByUserId` VARCHAR(191) NULL,
    `quotedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `quantity` INTEGER NOT NULL,
    `unit` VARCHAR(32) NOT NULL DEFAULT 'Cái',
    `unitPriceCny` DECIMAL(18, 4) NOT NULL,
    `tieredPrices` JSON NULL,
    `moq` INTEGER NOT NULL DEFAULT 1,
    `incoterms` ENUM('EXW', 'FOB', 'CIF', 'DDP') NOT NULL DEFAULT 'EXW',
    `taxIncluded` BOOLEAN NOT NULL DEFAULT false,
    `leadTimeDays` INTEGER NULL,
    `warrantyTerms` VARCHAR(300) NULL,
    `specMatchStatus` ENUM('EXACT_MATCH', 'MINOR_DIFF', 'ALTERNATIVE') NOT NULL DEFAULT 'EXACT_MATCH',
    `specDiffNotes` TEXT NULL,
    `quoteAttachmentFileIds` JSON NULL,
    `exchangeRateVnd` DECIMAL(18, 2) NULL,
    `sourceNote` VARCHAR(300) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `warehouse_quote_histories_warehouseSupplierId_warehouseProd_idx`(`warehouseSupplierId`, `warehouseProductId`, `quotedAt`),
    INDEX `warehouse_quote_histories_warehouseProductId_quotedAt_idx`(`warehouseProductId`, `quotedAt`),
    INDEX `warehouse_quote_histories_rfqId_idx`(`rfqId`),
    INDEX `warehouse_quote_histories_cnTaskId_idx`(`cnTaskId`),
    INDEX `warehouse_quote_histories_quotedByUserId_idx`(`quotedByUserId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sourcing_option_proposals` (
    `id` VARCHAR(191) NOT NULL,
    `requestId` VARCHAR(191) NOT NULL,
    `quoteHistoryId` VARCHAR(191) NULL,
    `warehouseSupplierId` VARCHAR(191) NULL,
    `optionCode` VARCHAR(32) NOT NULL,
    `optionLabel` VARCHAR(120) NOT NULL,
    `displayUnitPriceCny` DECIMAL(18, 4) NULL,
    `displayUnitPriceVnd` DECIMAL(18, 2) NOT NULL,
    `displayCurrency` VARCHAR(3) NOT NULL DEFAULT 'VND',
    `exchangeRateUsed` DECIMAL(18, 2) NULL,
    `moq` INTEGER NOT NULL DEFAULT 1,
    `incoterms` ENUM('EXW', 'FOB', 'CIF', 'DDP') NOT NULL DEFAULT 'EXW',
    `taxIncluded` BOOLEAN NOT NULL DEFAULT false,
    `leadTimeDays` INTEGER NULL,
    `warrantyTerms` VARCHAR(300) NULL,
    `deliveryConditions` VARCHAR(500) NULL,
    `specMatchStatus` ENUM('EXACT_MATCH', 'MINOR_DIFF', 'ALTERNATIVE') NOT NULL DEFAULT 'EXACT_MATCH',
    `specComparisonRows` JSON NULL,
    `anonymizedSupplierSummary` JSON NOT NULL,
    `mediaFileIds` JSON NULL,
    `cvcAdvisorNotes` TEXT NULL,
    `status` ENUM('DRAFT', 'PUBLISHED', 'SELECTED', 'SUPERSEDED') NOT NULL DEFAULT 'DRAFT',
    `publishedByUserId` VARCHAR(191) NULL,
    `publishedAt` DATETIME(3) NULL,
    `selectedAt` DATETIME(3) NULL,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `sourcing_option_proposals_requestId_optionCode_key`(`requestId`, `optionCode`),
    INDEX `sourcing_option_proposals_requestId_status_sortOrder_idx`(`requestId`, `status`, `sortOrder`),
    INDEX `sourcing_option_proposals_quoteHistoryId_idx`(`quoteHistoryId`),
    INDEX `sourcing_option_proposals_warehouseSupplierId_idx`(`warehouseSupplierId`),
    INDEX `sourcing_option_proposals_publishedByUserId_idx`(`publishedByUserId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `sourcing_staff_profiles` ADD CONSTRAINT `sourcing_staff_profiles_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_intake_sheets` ADD CONSTRAINT `sourcing_intake_sheets_requestId_fkey` FOREIGN KEY (`requestId`) REFERENCES `sourcing_requests`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_intake_sheets` ADD CONSTRAINT `sourcing_intake_sheets_claimedByVnUserId_fkey` FOREIGN KEY (`claimedByVnUserId`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_intake_sheets` ADD CONSTRAINT `sourcing_intake_sheets_confirmedCategoryId_fkey` FOREIGN KEY (`confirmedCategoryId`) REFERENCES `categories`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_customer_contact_logs` ADD CONSTRAINT `sourcing_customer_contact_logs_intakeSheetId_fkey` FOREIGN KEY (`intakeSheetId`) REFERENCES `sourcing_intake_sheets`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_customer_contact_logs` ADD CONSTRAINT `sourcing_customer_contact_logs_staffUserId_fkey` FOREIGN KEY (`staffUserId`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `cn_sourcing_tasks` ADD CONSTRAINT `cn_sourcing_tasks_intakeSheetId_fkey` FOREIGN KEY (`intakeSheetId`) REFERENCES `sourcing_intake_sheets`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `cn_sourcing_tasks` ADD CONSTRAINT `cn_sourcing_tasks_requestId_fkey` FOREIGN KEY (`requestId`) REFERENCES `sourcing_requests`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `cn_sourcing_tasks` ADD CONSTRAINT `cn_sourcing_tasks_dispatchedByVnUserId_fkey` FOREIGN KEY (`dispatchedByVnUserId`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `cn_sourcing_tasks` ADD CONSTRAINT `cn_sourcing_tasks_acceptedByCnUserId_fkey` FOREIGN KEY (`acceptedByCnUserId`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `cn_sourcing_clarifications` ADD CONSTRAINT `cn_sourcing_clarifications_cnTaskId_fkey` FOREIGN KEY (`cnTaskId`) REFERENCES `cn_sourcing_tasks`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `cn_sourcing_clarifications` ADD CONSTRAINT `cn_sourcing_clarifications_authorUserId_fkey` FOREIGN KEY (`authorUserId`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `cn_sourcing_clarifications` ADD CONSTRAINT `cn_sourcing_clarifications_replyToId_fkey` FOREIGN KEY (`replyToId`) REFERENCES `cn_sourcing_clarifications`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `warehouse_suppliers` ADD CONSTRAINT `warehouse_suppliers_supplierId_fkey` FOREIGN KEY (`supplierId`) REFERENCES `suppliers`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `warehouse_suppliers` ADD CONSTRAINT `warehouse_suppliers_businessCardFileId_fkey` FOREIGN KEY (`businessCardFileId`) REFERENCES `files`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `warehouse_suppliers` ADD CONSTRAINT `warehouse_suppliers_businessLicenseFileId_fkey` FOREIGN KEY (`businessLicenseFileId`) REFERENCES `files`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `warehouse_suppliers` ADD CONSTRAINT `warehouse_suppliers_legalVerifiedById_fkey` FOREIGN KEY (`legalVerifiedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `warehouse_product_specs` ADD CONSTRAINT `warehouse_product_specs_catalogProductId_fkey` FOREIGN KEY (`catalogProductId`) REFERENCES `products`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `warehouse_product_specs` ADD CONSTRAINT `warehouse_product_specs_categoryId_fkey` FOREIGN KEY (`categoryId`) REFERENCES `categories`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `warehouse_quote_histories` ADD CONSTRAINT `warehouse_quote_histories_warehouseSupplierId_fkey` FOREIGN KEY (`warehouseSupplierId`) REFERENCES `warehouse_suppliers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `warehouse_quote_histories` ADD CONSTRAINT `warehouse_quote_histories_warehouseProductId_fkey` FOREIGN KEY (`warehouseProductId`) REFERENCES `warehouse_product_specs`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `warehouse_quote_histories` ADD CONSTRAINT `warehouse_quote_histories_rfqId_fkey` FOREIGN KEY (`rfqId`) REFERENCES `sourcing_requests`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `warehouse_quote_histories` ADD CONSTRAINT `warehouse_quote_histories_cnTaskId_fkey` FOREIGN KEY (`cnTaskId`) REFERENCES `cn_sourcing_tasks`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `warehouse_quote_histories` ADD CONSTRAINT `warehouse_quote_histories_quotedByUserId_fkey` FOREIGN KEY (`quotedByUserId`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_option_proposals` ADD CONSTRAINT `sourcing_option_proposals_requestId_fkey` FOREIGN KEY (`requestId`) REFERENCES `sourcing_requests`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_option_proposals` ADD CONSTRAINT `sourcing_option_proposals_quoteHistoryId_fkey` FOREIGN KEY (`quoteHistoryId`) REFERENCES `warehouse_quote_histories`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_option_proposals` ADD CONSTRAINT `sourcing_option_proposals_warehouseSupplierId_fkey` FOREIGN KEY (`warehouseSupplierId`) REFERENCES `warehouse_suppliers`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_option_proposals` ADD CONSTRAINT `sourcing_option_proposals_publishedByUserId_fkey` FOREIGN KEY (`publishedByUserId`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
