-- H1.4 — Alibaba-style product detail content (additive, nullable; no data rewrite).
ALTER TABLE `products`
    ADD COLUMN `description` TEXT NULL,
    ADD COLUMN `options` JSON NULL,
    ADD COLUMN `packagingInfo` VARCHAR(1000) NULL,
    ADD COLUMN `deliveryInfo` VARCHAR(1000) NULL,
    ADD COLUMN `certificationInfo` VARCHAR(1000) NULL,
    ADD COLUMN `videoUrl` VARCHAR(500) NULL;
