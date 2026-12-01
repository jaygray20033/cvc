-- P4.40 — đăng ký nhận bán (retail registrations).
-- 1) one row per retailer x listing x store with the quantity reserved on the
--    listing (quantityRemaining is decremented atomically by the service and
--    released exactly once through quantityReleasedAt)
-- 2) CHECK guards keep quantity/money non-negative even for direct writes
-- 3) the default RETAIL cooperation template (P5.4) used until the template
--    admin exists

CREATE TABLE `retail_registrations` (
    `id` VARCHAR(191) NOT NULL,
    `registrationNo` VARCHAR(32) NOT NULL,
    `listingId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `storeId` VARCHAR(191) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `status` ENUM('REGISTERED', 'PENDING_SIGN', 'PENDING_DEPOSIT', 'ACTIVE', 'REJECTED', 'CANCELLED') NOT NULL DEFAULT 'REGISTERED',
    `salePrice` DECIMAL(18, 2) NOT NULL,
    `retailerShareAmount` DECIMAL(18, 2) NOT NULL,
    `currency` VARCHAR(3) NOT NULL DEFAULT 'VND',
    `depositRequired` BOOLEAN NOT NULL DEFAULT false,
    `depositRate` DECIMAL(6, 4) NOT NULL DEFAULT 0,
    `depositAmount` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `quantityReleasedAt` DATETIME(3) NULL,
    `approvedById` VARCHAR(191) NULL,
    `approvedAt` DATETIME(3) NULL,
    `rejectedById` VARCHAR(191) NULL,
    `rejectedAt` DATETIME(3) NULL,
    `rejectionReason` VARCHAR(500) NULL,
    `signedAt` DATETIME(3) NULL,
    `depositPaidAt` DATETIME(3) NULL,
    `activatedAt` DATETIME(3) NULL,
    `cancelledAt` DATETIME(3) NULL,
    `cancelReason` VARCHAR(500) NULL,
    `note` VARCHAR(500) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `retail_registrations_registrationNo_key`(`registrationNo`),
    INDEX `retail_registrations_userId_status_idx`(`userId`, `status`),
    INDEX `retail_registrations_listingId_status_idx`(`listingId`, `status`),
    INDEX `retail_registrations_status_createdAt_idx`(`status`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `retail_registrations`
    ADD CONSTRAINT `retail_registrations_listingId_fkey`
    FOREIGN KEY (`listingId`) REFERENCES `resale_listings`(`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `retail_registrations`
    ADD CONSTRAINT `retail_registrations_userId_fkey`
    FOREIGN KEY (`userId`) REFERENCES `users`(`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `retail_registrations`
    ADD CONSTRAINT `retail_registrations_storeId_fkey`
    FOREIGN KEY (`storeId`) REFERENCES `stores`(`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `retail_registrations`
    ADD CONSTRAINT `retail_registrations_approvedById_fkey`
    FOREIGN KEY (`approvedById`) REFERENCES `users`(`id`)
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `retail_registrations`
    ADD CONSTRAINT `retail_registrations_rejectedById_fkey`
    FOREIGN KEY (`rejectedById`) REFERENCES `users`(`id`)
    ON DELETE SET NULL ON UPDATE CASCADE;

-- A listing can never be oversold, even if a future code path forgets the
-- conditional decrement used by the service.
ALTER TABLE `resale_listings`
    ADD CONSTRAINT `cvc_chk_resale_listings_qty` CHECK (`quantityRemaining` >= 0);

ALTER TABLE `retail_registrations`
    ADD CONSTRAINT `cvc_chk_retail_registrations_quantity` CHECK (`quantity` > 0),
    ADD CONSTRAINT `cvc_chk_retail_registrations_money` CHECK (`salePrice` >= 0 AND `retailerShareAmount` >= 0),
    ADD CONSTRAINT `cvc_chk_retail_registrations_deposit` CHECK (`depositRate` >= 0 AND `depositRate` <= 1 AND `depositAmount` >= 0);

INSERT INTO `contract_templates` (`id`, `type`, `version`, `title`, `content`, `isActive`, `createdAt`, `updatedAt`)
VALUES (
  'ctpl_retail_v1',
  'RETAIL',
  1,
  'Thỏa thuận hợp tác nhận bán hàng',
  'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM\nĐộc lập - Tự do - Hạnh phúc\n\nTHỎA THUẬN HỢP TÁC NHẬN BÁN HÀNG\nSố: {{contractNo}} - ngày {{signedDate}}\n\nBÊN A (CVC): Công ty TNHH CVC\nBÊN B (ĐIỂM BÁN): {{retailerName}} - mã người dùng {{retailerId}}\n\nĐiều 1. Hàng hóa nhận bán\nBên B nhận bán {{quantity}} đơn vị "{{productName}}" (mã hàng {{productSku}}) tại điểm bán {{storeName}}. Giá bán niêm yết: {{salePrice}} {{currency}}/đơn vị.\n\nĐiều 2. Khoản được hưởng\nBên B được hưởng {{unitRetailerShare}} {{currency}}/đơn vị, tổng cộng {{totalRetailerShare}} {{currency}} cho {{quantity}} đơn vị. Khoản được hưởng được đối soát theo kỳ và chi trả theo quy trình của CVC.\n\nĐiều 3. Đặt cọc\n{{depositClause}}\n\nĐiều 4. Nhận hàng và bảo quản\nHàng chỉ được giao sau khi thỏa thuận này được ký điện tử và (nếu có) khoản đặt cọc được CVC xác nhận. Bên B chịu trách nhiệm bảo quản hàng đúng điều kiện, không tự ý chuyển nhượng hoặc đưa hàng ra khỏi điểm bán đã đăng ký khi chưa có thỏa thuận bằng văn bản.\n\nĐiều 5. Đối soát và thanh toán\nHai bên đối soát doanh thu bán hàng, số tiền phải nộp lại CVC và khoản Bên B được hưởng theo kỳ đối soát. Bên B xác nhận hoặc mở tranh chấp theo quy trình trên hệ thống CVC; số liệu cuối cùng lấy từ dữ liệu bán và sổ cái của CVC.\n\nĐiều 6. Chấm dứt\nCVC có thể từ chối hoặc chấm dứt đăng ký khi Bên B vi phạm điều kiện hợp tác; khi đó hàng chưa bán được thu hồi và khoản đặt cọc (nếu có) được xử lý theo quy định của CVC và pháp luật.\n\nĐiều 7. Cam đoan\nHai bên cam đoan thực hiện đúng thỏa thuận. Chữ ký điện tử trên hệ thống CVC có giá trị pháp lý như chữ ký tay.\n\nĐẠI DIỆN BÊN A\n\n\nĐẠI DIỆN BÊN B\n',
  true,
  NOW(3),
  NOW(3)
);
