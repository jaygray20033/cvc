-- Existing tasks keep their original intake requirements.
ALTER TABLE `cn_sourcing_tasks` ADD COLUMN `reQuoteContext` JSON NULL;
