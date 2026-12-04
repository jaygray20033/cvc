-- P5.20 (Manual e-invoices + exemptions), P5.22/B3 (Manual translations),
-- P5.23 (Public/private bucket metadata, responsive image variants, SSE).

-- 1. FileObject (files): public bucket flag, responsive avif/webp variants, SSE marker
ALTER TABLE `files`
  ADD COLUMN `isPublic` BOOLEAN NOT NULL DEFAULT false AFTER `compressed`,
  ADD COLUMN `variants` JSON NULL AFTER `isPublic`,
  ADD COLUMN `sseAlgorithm` VARCHAR(32) NULL AFTER `variants`;

-- 2. Translation (translations): source ('manual' | 'auto') + authorId FK
ALTER TABLE `translations`
  ADD COLUMN `source` VARCHAR(16) NOT NULL DEFAULT 'manual' AFTER `text`,
  ADD COLUMN `authorId` VARCHAR(191) NULL AFTER `source`;

UPDATE `translations`
SET `source` = CASE WHEN `provider` IN ('manual', 'human') THEN 'manual' ELSE 'auto' END;

CREATE INDEX `translations_authorId_idx` ON `translations`(`authorId`);

ALTER TABLE `translations`
  ADD CONSTRAINT `translations_authorId_fkey`
  FOREIGN KEY (`authorId`) REFERENCES `users`(`id`)
  ON DELETE SET NULL ON UPDATE CASCADE;

-- 3. Invoice (invoices): manual e-invoice fields, immutable history chain, unique (serialNo, externalInvoiceNo)
ALTER TABLE `invoices`
  MODIFY COLUMN `invoiceNo` VARCHAR(64) NOT NULL,
  MODIFY COLUMN `status` ENUM('DRAFT', 'ISSUED', 'PAID', 'CANCELLED', 'REPLACED', 'ADJUSTED') NOT NULL DEFAULT 'DRAFT',
  ADD COLUMN `provider` VARCHAR(32) NOT NULL DEFAULT 'manual' AFTER `invoiceNo`,
  ADD COLUMN `kind` ENUM('ORIGINAL', 'ADJUSTMENT', 'REPLACEMENT', 'CANCELLATION') NOT NULL DEFAULT 'ORIGINAL' AFTER `provider`,
  ADD COLUMN `serialNo` VARCHAR(32) NULL AFTER `kind`,
  ADD COLUMN `externalInvoiceNo` VARCHAR(64) NULL AFTER `serialNo`,
  ADD COLUMN `lookupCode` VARCHAR(100) NULL AFTER `externalInvoiceNo`,
  ADD COLUMN `lookupUrl` VARCHAR(500) NULL AFTER `lookupCode`,
  ADD COLUMN `buyerName` VARCHAR(191) NULL AFTER `lookupUrl`,
  ADD COLUMN `buyerTaxCode` VARCHAR(32) NULL AFTER `buyerName`,
  ADD COLUMN `buyerAddress` VARCHAR(300) NULL AFTER `buyerTaxCode`,
  ADD COLUMN `buyerEmail` VARCHAR(191) NULL AFTER `buyerAddress`,
  ADD COLUMN `paymentId` VARCHAR(64) NULL AFTER `orderId`,
  ADD COLUMN `settlementId` VARCHAR(64) NULL AFTER `paymentId`,
  ADD COLUMN `subtotalAmount` DECIMAL(18, 2) NULL AFTER `settlementId`,
  ADD COLUMN `taxRate` DECIMAL(5, 2) NULL AFTER `subtotalAmount`,
  ADD COLUMN `taxAmount` DECIMAL(18, 2) NULL AFTER `taxRate`,
  ADD COLUMN `xmlFileObjectId` VARCHAR(191) NULL AFTER `fileObjectId`,
  ADD COLUMN `parentInvoiceId` VARCHAR(191) NULL AFTER `xmlFileObjectId`,
  ADD COLUMN `reason` VARCHAR(500) NULL AFTER `parentInvoiceId`,
  ADD COLUMN `emailedAt` DATETIME(3) NULL AFTER `reason`,
  ADD COLUMN `createdById` VARCHAR(191) NULL AFTER `emailedAt`;

CREATE UNIQUE INDEX `invoices_serialNo_externalInvoiceNo_key` ON `invoices`(`serialNo`, `externalInvoiceNo`);
CREATE INDEX `invoices_paymentId_idx` ON `invoices`(`paymentId`);
CREATE INDEX `invoices_settlementId_idx` ON `invoices`(`settlementId`);
CREATE INDEX `invoices_parentInvoiceId_idx` ON `invoices`(`parentInvoiceId`);
CREATE INDEX `invoices_createdById_idx` ON `invoices`(`createdById`);

ALTER TABLE `invoices`
  ADD CONSTRAINT `invoices_xmlFileObjectId_fkey`
    FOREIGN KEY (`xmlFileObjectId`) REFERENCES `files`(`id`)
    ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT `invoices_parentInvoiceId_fkey`
    FOREIGN KEY (`parentInvoiceId`) REFERENCES `invoices`(`id`)
    ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT `invoices_createdById_fkey`
    FOREIGN KEY (`createdById`) REFERENCES `users`(`id`)
    ON DELETE SET NULL ON UPDATE CASCADE;

-- Prevent overwriting core tax-invoice numbers/amounts on non-draft rows (cancel/adjust/replace
-- must create a new child Invoice row while only updating `status` / `emailedAt` on the parent).
CREATE TRIGGER `invoices_immutable_core_upd`
BEFORE UPDATE ON `invoices`
FOR EACH ROW
BEGIN
  IF OLD.`status` <> 'DRAFT' AND (
    NOT (OLD.`invoiceNo` <=> NEW.`invoiceNo`) OR
    NOT (OLD.`serialNo` <=> NEW.`serialNo`) OR
    NOT (OLD.`externalInvoiceNo` <=> NEW.`externalInvoiceNo`) OR
    NOT (OLD.`amount` <=> NEW.`amount`) OR
    NOT (OLD.`currency` <=> NEW.`currency`) OR
    NOT (OLD.`kind` <=> NEW.`kind`) OR
    NOT (OLD.`parentInvoiceId` <=> NEW.`parentInvoiceId`)
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'INVOICE_CORE_IMMUTABLE';
  END IF;
END;

-- 4. InvoiceExemption (invoice_exemptions): marks collected payment/settlement as exempt with reason
CREATE TABLE `invoice_exemptions` (
  `id` VARCHAR(191) NOT NULL,
  `sourceType` VARCHAR(32) NOT NULL,
  `sourceId` VARCHAR(64) NOT NULL,
  `reason` VARCHAR(500) NOT NULL,
  `markedById` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,

  UNIQUE INDEX `invoice_exemptions_sourceType_sourceId_key`(`sourceType`, `sourceId`),
  INDEX `invoice_exemptions_markedById_idx`(`markedById`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `invoice_exemptions`
  ADD CONSTRAINT `invoice_exemptions_markedById_fkey`
  FOREIGN KEY (`markedById`) REFERENCES `users`(`id`)
  ON DELETE SET NULL ON UPDATE CASCADE;
