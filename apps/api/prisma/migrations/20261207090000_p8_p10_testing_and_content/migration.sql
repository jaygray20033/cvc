-- Phase 8 & Phase 10 additive schema updates (C2 image license metadata, C3 partner banner consent, C5 bilingual contract template support)

ALTER TABLE `product_images`
  ADD COLUMN `sourceUrl` VARCHAR(500) NULL,
  ADD COLUMN `licenseType` VARCHAR(64) NULL,
  ADD COLUMN `licenseHolder` VARCHAR(191) NULL,
  ADD COLUMN `licenseVerifiedAt` DATETIME(3) NULL;

ALTER TABLE `partner_banners`
  ADD COLUMN `consentReference` VARCHAR(255) NULL,
  ADD COLUMN `consentConfirmedAt` DATETIME(3) NULL,
  ADD COLUMN `consentFileObjectId` VARCHAR(64) NULL;

ALTER TABLE `contract_templates`
  ADD COLUMN `locale` VARCHAR(16) NOT NULL DEFAULT 'vi',
  ADD COLUMN `bilingualContent` LONGTEXT NULL;
