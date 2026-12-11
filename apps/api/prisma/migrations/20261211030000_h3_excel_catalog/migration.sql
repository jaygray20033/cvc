-- H3 — Excel catalogue extraction metadata.
-- Category gets bilingual labels, search keywords and the Chinese sourcing team.
ALTER TABLE `categories`
  ADD COLUMN `nameZh` VARCHAR(100) NULL,
  ADD COLUMN `nameEn` VARCHAR(150) NULL,
  ADD COLUMN `keywords` JSON NULL,
  ADD COLUMN `cnTeamCode` VARCHAR(8) NULL;

-- Product keeps the internal CNY cost (public APIs never select it) and the
-- exact source sheet/row so staff can trace and re-quote the original cell.
ALTER TABLE `products`
  ADD COLUMN `costPriceCny` DECIMAL(18, 2) NULL,
  ADD COLUMN `sourceSheet` VARCHAR(100) NULL,
  ADD COLUMN `sourceRow` INT NULL;
