-- P4.51 — trade showroom booking + capacity.
--
-- `showroom_visits` existed as P3.10 scaffolding tied to a CRM contact. P4.51
-- makes the contact optional (a buyer/supplier can book directly), adds the
-- booker, party size, purpose, slot marker and admin action fields.
--
-- `slotStart` is backfilled from `scheduledAt` for any legacy row before it is
-- made NOT NULL. Capacity is summed per slot/store in the service inside a
-- serializable transaction, so a full slot cannot be overbooked.

DROP INDEX `showroom_visits_scheduledAt_idx` ON `showroom_visits`;

ALTER TABLE `showroom_visits`
    ADD COLUMN `bookerId` VARCHAR(191) NULL,
    ADD COLUMN `cancelReason` VARCHAR(500) NULL,
    ADD COLUMN `cancelledAt` DATETIME(3) NULL,
    ADD COLUMN `cancelledById` VARCHAR(191) NULL,
    ADD COLUMN `confirmedAt` DATETIME(3) NULL,
    ADD COLUMN `confirmedById` VARCHAR(191) NULL,
    ADD COLUMN `partySize` INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN `purpose` VARCHAR(500) NULL,
    ADD COLUMN `reminderSentAt` DATETIME(3) NULL,
    ADD COLUMN `rescheduledAt` DATETIME(3) NULL,
    ADD COLUMN `rescheduledFrom` DATETIME(3) NULL,
    ADD COLUMN `slotStart` DATETIME(3) NULL,
    MODIFY `contactId` VARCHAR(191) NULL;

UPDATE `showroom_visits` SET `slotStart` = `scheduledAt` WHERE `slotStart` IS NULL;

ALTER TABLE `showroom_visits` MODIFY `slotStart` DATETIME(3) NOT NULL;

CREATE INDEX `showroom_visits_bookerId_scheduledAt_idx` ON `showroom_visits`(`bookerId`, `scheduledAt`);
CREATE INDEX `showroom_visits_storeId_slotStart_status_idx` ON `showroom_visits`(`storeId`, `slotStart`, `status`);
CREATE INDEX `showroom_visits_slotStart_status_idx` ON `showroom_visits`(`slotStart`, `status`);

ALTER TABLE `showroom_visits` ADD CONSTRAINT `showroom_visits_bookerId_fkey` FOREIGN KEY (`bookerId`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `showroom_visits` ADD CONSTRAINT `showroom_visits_confirmedById_fkey` FOREIGN KEY (`confirmedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `showroom_visits` ADD CONSTRAINT `showroom_visits_cancelledById_fkey` FOREIGN KEY (`cancelledById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- P4.52 — support channel between users and CVC (separate from Deal Room).
CREATE TABLE `support_tickets` (
    `id` VARCHAR(191) NOT NULL,
    `ticketNo` VARCHAR(32) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `subject` VARCHAR(200) NOT NULL,
    `category` VARCHAR(32) NOT NULL DEFAULT 'OTHER',
    `status` ENUM('OPEN', 'PENDING', 'RESOLVED') NOT NULL DEFAULT 'OPEN',
    `priority` ENUM('LOW', 'NORMAL', 'HIGH', 'URGENT') NOT NULL DEFAULT 'NORMAL',
    `assignedToId` VARCHAR(191) NULL,
    `lastMessageAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `resolvedAt` DATETIME(3) NULL,
    `resolvedById` VARCHAR(191) NULL,
    `resolutionNote` VARCHAR(1000) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `support_tickets_ticketNo_key`(`ticketNo`),
    INDEX `support_tickets_userId_status_lastMessageAt_idx`(`userId`, `status`, `lastMessageAt`),
    INDEX `support_tickets_assignedToId_status_idx`(`assignedToId`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `support_messages` (
    `id` VARCHAR(191) NOT NULL,
    `ticketId` VARCHAR(191) NOT NULL,
    `authorId` VARCHAR(191) NULL,
    `fromStaff` BOOLEAN NOT NULL DEFAULT false,
    `internal` BOOLEAN NOT NULL DEFAULT false,
    `body` TEXT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `support_messages_ticketId_createdAt_idx`(`ticketId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `support_ticket_events` (
    `id` VARCHAR(191) NOT NULL,
    `ticketId` VARCHAR(191) NOT NULL,
    `action` VARCHAR(64) NOT NULL,
    `fromStatus` VARCHAR(32) NULL,
    `toStatus` VARCHAR(32) NULL,
    `note` VARCHAR(1000) NULL,
    `actorId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `support_ticket_events_ticketId_createdAt_idx`(`ticketId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `support_tickets` ADD CONSTRAINT `support_tickets_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `support_tickets` ADD CONSTRAINT `support_tickets_assignedToId_fkey` FOREIGN KEY (`assignedToId`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `support_tickets` ADD CONSTRAINT `support_tickets_resolvedById_fkey` FOREIGN KEY (`resolvedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `support_messages` ADD CONSTRAINT `support_messages_ticketId_fkey` FOREIGN KEY (`ticketId`) REFERENCES `support_tickets`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `support_messages` ADD CONSTRAINT `support_messages_authorId_fkey` FOREIGN KEY (`authorId`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `support_ticket_events` ADD CONSTRAINT `support_ticket_events_ticketId_fkey` FOREIGN KEY (`ticketId`) REFERENCES `support_tickets`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `support_ticket_events` ADD CONSTRAINT `support_ticket_events_actorId_fkey` FOREIGN KEY (`actorId`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- P4.50 follow-up: the schema declares a lookup index on applicationNo in
-- addition to the unique key. Add it so the database matches the datamodel.
CREATE INDEX `funding_applications_applicationNo_idx` ON `funding_applications`(`applicationNo`);
