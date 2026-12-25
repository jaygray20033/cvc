-- Widen in place to retain existing waits beyond the 32-bit limit.
ALTER TABLE `sourcing_intake_sheets`
  MODIFY COLUMN `slaPausedTotalMs` BIGINT NOT NULL DEFAULT 0;

ALTER TABLE `sourcing_customer_contact_logs`
  ADD COLUMN `slaAction` VARCHAR(12) NULL,
  ADD COLUMN `sheetVersion` DATETIME(3) NULL,
  ADD COLUMN `replyAt` DATETIME(3) NULL;
