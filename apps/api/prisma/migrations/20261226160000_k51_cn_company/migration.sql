ALTER TABLE warehouse_suppliers
  ADD COLUMN companyType VARCHAR(32) NULL,
  ADD COLUMN legalNameEn VARCHAR(191) NULL,
  ADD COLUMN companyAddress VARCHAR(500) NULL,
  ADD COLUMN mainProducts VARCHAR(500) NULL;

ALTER TABLE warehouse_quote_histories ADD COLUMN companyFiles JSON NULL;
