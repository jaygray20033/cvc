-- CreateTable
CREATE TABLE `sourcing_lifecycles` (
    `requestId` VARCHAR(191) NOT NULL,
    `revision` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `boardVersion` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `selectedRevisionId` VARCHAR(40) NULL,
    `selectedAt` DATETIME(3) NULL,
    `selectedById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `sourcing_lifecycles_requestId_selectedRevisionId_key`(`requestId`, `selectedRevisionId`),
    PRIMARY KEY (`requestId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sourcing_flow_options` (
    `requestId` VARCHAR(191) NOT NULL,
    `id` VARCHAR(40) NOT NULL,
    `taskId` VARCHAR(191) NOT NULL,
    `modelCode` VARCHAR(120) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `sourcing_flow_options_requestId_taskId_idx`(`requestId`, `taskId`),
    PRIMARY KEY (`requestId`, `id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sourcing_revisions` (
    `requestId` VARCHAR(191) NOT NULL,
    `id` VARCHAR(40) NOT NULL,
    `kind` ENUM('ORIGINAL', 'VN_DRAFT', 'VN_DISPATCH', 'CN_DRAFT', 'CN_HANDOFF', 'SALES_DRAFT', 'PUBLICATION') NOT NULL,
    `streamKey` VARCHAR(40) NOT NULL,
    `optionId` VARCHAR(40) NULL,
    `version` INTEGER UNSIGNED NOT NULL,
    `previousVersion` INTEGER UNSIGNED NULL,
    `sourceId` VARCHAR(40) NULL,
    `authorId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `approvedAt` DATETIME(3) NULL,
    `approvedById` VARCHAR(191) NULL,
    `taskId` VARCHAR(191) NULL,
    `reason` TEXT NULL,
    `fields` JSON NOT NULL,
    `quoteId` VARCHAR(191) NULL,
    `proposalId` VARCHAR(191) NULL,
    `priceCny` DECIMAL(18, 4) NULL,
    `exchangeRateVnd` DECIMAL(18, 2) NULL,
    `unitPriceVnd` DECIMAL(18, 2) NULL,

    INDEX `sourcing_revision_previous`(`requestId`, `kind`, `streamKey`, `previousVersion`),
    INDEX `sourcing_revisions_requestId_taskId_idx`(`requestId`, `taskId`),
    INDEX `sourcing_revisions_requestId_quoteId_idx`(`requestId`, `quoteId`),
    INDEX `sourcing_revisions_requestId_proposalId_idx`(`requestId`, `proposalId`),
    UNIQUE INDEX `sourcing_revision_number`(`requestId`, `kind`, `streamKey`, `version`),
    PRIMARY KEY (`requestId`, `id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sourcing_revision_checks` (
    `requestId` VARCHAR(191) NOT NULL,
    `revisionId` VARCHAR(40) NOT NULL,
    `item` VARCHAR(64) NOT NULL,
    `confirmed` BOOLEAN NOT NULL DEFAULT false,
    `actorId` VARCHAR(191) NOT NULL,
    `checkedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`requestId`, `revisionId`, `item`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sourcing_messages` (
    `requestId` VARCHAR(191) NOT NULL,
    `id` VARCHAR(40) NOT NULL,
    `speaker` ENUM('BUYER', 'VN', 'CN') NOT NULL,
    `recordedById` VARCHAR(191) NOT NULL,
    `channel` ENUM('PHONE', 'ZALO', 'EMAIL', 'WEB_CHAT') NULL,
    `internal` BOOLEAN NOT NULL DEFAULT true,
    `body` TEXT NOT NULL,
    `occurredAt` DATETIME(3) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `replyToId` VARCHAR(40) NULL,

    INDEX `sourcing_messages_requestId_occurredAt_idx`(`requestId`, `occurredAt`),
    PRIMARY KEY (`requestId`, `id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sourcing_issues` (
    `requestId` VARCHAR(191) NOT NULL,
    `id` VARCHAR(40) NOT NULL,
    `optionId` VARCHAR(40) NULL,
    `field` VARCHAR(100) NOT NULL,
    `questionId` VARCHAR(40) NOT NULL,
    `replyId` VARCHAR(40) NULL,
    `correctedInId` VARCHAR(40) NULL,

    INDEX `sourcing_issues_requestId_optionId_idx`(`requestId`, `optionId`),
    UNIQUE INDEX `sourcing_issues_requestId_questionId_key`(`requestId`, `questionId`),
    UNIQUE INDEX `sourcing_issues_requestId_replyId_key`(`requestId`, `replyId`),
    PRIMARY KEY (`requestId`, `id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sourcing_message_files` (
    `requestId` VARCHAR(191) NOT NULL,
    `messageId` VARCHAR(40) NOT NULL,
    `fileId` VARCHAR(191) NOT NULL,

    PRIMARY KEY (`requestId`, `messageId`, `fileId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sourcing_revision_files` (
    `requestId` VARCHAR(191) NOT NULL,
    `revisionId` VARCHAR(40) NOT NULL,
    `fileId` VARCHAR(191) NOT NULL,
    `sourceMessageId` VARCHAR(40) NULL,
    `purpose` VARCHAR(64) NOT NULL,

    PRIMARY KEY (`requestId`, `revisionId`, `fileId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sourcing_file_reviews` (
    `requestId` VARCHAR(191) NOT NULL,
    `revisionId` VARCHAR(40) NOT NULL,
    `fileId` VARCHAR(191) NOT NULL,
    `target` ENUM('CN', 'VN', 'BUYER') NOT NULL,
    `sequence` INTEGER UNSIGNED NOT NULL,
    `decision` ENUM('PENDING', 'INTERNAL', 'SHARED', 'REVOKED') NOT NULL DEFAULT 'PENDING',
    `actorId` VARCHAR(191) NOT NULL,
    `decidedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `sourcing_file_reviews_fileId_target_idx`(`fileId`, `target`),
    PRIMARY KEY (`requestId`, `revisionId`, `fileId`, `target`, `sequence`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sourcing_batches` (
    `requestId` VARCHAR(191) NOT NULL,
    `id` VARCHAR(40) NOT NULL,
    `target` ENUM('CN', 'VN', 'BUYER') NOT NULL,
    `revision` INTEGER UNSIGNED NOT NULL,
    `boardVersion` INTEGER UNSIGNED NULL,
    `createdById` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `confirmedById` VARCHAR(191) NULL,
    `confirmedAt` DATETIME(3) NULL,

    UNIQUE INDEX `sourcing_batches_requestId_boardVersion_key`(`requestId`, `boardVersion`),
    PRIMARY KEY (`requestId`, `id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sourcing_batch_members` (
    `requestId` VARCHAR(191) NOT NULL,
    `batchId` VARCHAR(40) NOT NULL,
    `position` SMALLINT UNSIGNED NOT NULL,
    `revisionId` VARCHAR(40) NOT NULL,

    UNIQUE INDEX `sourcing_batch_members_requestId_batchId_position_key`(`requestId`, `batchId`, `position`),
    PRIMARY KEY (`requestId`, `batchId`, `revisionId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE UNIQUE INDEX `cn_sourcing_tasks_requestId_id_key` ON `cn_sourcing_tasks`(`requestId`, `id`);

-- CreateIndex
CREATE UNIQUE INDEX `warehouse_quote_histories_rfqId_id_key` ON `warehouse_quote_histories`(`rfqId`, `id`);

-- CreateIndex
CREATE UNIQUE INDEX `sourcing_option_proposals_requestId_id_key` ON `sourcing_option_proposals`(`requestId`, `id`);

-- AddForeignKey
ALTER TABLE `sourcing_lifecycles` ADD CONSTRAINT `sourcing_lifecycles_requestId_fkey` FOREIGN KEY (`requestId`) REFERENCES `sourcing_requests`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_lifecycles` ADD CONSTRAINT `sourcing_lifecycles_requestId_selectedRevisionId_fkey` FOREIGN KEY (`requestId`, `selectedRevisionId`) REFERENCES `sourcing_revisions`(`requestId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `sourcing_lifecycles` ADD CONSTRAINT `sourcing_lifecycles_selectedById_fkey` FOREIGN KEY (`selectedById`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_flow_options` ADD CONSTRAINT `sourcing_flow_options_requestId_fkey` FOREIGN KEY (`requestId`) REFERENCES `sourcing_lifecycles`(`requestId`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_flow_options` ADD CONSTRAINT `sourcing_flow_options_requestId_taskId_fkey` FOREIGN KEY (`requestId`, `taskId`) REFERENCES `cn_sourcing_tasks`(`requestId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `sourcing_revisions` ADD CONSTRAINT `sourcing_revisions_requestId_fkey` FOREIGN KEY (`requestId`) REFERENCES `sourcing_lifecycles`(`requestId`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_revisions` ADD CONSTRAINT `sourcing_revisions_requestId_optionId_fkey` FOREIGN KEY (`requestId`, `optionId`) REFERENCES `sourcing_flow_options`(`requestId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `sourcing_revisions` ADD CONSTRAINT `sourcing_revisions_requestId_kind_streamKey_previousVersion_fkey` FOREIGN KEY (`requestId`, `kind`, `streamKey`, `previousVersion`) REFERENCES `sourcing_revisions`(`requestId`, `kind`, `streamKey`, `version`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `sourcing_revisions` ADD CONSTRAINT `sourcing_revisions_requestId_sourceId_fkey` FOREIGN KEY (`requestId`, `sourceId`) REFERENCES `sourcing_revisions`(`requestId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `sourcing_revisions` ADD CONSTRAINT `sourcing_revisions_authorId_fkey` FOREIGN KEY (`authorId`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_revisions` ADD CONSTRAINT `sourcing_revisions_approvedById_fkey` FOREIGN KEY (`approvedById`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `sourcing_revisions` ADD CONSTRAINT `sourcing_revisions_requestId_taskId_fkey` FOREIGN KEY (`requestId`, `taskId`) REFERENCES `cn_sourcing_tasks`(`requestId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `sourcing_revisions` ADD CONSTRAINT `sourcing_revisions_requestId_quoteId_fkey` FOREIGN KEY (`requestId`, `quoteId`) REFERENCES `warehouse_quote_histories`(`rfqId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `sourcing_revisions` ADD CONSTRAINT `sourcing_revisions_requestId_proposalId_fkey` FOREIGN KEY (`requestId`, `proposalId`) REFERENCES `sourcing_option_proposals`(`requestId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `sourcing_revision_checks` ADD CONSTRAINT `sourcing_revision_checks_requestId_revisionId_fkey` FOREIGN KEY (`requestId`, `revisionId`) REFERENCES `sourcing_revisions`(`requestId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_revision_checks` ADD CONSTRAINT `sourcing_revision_checks_actorId_fkey` FOREIGN KEY (`actorId`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_messages` ADD CONSTRAINT `sourcing_messages_requestId_fkey` FOREIGN KEY (`requestId`) REFERENCES `sourcing_lifecycles`(`requestId`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_messages` ADD CONSTRAINT `sourcing_messages_recordedById_fkey` FOREIGN KEY (`recordedById`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_messages` ADD CONSTRAINT `sourcing_messages_requestId_replyToId_fkey` FOREIGN KEY (`requestId`, `replyToId`) REFERENCES `sourcing_messages`(`requestId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `sourcing_issues` ADD CONSTRAINT `sourcing_issues_requestId_fkey` FOREIGN KEY (`requestId`) REFERENCES `sourcing_lifecycles`(`requestId`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_issues` ADD CONSTRAINT `sourcing_issues_requestId_optionId_fkey` FOREIGN KEY (`requestId`, `optionId`) REFERENCES `sourcing_flow_options`(`requestId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_issues` ADD CONSTRAINT `sourcing_issues_requestId_questionId_fkey` FOREIGN KEY (`requestId`, `questionId`) REFERENCES `sourcing_messages`(`requestId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_issues` ADD CONSTRAINT `sourcing_issues_requestId_replyId_fkey` FOREIGN KEY (`requestId`, `replyId`) REFERENCES `sourcing_messages`(`requestId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_issues` ADD CONSTRAINT `sourcing_issues_requestId_correctedInId_fkey` FOREIGN KEY (`requestId`, `correctedInId`) REFERENCES `sourcing_revisions`(`requestId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_message_files` ADD CONSTRAINT `sourcing_message_files_requestId_messageId_fkey` FOREIGN KEY (`requestId`, `messageId`) REFERENCES `sourcing_messages`(`requestId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_message_files` ADD CONSTRAINT `sourcing_message_files_fileId_fkey` FOREIGN KEY (`fileId`) REFERENCES `files`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_revision_files` ADD CONSTRAINT `sourcing_revision_files_requestId_revisionId_fkey` FOREIGN KEY (`requestId`, `revisionId`) REFERENCES `sourcing_revisions`(`requestId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_revision_files` ADD CONSTRAINT `sourcing_revision_files_fileId_fkey` FOREIGN KEY (`fileId`) REFERENCES `files`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_revision_files` ADD CONSTRAINT `sourcing_revision_files_requestId_sourceMessageId_fileId_fkey` FOREIGN KEY (`requestId`, `sourceMessageId`, `fileId`) REFERENCES `sourcing_message_files`(`requestId`, `messageId`, `fileId`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `sourcing_file_reviews` ADD CONSTRAINT `sourcing_file_reviews_requestId_revisionId_fileId_fkey` FOREIGN KEY (`requestId`, `revisionId`, `fileId`) REFERENCES `sourcing_revision_files`(`requestId`, `revisionId`, `fileId`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_file_reviews` ADD CONSTRAINT `sourcing_file_reviews_actorId_fkey` FOREIGN KEY (`actorId`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_batches` ADD CONSTRAINT `sourcing_batches_requestId_fkey` FOREIGN KEY (`requestId`) REFERENCES `sourcing_lifecycles`(`requestId`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_batches` ADD CONSTRAINT `sourcing_batches_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_batches` ADD CONSTRAINT `sourcing_batches_confirmedById_fkey` FOREIGN KEY (`confirmedById`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_batch_members` ADD CONSTRAINT `sourcing_batch_members_requestId_batchId_fkey` FOREIGN KEY (`requestId`, `batchId`) REFERENCES `sourcing_batches`(`requestId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sourcing_batch_members` ADD CONSTRAINT `sourcing_batch_members_requestId_revisionId_fkey` FOREIGN KEY (`requestId`, `revisionId`) REFERENCES `sourcing_revisions`(`requestId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- A non-null stream key also protects request-level versions from MySQL NULL uniqueness.
ALTER TABLE sourcing_revisions
    ADD CONSTRAINT k12_stream CHECK (
      (kind IN ('ORIGINAL','VN_DRAFT','VN_DISPATCH') AND streamKey = 'REQUEST' AND optionId IS NULL)
      OR (kind IN ('CN_DRAFT','CN_HANDOFF','SALES_DRAFT','PUBLICATION') AND optionId IS NOT NULL AND streamKey = optionId)
    ),
    ADD CONSTRAINT k12_chain CHECK (
      (version = 1 AND previousVersion IS NULL)
      OR (version > 1 AND previousVersion IS NOT NULL AND previousVersion + 1 = version)
    ),
    ADD CONSTRAINT k12_origin CHECK (
      (kind = 'ORIGINAL' AND version = 1 AND sourceId IS NULL)
      OR (kind <> 'ORIGINAL' AND sourceId IS NOT NULL AND sourceId <> id)
    ),
    ADD CONSTRAINT k12_terms CHECK (
      kind <> 'PUBLICATION' OR (proposalId IS NOT NULL AND approvedById IS NOT NULL AND approvedAt IS NOT NULL
      AND priceCny IS NOT NULL AND priceCny > 0 AND exchangeRateVnd IS NOT NULL AND exchangeRateVnd > 0
      AND unitPriceVnd IS NOT NULL AND unitPriceVnd = ROUND(priceCny * exchangeRateVnd, 2))
    ),
    ADD CONSTRAINT k12_quote CHECK (kind <> 'CN_HANDOFF' OR (quoteId IS NOT NULL AND taskId IS NOT NULL));

-- Published and dispatched content is append-only. Corrections create a new revision.
CREATE TRIGGER k12_revision_update BEFORE UPDATE ON sourcing_revisions
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Sourcing revisions are immutable';

CREATE TRIGGER k12_revision_delete BEFORE DELETE ON sourcing_revisions
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Sourcing revisions are immutable';
