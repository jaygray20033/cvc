-- P4.36 — 45-day + 3% return program (D5).
-- return_requests grows from a bare "requested/approved" flag into the full
-- funnel (eligible -> requested -> inspecting -> approved -> refunded) with the
-- money snapshot, the inspection record and the loose payout/ledger links.
-- RETURNED is renamed REFUNDED so the state matches the API wording, and
-- inventory_movements gains RETURN for goods coming back to the CVC warehouse.

UPDATE `return_requests` SET `status` = 'REFUNDED' WHERE `status` = 'RETURNED';

ALTER TABLE `return_requests`
    MODIFY `status` ENUM('ELIGIBLE', 'REQUESTED', 'INSPECTING', 'APPROVED', 'REJECTED', 'REFUNDED', 'CANCELLED') NOT NULL DEFAULT 'REQUESTED',
    ADD COLUMN `userId` VARCHAR(191) NULL,
    ADD COLUMN `source` ENUM('USER', 'SYSTEM') NOT NULL DEFAULT 'USER',
    ADD COLUMN `receivedAt` DATETIME(3) NULL,
    ADD COLUMN `eligibleAt` DATETIME(3) NULL,
    ADD COLUMN `goodsValue` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    ADD COLUMN `bonusAmount` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    ADD COLUMN `refundAmount` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    ADD COLUMN `currency` VARCHAR(3) NOT NULL DEFAULT 'VND',
    ADD COLUMN `inspectedById` VARCHAR(191) NULL,
    ADD COLUMN `inspectedAt` DATETIME(3) NULL,
    ADD COLUMN `inspectionNote` VARCHAR(1000) NULL,
    ADD COLUMN `payoutId` VARCHAR(64) NULL,
    ADD COLUMN `ledgerTransactionId` VARCHAR(64) NULL,
    ADD COLUMN `refundedAt` DATETIME(3) NULL,
    ADD COLUMN `cancelReason` VARCHAR(500) NULL;

CREATE INDEX `return_requests_participationId_status_idx` ON `return_requests`(`participationId`, `status`);
CREATE INDEX `return_requests_status_eligibleAt_idx` ON `return_requests`(`status`, `eligibleAt`);
CREATE INDEX `return_requests_userId_idx` ON `return_requests`(`userId`);

ALTER TABLE `return_requests`
    ADD CONSTRAINT `return_requests_userId_fkey`
    FOREIGN KEY (`userId`) REFERENCES `users`(`id`)
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `return_requests`
    ADD CONSTRAINT `return_requests_inspectedById_fkey`
    FOREIGN KEY (`inspectedById`) REFERENCES `users`(`id`)
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `return_requests`
    ADD CONSTRAINT `cvc_chk_return_requests_goods_value` CHECK (`goodsValue` >= 0),
    ADD CONSTRAINT `cvc_chk_return_requests_bonus_value` CHECK (`bonusAmount` >= 0),
    ADD CONSTRAINT `cvc_chk_return_requests_refund_value` CHECK (`refundAmount` >= 0);

-- Units per product: the base of the goods value and of the 3% bonus, and the
-- reason a partial return is auditable.
CREATE TABLE `return_request_lines` (
    `id` VARCHAR(191) NOT NULL,
    `returnRequestId` VARCHAR(191) NOT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `unitPrice` DECIMAL(18, 2) NOT NULL,
    `amount` DECIMAL(18, 2) NOT NULL,
    `currency` VARCHAR(3) NOT NULL DEFAULT 'VND',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `return_request_lines_returnRequestId_productId_key`(`returnRequestId`, `productId`),
    INDEX `return_request_lines_productId_idx`(`productId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `return_request_lines`
    ADD CONSTRAINT `return_request_lines_returnRequestId_fkey`
    FOREIGN KEY (`returnRequestId`) REFERENCES `return_requests`(`id`)
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `return_request_lines`
    ADD CONSTRAINT `return_request_lines_productId_fkey`
    FOREIGN KEY (`productId`) REFERENCES `products`(`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `return_request_lines`
    ADD CONSTRAINT `cvc_chk_return_request_lines_quantity` CHECK (`quantity` > 0);

ALTER TABLE `inventory_movements`
    MODIFY `type` ENUM('RECEIVE', 'ISSUE', 'TRANSFER_IN', 'TRANSFER_OUT', 'ADJUST', 'RETURN') NOT NULL;
