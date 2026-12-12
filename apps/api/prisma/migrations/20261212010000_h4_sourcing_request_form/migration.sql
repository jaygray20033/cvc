-- H4.1 — extend SourcingRequest for the new 4-part sourcing-request form.
-- Additive only: legacy rows keep working with defaults.

ALTER TABLE `sourcing_requests`
  ADD COLUMN `productName` VARCHAR(200) NULL,
  ADD COLUMN `quantityUndetermined` BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN `quantityUnit` VARCHAR(20) NOT NULL DEFAULT 'Cái',
  ADD COLUMN `specFilesProvided` BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN `structuredSpecs` JSON NULL,
  ADD COLUMN `additionalRequirements` TEXT NULL,
  ADD COLUMN `mediaFileIds` JSON NULL,
  ADD COLUMN `referenceLinks` JSON NULL,
  ADD COLUMN `targetUnitPrice` DECIMAL(18, 2) NULL,
  ADD COLUMN `targetCurrency` ENUM('VND', 'CNY', 'USD') NOT NULL DEFAULT 'VND',
  ADD COLUMN `categoryUnknownByCustomer` BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN `categoryBreadcrumbSnapshot` VARCHAR(500) NULL,
  ADD COLUMN `contactFullName` VARCHAR(100) NULL,
  ADD COLUMN `customerEntityType` ENUM('INDIVIDUAL', 'BUSINESS') NOT NULL DEFAULT 'INDIVIDUAL',
  ADD COLUMN `companyName` VARCHAR(200) NULL,
  ADD COLUMN `preferredReplyChannels` JSON NULL,
  ADD COLUMN `contactZalo` VARCHAR(50) NULL,
  ADD COLUMN `contactEmail` VARCHAR(200) NULL,
  ADD COLUMN `customerOriginalPayload` JSON NULL;

-- H4 — classify attachments so spec documents and product media can be
-- rendered separately; existing rows stay OTHER.
ALTER TABLE `sourcing_request_attachments`
  ADD COLUMN `kind` ENUM('SPEC_DOCUMENT', 'MEDIA', 'OTHER') NOT NULL DEFAULT 'OTHER';
