-- P4.32 — participation sign + pay states.
-- 1) widen the status enum to the new machine (legacy values stay readable)
-- 2) add the sign/pay/expiry tracking columns
-- 3) capacity triggers stop counting CANCELLED/EXPIRED rows so an expired or
--    cancelled join returns its allowance to the lot (the service uses the same
--    RESERVED list from @cvc/shared)
-- 4) insert the default PARTICIPATION contract template used until the template
--    admin (P5.4) exists

ALTER TABLE `participations` MODIFY `status` ENUM('PENDING_SIGN', 'PENDING_PAYMENT', 'PAID', 'ACTIVE', 'CANCELLED', 'EXPIRED', 'PENDING', 'CONFIRMED', 'COMPLETED') NOT NULL DEFAULT 'PENDING_SIGN';

ALTER TABLE `participations`
    ADD COLUMN `signedAt` DATETIME(3) NULL,
    ADD COLUMN `payDueAt` DATETIME(3) NULL,
    ADD COLUMN `paidAt` DATETIME(3) NULL,
    ADD COLUMN `expiredAt` DATETIME(3) NULL,
    ADD COLUMN `allowanceReleasedAt` DATETIME(3) NULL;

CREATE INDEX `participations_status_payDueAt_idx` ON `participations`(`status`, `payDueAt`);

DROP TRIGGER IF EXISTS `participation_capacity_ins`;
CREATE TRIGGER participation_capacity_ins BEFORE INSERT ON `participations` FOR EACH ROW
BEGIN
  DECLARE committedUnits INT;
  SELECT COALESCE(SUM(`unitsBought`), 0) INTO committedUnits
    FROM `participations`
    WHERE `campaignId` = NEW.`campaignId`
      AND `status` NOT IN ('CANCELLED', 'EXPIRED');
  IF committedUnits + NEW.`unitsBought` >
      (SELECT `capacity` FROM `campaigns` WHERE `id` = NEW.`campaignId`) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'CAPACITY_EXCEEDED';
  END IF;
END;

DROP TRIGGER IF EXISTS `participation_capacity_upd`;
CREATE TRIGGER participation_capacity_upd BEFORE UPDATE ON `participations` FOR EACH ROW
BEGIN
  DECLARE committedUnits INT;
  IF NEW.`unitsBought` <> OLD.`unitsBought` THEN
    SELECT COALESCE(SUM(`unitsBought`), 0) INTO committedUnits
      FROM `participations`
      WHERE `campaignId` = NEW.`campaignId` AND `id` <> NEW.`id`
        AND `status` NOT IN ('CANCELLED', 'EXPIRED');
    IF committedUnits + NEW.`unitsBought` >
        (SELECT `capacity` FROM `campaigns` WHERE `id` = NEW.`campaignId`) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'CAPACITY_EXCEEDED';
    END IF;
  END IF;
END;

INSERT INTO `contract_templates` (`id`, `type`, `version`, `title`, `content`, `isActive`, `createdAt`, `updatedAt`)
VALUES (
  'ctpl_participation_v1',
  'PARTICIPATION',
  1,
  'Thỏa thuận tham gia lô mua hộ',
  'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM\nĐộc lập - Tự do - Hạnh phúc\n\nTHỎA THUẬN THAM GIA LÔ MUA HỘ\nSố: {{contractNo}} - ngày {{signedDate}}\n\nBÊN A (BÊN MUA HỘ): Công ty TNHH CVC\nBÊN B (BÊN THAM GIA): {{participantName}} - mã người dùng {{participantId}}\n\nĐiều 1. Nội dung thỏa thuận\nBên B ủy quyền cho Bên A mua hộ lô hàng "{{campaignName}}" (mã lô {{campaignId}}) với số lượng {{units}} đơn vị, giá {{unitPrice}} {{currency}}/đơn vị.\n\nĐiều 2. Giá trị thanh toán\nTổng giá trị Bên B phải thanh toán: {{totalAmount}} {{currency}} (đã bao gồm giá vốn của {{units}} đơn vị). Bên B thanh toán bằng chuyển khoản vào tài khoản do Bên A thông báo và nộp ảnh minh chứng trong {{paymentDueDays}} ngày kể từ ngày ký. Hạn mức đã giữ chỉ được xác nhận khi Bên A duyệt minh chứng hợp lệ.\n\nĐiều 3. Tiến độ và bàn giao\nBên A thực hiện theo quy trình chốt đợt - sản xuất - kiểm hàng - vận chuyển - nhập kho - phân chia. Trạng thái lô được cập nhật trên hệ thống CVC.\n\nĐiều 4. Điều kiện hoàn hàng\nTrong vòng {{returnAfterDays}} ngày kể từ ngày nhận hàng, Bên B được hoàn lại hàng đủ điều kiện (còn nguyên, chưa bán, không hư hỏng) và nhận {{returnBonusPercent}}% giá trị hàng được hoàn theo chính sách của lô.\n\nĐiều 5. Chấm dứt\nNếu Bên B không thanh toán đúng hạn, thỏa thuận hết hiệu lực và phần hạn mức đã giữ được hoàn lại cho lô. Nếu lô không đạt ngưỡng chốt đợt, Bên A hủy lô và hoàn toàn bộ số tiền Bên B đã thanh toán.\n\nĐiều 6. Cam đoan\nHai bên cam đoan thực hiện đúng thỏa thuận. Chữ ký điện tử trên hệ thống CVC có giá trị pháp lý như chữ ký tay.\n\nĐẠI DIỆN BÊN A\n\n\nĐẠI DIỆN BÊN B\n',
  true,
  NOW(3),
  NOW(3)
);
