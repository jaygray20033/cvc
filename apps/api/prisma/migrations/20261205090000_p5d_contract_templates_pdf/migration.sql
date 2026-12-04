-- P5.4 — contract templates, fixed signature layout, legal approval metadata,
-- rendered PDF version history and reminder/expiry bookkeeping for P5.5.

ALTER TABLE `contract_templates`
    ADD COLUMN `signatureLayout` JSON NULL,
    ADD COLUMN `legalApprovedBy` VARCHAR(191) NULL,
    ADD COLUMN `legalApprovedAt` DATETIME(3) NULL,
    ADD COLUMN `legalApprovalNote` VARCHAR(500) NULL;

ALTER TABLE `contracts`
    ADD COLUMN `documentVersion` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `reminderCount` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `lastReminderAt` DATETIME(3) NULL,
    ADD COLUMN `expiredAt` DATETIME(3) NULL;

ALTER TABLE `contract_versions`
    ADD COLUMN `templateId` VARCHAR(64) NULL,
    ADD COLUMN `templateVersion` INTEGER NULL,
    ADD COLUMN `pdfFileKey` VARCHAR(255) NULL,
    ADD COLUMN `pdfFileHash` VARCHAR(64) NULL,
    ADD COLUMN `pdfSizeBytes` INTEGER NULL,
    ADD COLUMN `renderedAt` DATETIME(3) NULL;

-- Only one active version per contract type. Old rows stay for contracts that
-- were created before P5.4 (their `templateId` still points at v1).
UPDATE `contract_templates` SET `isActive` = 0 WHERE `id` IN ('ctpl_participation_v1', 'ctpl_retail_v1');

INSERT INTO `contract_templates`
  (`id`, `type`, `version`, `title`, `content`, `signatureLayout`, `legalApprovedBy`, `legalApprovedAt`, `legalApprovalNote`, `isActive`, `createdAt`, `updatedAt`)
