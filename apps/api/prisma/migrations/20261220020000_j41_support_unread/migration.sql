-- No read receipts existed for historical support replies. Avoid retroactive badges.
ALTER TABLE `support_messages`
    ADD COLUMN `ownerUnread` BOOLEAN NOT NULL DEFAULT false,
    ADD INDEX `support_messages_ticketId_ownerUnread_idx` (`ticketId`, `ownerUnread`);
