ALTER TABLE sourcing_messages
  ADD COLUMN threadTask VARCHAR(191) NULL,
  ADD COLUMN threadTeam VARCHAR(8) NULL,
  ADD COLUMN threadName VARCHAR(120) NULL,
  ADD COLUMN seenAt DATETIME(3) NULL,
  ADD INDEX sourcing_thread_time (requestId, threadTask, occurredAt);
