-- H2 — Dynamic supplier company profile (additive, nullable).
ALTER TABLE `supplier_stores`
    ADD COLUMN `capabilities` JSON NULL,
    ADD COLUMN `profileGroups` JSON NULL,
    ADD COLUMN `videoUrl` VARCHAR(500) NULL,
    ADD COLUMN `tour360Url` VARCHAR(500) NULL;
