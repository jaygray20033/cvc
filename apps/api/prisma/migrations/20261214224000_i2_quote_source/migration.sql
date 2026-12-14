-- Older sourceNote values may have been populated by the former 1688 default.
-- Preserve those notes without asserting a verified source.
ALTER TABLE warehouse_quote_histories ADD COLUMN sourceChannel VARCHAR(32) NULL;
