ALTER TABLE warehouse_suppliers
  ADD COLUMN firstSourceChannel VARCHAR(32) NULL,
  ADD COLUMN identityReviewRequired BOOLEAN NOT NULL DEFAULT false,
  ADD INDEX warehouse_suppliers_identityReviewRequired_createdAt_idx (identityReviewRequired, createdAt);

ALTER TABLE warehouse_quote_histories
  ADD COLUMN currency VARCHAR(3) NOT NULL DEFAULT 'CNY',
  ADD COLUMN validUntil DATE NULL;

-- Only use explicitly captured discovery channels. Internal lookups are not discoveries.
UPDATE warehouse_suppliers s
SET s.firstSourceChannel = (
  SELECT q.sourceChannel FROM warehouse_quote_histories q
  WHERE q.warehouseSupplierId = s.id
    AND q.sourceChannel IN ('1688','ALIBABA','OTHER_B2B','INDUSTRIAL_CLUSTER','FAIR_WECHAT')
  ORDER BY q.quotedAt, q.id LIMIT 1
)
WHERE s.firstSourceChannel IS NULL;
