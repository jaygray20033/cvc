ALTER TABLE warehouse_quote_histories
  ADD COLUMN discoverySnapshot JSON NULL,
  ADD COLUMN supplierModel VARCHAR(191) NULL;
