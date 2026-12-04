-- P5.3 — vContract adapter, manual fallback and provider callbacks.
--
-- Additive only. Existing rows keep working: provider defaults to `manual`,
-- valueAmount defaults to 0 and all provider references stay NULL until a
-- contract is actually sent.

ALTER TABLE `contracts`
    MODIFY `status` ENUM('DRAFT', 'PENDING_SIGNATURE', 'PARTIALLY_SIGNED', 'SIGNED', 'REJECTED', 'DECLINED', 'EXPIRED', 'CANCELLED') NOT NULL DEFAULT 'DRAFT';

ALTER TABLE `contracts`
    ADD COLUMN `provider` VARCHAR(32) NOT NULL DEFAULT 'manual',
    ADD COLUMN `providerRequestCode` VARCHAR(64) NULL,
    ADD COLUMN `providerContractCode` VARCHAR(64) NULL,
    ADD COLUMN `providerStatus` VARCHAR(32) NULL,
    ADD COLUMN `providerPayload` JSON NULL,
    ADD COLUMN `sentAt` DATETIME(3) NULL,
    ADD COLUMN `signedAt` DATETIME(3) NULL,
    ADD COLUMN `expiresAt` DATETIME(3) NULL,
    ADD COLUMN `declinedReason` VARCHAR(500) NULL,
    ADD COLUMN `documentFileKey` VARCHAR(255) NULL,
    ADD COLUMN `documentFileHash` VARCHAR(64) NULL,
    ADD COLUMN `valueAmount` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    ADD COLUMN `currency` VARCHAR(3) NOT NULL DEFAULT 'VND',
    ADD COLUMN `lastSyncedAt` DATETIME(3) NULL;

CREATE UNIQUE INDEX `contracts_provider_providerContractCode_key`
    ON `contracts`(`provider`, `providerContractCode`);
CREATE INDEX `contracts_provider_status_idx` ON `contracts`(`provider`, `status`);

ALTER TABLE `contract_parties`
    ADD COLUMN `partyType` VARCHAR(16) NULL,
    ADD COLUMN `documentNumber` VARCHAR(20) NULL,
    ADD COLUMN `contactAddress` VARCHAR(255) NULL,
    ADD COLUMN `contactPhone` VARCHAR(20) NULL,
    ADD COLUMN `contactEmail` VARCHAR(191) NULL,
    ADD COLUMN `identityIssuedAt` DATETIME(3) NULL,
    ADD COLUMN `identityIssuedPlace` VARCHAR(191) NULL,
    ADD COLUMN `taxCode` VARCHAR(14) NULL,
    ADD COLUMN `signOrder` INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN `signFree` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `signStatus` VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    ADD COLUMN `signerUsername` VARCHAR(64) NULL,
    ADD COLUMN `confirmedBy` VARCHAR(64) NULL,
    ADD COLUMN `confirmedAt` DATETIME(3) NULL,
    ADD COLUMN `secondConfirmedBy` VARCHAR(64) NULL,
    ADD COLUMN `secondConfirmedAt` DATETIME(3) NULL;

CREATE TABLE `provider_events` (
    `id` VARCHAR(191) NOT NULL,
    `provider` VARCHAR(32) NOT NULL,
    `eventType` VARCHAR(32) NOT NULL,
    `notiType` VARCHAR(32) NULL,
    `notiStatus` VARCHAR(64) NULL,
    `requestCode` VARCHAR(64) NULL,
    `contractCode` VARCHAR(64) NULL,
    `dedupeKey` VARCHAR(191) NOT NULL,
    `payload` JSON NOT NULL,
    `signatureOk` BOOLEAN NOT NULL DEFAULT false,
    `ip` VARCHAR(64) NULL,
    `processStatus` VARCHAR(16) NOT NULL DEFAULT 'RECEIVED',
    `error` VARCHAR(1000) NULL,
    `receivedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `processedAt` DATETIME(3) NULL,

    UNIQUE INDEX `provider_events_dedupeKey_key`(`dedupeKey`),
    INDEX `provider_events_provider_contractCode_idx`(`provider`, `contractCode`),
    INDEX `provider_events_processStatus_receivedAt_idx`(`processStatus`, `receivedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `vcontract_cities` (
    `code` VARCHAR(20) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `syncedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`code`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `vcontract_districts` (
    `code` VARCHAR(20) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `cityCode` VARCHAR(20) NOT NULL,
    `syncedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `vcontract_districts_cityCode_idx`(`cityCode`),
    PRIMARY KEY (`code`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `vcontract_wards` (
    `code` VARCHAR(20) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `districtCode` VARCHAR(20) NOT NULL,
    `syncedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `vcontract_wards_districtCode_idx`(`districtCode`),
    PRIMARY KEY (`code`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `vcontract_districts`
    ADD CONSTRAINT `vcontract_districts_cityCode_fkey`
    FOREIGN KEY (`cityCode`) REFERENCES `vcontract_cities`(`code`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `vcontract_wards`
    ADD CONSTRAINT `vcontract_wards_districtCode_fkey`
    FOREIGN KEY (`districtCode`) REFERENCES `vcontract_districts`(`code`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `addresses`
    ADD COLUMN `cityCode` VARCHAR(20) NULL,
    ADD COLUMN `districtCode` VARCHAR(20) NULL,
    ADD COLUMN `wardCode` VARCHAR(20) NULL;

ALTER TABLE `kyc_submissions`
    ADD COLUMN `cccdIssuedAt` DATETIME(3) NULL,
    ADD COLUMN `cccdIssuedPlace` VARCHAR(191) NULL,
    ADD COLUMN `documentType` VARCHAR(16) NULL;
