-- P4.49 — sales CRM: assignee, pipeline stage, follow-up reminder and RFQ link.
ALTER TABLE `crm_contacts`
    ADD COLUMN `assignedToId` VARCHAR(191) NULL,
    ADD COLUMN `stage` ENUM('NEW', 'CONTACTED', 'QUALIFIED', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST') NOT NULL DEFAULT 'NEW',
    ADD COLUMN `stageUpdatedAt` DATETIME(3) NULL,
    ADD COLUMN `nextFollowUpAt` DATETIME(3) NULL,
    ADD COLUMN `reminderNote` VARCHAR(500) NULL,
    ADD COLUMN `sourcingRequestId` VARCHAR(191) NULL;

CREATE INDEX `crm_contacts_assignedToId_stage_idx` ON `crm_contacts`(`assignedToId`, `stage`);
CREATE INDEX `crm_contacts_nextFollowUpAt_idx` ON `crm_contacts`(`nextFollowUpAt`);

ALTER TABLE `crm_contacts`
    ADD CONSTRAINT `crm_contacts_assignedToId_fkey`
        FOREIGN KEY (`assignedToId`) REFERENCES `users`(`id`)
        ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `crm_contacts`
    ADD CONSTRAINT `crm_contacts_sourcingRequestId_fkey`
        FOREIGN KEY (`sourcingRequestId`) REFERENCES `sourcing_requests`(`id`)
        ON DELETE SET NULL ON UPDATE CASCADE;
