CREATE TABLE `cn_option_drafts` (
  `taskId` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(191) NOT NULL,
  `payload` JSON NOT NULL,
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`taskId`, `userId`),
  INDEX `cn_option_drafts_userId_idx` (`userId`),
  CONSTRAINT `cn_option_drafts_taskId_fkey` FOREIGN KEY (`taskId`) REFERENCES `cn_sourcing_tasks`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `cn_option_drafts_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
