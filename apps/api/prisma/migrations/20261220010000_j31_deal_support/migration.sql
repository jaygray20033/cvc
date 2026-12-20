-- AlterTable
ALTER TABLE `deal_rooms` ADD COLUMN `supportOwnerId` VARCHAR(191) NULL;

-- CreateTable
CREATE TABLE `deal_support_calls` (
    `id` VARCHAR(191) NOT NULL,
    `roomId` VARCHAR(191) NOT NULL,
    `openRoomId` VARCHAR(191) NULL,
    `requestKey` VARCHAR(36) NOT NULL,
    `requestedBy` VARCHAR(191) NOT NULL,
    `assignedToId` VARCHAR(191) NULL,
    `assignedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `escalatedAt` DATETIME(3) NULL,
    `joinedAt` DATETIME(3) NULL,
    `endedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `deal_support_calls_openRoomId_key`(`openRoomId`),
    INDEX `deal_support_calls_endedAt_escalatedAt_assignedAt_idx`(`endedAt`, `escalatedAt`, `assignedAt`),
    UNIQUE INDEX `deal_support_calls_roomId_requestKey_key`(`roomId`, `requestKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `deal_support_events` (
    `id` VARCHAR(191) NOT NULL,
    `callId` VARCHAR(191) NOT NULL,
    `action` VARCHAR(24) NOT NULL,
    `actorId` VARCHAR(191) NULL,
    `assignedToId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `deal_support_events_callId_createdAt_idx`(`callId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `deal_support_calls` ADD CONSTRAINT `deal_support_calls_roomId_fkey` FOREIGN KEY (`roomId`) REFERENCES `deal_rooms`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `deal_support_events` ADD CONSTRAINT `deal_support_events_callId_fkey` FOREIGN KEY (`callId`) REFERENCES `deal_support_calls`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
