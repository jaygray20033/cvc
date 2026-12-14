CREATE TABLE warehouse_contacts (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  supplierId VARCHAR(191) NOT NULL,
  authorId VARCHAR(191) NOT NULL,
  channel VARCHAR(16) NOT NULL,
  summary VARCHAR(1000) NOT NULL,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX warehouse_contacts_supplierId_createdAt_id_idx (supplierId,createdAt,id),
  CONSTRAINT warehouse_contacts_supplierId_fkey FOREIGN KEY (supplierId) REFERENCES warehouse_suppliers(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT warehouse_contacts_authorId_fkey FOREIGN KEY (authorId) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
