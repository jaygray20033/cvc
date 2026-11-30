-- P4.29 — CampaignStage moves to the Phase 4C 7-step machine:
-- REGISTRATION -> CLOSING -> PRODUCTION -> QC -> SHIPPING -> WAREHOUSE -> DISTRIBUTION.
-- MySQL rejects UPDATEs with enum values outside the current column type, so
-- the column first widens to old + new values, then data is mapped, then the
-- column narrows to the new machine:
-- DEPOSIT -> CLOSING, IMPORT -> SHIPPING, ALLOCATION -> WAREHOUSE,
-- RETAIL -> DISTRIBUTION, DONE -> DISTRIBUTION.

ALTER TABLE `campaigns` MODIFY `stage` ENUM('REGISTRATION', 'DEPOSIT', 'PRODUCTION', 'IMPORT', 'ALLOCATION', 'RETAIL', 'DONE', 'CLOSING', 'QC', 'SHIPPING', 'WAREHOUSE', 'DISTRIBUTION') NOT NULL DEFAULT 'REGISTRATION';
ALTER TABLE `campaign_stage_logs` MODIFY `stage` ENUM('REGISTRATION', 'DEPOSIT', 'PRODUCTION', 'IMPORT', 'ALLOCATION', 'RETAIL', 'DONE', 'CLOSING', 'QC', 'SHIPPING', 'WAREHOUSE', 'DISTRIBUTION') NOT NULL;

UPDATE `campaigns` SET `stage` = 'CLOSING' WHERE `stage` = 'DEPOSIT';
UPDATE `campaign_stage_logs` SET `stage` = 'CLOSING' WHERE `stage` = 'DEPOSIT';
UPDATE `campaigns` SET `stage` = 'SHIPPING' WHERE `stage` = 'IMPORT';
UPDATE `campaign_stage_logs` SET `stage` = 'SHIPPING' WHERE `stage` = 'IMPORT';
UPDATE `campaigns` SET `stage` = 'WAREHOUSE' WHERE `stage` = 'ALLOCATION';
UPDATE `campaign_stage_logs` SET `stage` = 'WAREHOUSE' WHERE `stage` = 'ALLOCATION';
UPDATE `campaigns` SET `stage` = 'DISTRIBUTION' WHERE `stage` IN ('RETAIL', 'DONE');
UPDATE `campaign_stage_logs` SET `stage` = 'DISTRIBUTION' WHERE `stage` IN ('RETAIL', 'DONE');

ALTER TABLE `campaigns` MODIFY `stage` ENUM('REGISTRATION', 'CLOSING', 'PRODUCTION', 'QC', 'SHIPPING', 'WAREHOUSE', 'DISTRIBUTION') NOT NULL DEFAULT 'REGISTRATION';
ALTER TABLE `campaign_stage_logs` MODIFY `stage` ENUM('REGISTRATION', 'CLOSING', 'PRODUCTION', 'QC', 'SHIPPING', 'WAREHOUSE', 'DISTRIBUTION') NOT NULL;
