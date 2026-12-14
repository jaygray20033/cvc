CREATE TABLE warehouse_access (
  userId VARCHAR(191) PRIMARY KEY,
  contacts BOOLEAN NOT NULL,
  costs BOOLEAN NOT NULL,
  exportExcel BOOLEAN NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  CONSTRAINT warehouse_access_userId_fkey FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