VALUES
(
  'ctpl_sourcing_v2',
  'SOURCING',
  2,
  'Hợp đồng dịch vụ tìm nguồn và mua bán hàng hóa',
  'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM\nĐộc lập - Tự do - Hạnh phúc\n\nHỢP ĐỒNG DỊCH VỤ TÌM NGUỒN VÀ MUA BÁN HÀNG HÓA\nSố: {{contractNo}} - Ngày {{signedDate}}\n\nBÊN A (BÊN MUA): {{buyerName}}\nMã số thuế/CCCD: {{buyerTaxId}}\nĐịa chỉ: {{buyerAddress}}\nNgười đại diện: {{buyerRepresentative}}\n\nBÊN B (BÊN CUNG CẤP): {{supplierName}}\nĐịa chỉ: {{supplierAddress}}\nLiên hệ: {{supplierContact}}\n\nBÊN C (CVC): CÔNG TY TNHH CVC - đơn vị hỗ trợ tìm nguồn, khảo sát và giám sát giao dịch.\n\nĐiều 1. Đối tượng hợp đồng\nBên A đặt mua và Bên B cung cấp sản phẩm "{{productName}}" với quy cách: {{productSpec}}. Số lượng: {{quantity}} đơn vị. Đơn giá: {{unitPrice}} {{currency}}/đơn vị. Tổng giá trị: {{totalAmount}} {{currency}}.\n\nĐiều 2. Điều kiện giao hàng và thanh toán\nThời hạn giao hàng: {{deliveryTerms}}.\nPhương thức thanh toán: {{paymentTerms}}.\nMọi khoản thanh toán được thực hiện theo đúng thông tin tài khoản do CVC hoặc các bên xác nhận bằng văn bản. Bên A chỉ coi là đã thanh toán khi có xác nhận đối chiếu của CVC.\n\nĐiều 3. Quyền và nghĩa vụ của các bên\n1. Bên A cung cấp thông tin pháp lý, yêu cầu kỹ thuật và thanh toán đúng hạn.\n2. Bên B bảo đảm chất lượng, số lượng, nguồn gốc hàng hóa và cung cấp chứng từ theo thỏa thuận.\n3. CVC thực hiện khảo sát, kết nối, theo dõi tiến độ và hỗ trợ đối chiếu; CVC không phải nhà sản xuất và không chịu trách nhiệm về khuyết tật vốn có của hàng hóa ngoài phạm vi đã cam kết.\n\nĐiều 4. Kiểm tra chất lượng và khiếu nại\nHàng hóa được kiểm tra theo mẫu đã duyệt và tiêu chuẩn công bố. Khiếu nại về số lượng/chất lượng phải gửi bằng văn bản trong thời hạn ghi trong biên bản giao nhận kèm hình ảnh, video và chứng từ liên quan.\n\nĐiều 5. Rủi ro và bất khả kháng\n{{riskWarning}}\nCác bên không chịu trách nhiệm khi vi phạm do sự kiện bất khả kháng đã được thông báo kịp thời và có xác nhận của cơ quan có thẩm quyền (nếu cần).\n\nĐiều 6. Giải quyết tranh chấp và hiệu lực\nHợp đồng có hiệu lực từ ngày ký. Tranh chấp được giải quyết bằng thương lượng; nếu không thành, một bên có quyền khởi kiện tại Tòa án có thẩm quyền tại Việt Nam. Hợp đồng được lập thành bản điện tử có giá trị như bản giấy khi các bên ký theo quy trình đã thống nhất.\n\nĐẠI DIỆN CÁC BÊN',
  JSON_ARRAY(
    JSON_OBJECT('role', 'buyer', 'page', 1, 'x', 55, 'y', 90, 'width', 220, 'height', 110, 'label', 'BÊN A - BÊN MUA'),
    JSON_OBJECT('role', 'supplier', 'page', 1, 'x', 320, 'y', 90, 'width', 220, 'height', 110, 'label', 'BÊN B - BÊN CUNG CẤP'),
    JSON_OBJECT('role', 'cvc', 'page', 1, 'x', 187, 'y', 330, 'width', 220, 'height', 110, 'label', 'BÊN C - CVC')
  ),
  NULL,
  NULL,
  'Nội dung đang chờ luật sư duyệt (C5). Có thể render thử nhưng chỉ gửi ký sau khi C5 hoàn tất.',
  1,
  NOW(3),
  NOW(3)
),
(
  'ctpl_participation_v2',
  'PARTICIPATION',
  2,
  'Thỏa thuận tham gia lô mua hộ',
  'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM\nĐộc lập - Tự do - Hạnh phúc\n\nTHỎA THUẬN THAM GIA LÔ MUA HỘ\nSố: {{contractNo}} - Ngày {{signedDate}}\n\nBÊN A (CVC): CÔNG TY TNHH CVC\nBÊN B (BÊN THAM GIA): {{participantName}} - Mã người dùng {{participantId}}\nMã số thuế/CCCD: {{participantTaxId}}\n\nĐiều 1. Nội dung tham gia\nBên B tham gia lô "{{campaignName}}" (mã lô {{campaignId}}) với {{units}} đơn vị, đơn giá {{unitPrice}} {{currency}}/đơn vị. Tổng giá trị thanh toán: {{totalAmount}} {{currency}}.\n\nĐiều 2. Thanh toán\nBên B thanh toán bằng chuyển khoản vào tài khoản do Bên A thông báo và nộp ảnh minh chứng trong {{paymentDueDays}} ngày kể từ ngày ký. Khoản thanh toán chỉ được ghi nhận sau khi Bên A đối chiếu và duyệt. Quá hạn thanh toán, lượt tham gia có thể bị hủy và phần hạn mức được trả lại cho lô.\n\nĐiều 3. Điều kiện hoàn hàng 45 ngày và mức hưởng 3%\nSau khi nhận hàng, Bên B được quyền đề nghị hoàn hàng trong thời hạn {{returnAfterDays}} ngày theo quy định của chương trình. Hàng đủ điều kiện hoàn là hàng Bên B đang giữ hoặc hàng gửi bán còn trên kệ; hàng đã bán không được hoàn. Mức hỗ trợ hoàn hàng là {{returnBonusPercent}}% trên giá trị hàng được hoàn, chi trả theo quy trình đối soát của Bên A. Phí vận chuyển chiều hoàn (nếu có) được khấu trừ vào khoản hoàn của Bên B.\n\nĐiều 4. Cảnh báo rủi ro\n{{riskWarning}}\nBên B xác nhận đã đọc, hiểu và tự chịu trách nhiệm về quyết định tham gia. Bên A không cam kết lợi nhuận cố định và không bảo đảm hàng hóa luôn bán được với giá kỳ vọng.\n\nĐiều 5. Quyền và nghĩa vụ\n1. Bên A công bố thông tin lô, thực hiện mua hàng, quản lý hàng hóa và đối soát theo thỏa thuận.\n2. Bên B thanh toán đúng hạn, nhận hàng hoặc gửi bán đúng quy trình, cung cấp thông tin chính xác và phối hợp giải quyết tranh chấp.\n3. Các bên bảo mật thông tin giao dịch và dữ liệu cá nhân theo quy định pháp luật.\n\nĐiều 6. Giải quyết tranh chấp và hiệu lực\nHợp đồng có hiệu lực từ ngày ký. Tranh chấp được ưu tiên thương lượng; nếu không thành, một bên có quyền khởi kiện tại Tòa án có thẩm quyền tại Việt Nam. Hợp đồng điện tử này có giá trị như bản giấy khi được các bên ký theo quy trình đã thống nhất.\n\nĐẠI DIỆN CÁC BÊN',
  JSON_ARRAY(
    JSON_OBJECT('role', 'buyer', 'page', 1, 'x', 55, 'y', 90, 'width', 220, 'height', 110, 'label', 'BÊN B - BÊN THAM GIA'),
    JSON_OBJECT('role', 'cvc', 'page', 1, 'x', 320, 'y', 90, 'width', 220, 'height', 110, 'label', 'BÊN A - CVC')
  ),
  NULL,
  NULL,
  'Nội dung đang chờ luật sư duyệt (C5). Có thể render thử nhưng chỉ gửi ký sau khi C5 hoàn tất.',
  1,
  NOW(3),
  NOW(3)
),
(
  'ctpl_retail_v2',
  'RETAIL',
  2,
  'Thỏa thuận hợp tác nhận bán hàng',
  'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM\nĐộc lập - Tự do - Hạnh phúc\n\nTHỎA THUẬN HỢP TÁC NHẬN BÁN HÀNG\nSố: {{contractNo}} - Ngày {{signedDate}}\n\nBÊN A (CVC): CÔNG TY TNHH CVC\nBÊN B (ĐIỂM BÁN): {{retailerName}} - Mã người dùng {{retailerId}}\nMã số thuế/CCCD: {{retailerTaxId}}\nĐiểm bán: {{storeName}}\n\nĐiều 1. Hàng hóa nhận bán\nBên B nhận bán {{quantity}} đơn vị "{{productName}}" (mã hàng {{productSku}}) tại điểm bán nêu trên. Giá bán niêm yết: {{salePrice}} {{currency}}/đơn vị.\n\nĐiều 2. Khoản được hưởng\nBên B được hưởng {{unitRetailerShare}} {{currency}}/đơn vị, tổng cộng {{totalRetailerShare}} {{currency}} cho số lượng nhận bán. Khoản được hưởng chỉ được ghi nhận trên hàng đã bán thực tế và đã được đối soát.\n\nĐiều 3. Nhận hàng và quản lý hàng hóa\nBên B nhận hàng theo biên bản giao nhận, chịu trách nhiệm bảo quản, trưng bày và bán đúng giá niêm yết. Hàng hư hỏng, mất mát do lỗi của Bên B được xử lý theo biên bản và quy định của chương trình.\n\nĐiều 4. Đối soát và thanh toán\nHai bên đối soát doanh số định kỳ {{reconciliationDays}} ngày/lần hoặc theo kỳ do Bên A thông báo. Bên B đối chiếu số bán, hàng tồn, hàng trả lại và khoản được hưởng; ký xác nhận kỳ đối soát trước khi Bên A chi trả. Chênh lệch phải được thông báo ngay trong kỳ đối soát.\n\nĐiều 5. Đặt cọc\n{{depositClause}}\n\nĐiều 6. Cảnh báo rủi ro\n{{riskWarning}}\nBên B xác nhận đã đọc, hiểu và tự chịu trách nhiệm về hoạt động bán hàng tại điểm bán của mình.\n\nĐiều 7. Giải quyết tranh chấp và hiệu lực\nHợp đồng có hiệu lực từ ngày ký. Tranh chấp được ưu tiên thương lượng; nếu không thành, một bên có quyền khởi kiện tại Tòa án có thẩm quyền tại Việt Nam. Hợp đồng điện tử này có giá trị như bản giấy khi được các bên ký theo quy trình đã thống nhất.\n\nĐẠI DIỆN CÁC BÊN',
  JSON_ARRAY(
    JSON_OBJECT('role', 'retailer', 'page', 1, 'x', 55, 'y', 90, 'width', 220, 'height', 110, 'label', 'BÊN B - ĐIỂM BÁN'),
    JSON_OBJECT('role', 'cvc', 'page', 1, 'x', 320, 'y', 90, 'width', 220, 'height', 110, 'label', 'BÊN A - CVC')
  ),
  NULL,
  NULL,
  'Nội dung đang chờ luật sư duyệt (C5). Có thể render thử nhưng chỉ gửi ký sau khi C5 hoàn tất.',
  1,
  NOW(3),
  NOW(3)
);
