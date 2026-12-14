CREATE TABLE cn_sourcing_teams (
    code VARCHAR(8) NOT NULL,
    nameVi VARCHAR(191) NOT NULL,
    nameZh VARCHAR(191) NOT NULL,
    nameEn VARCHAR(191) NOT NULL,
    isActive BOOLEAN NOT NULL DEFAULT true,
    createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updatedAt DATETIME(3) NOT NULL,
    PRIMARY KEY (code)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

INSERT INTO cn_sourcing_teams (code, nameVi, nameZh, nameEn, updatedAt) VALUES
('CN01', 'Chiếu sáng, Linh kiện đèn & Thiết bị điện', '照明与电气组', 'Lighting & Electrical', CURRENT_TIMESTAMP(3)),
('CN02', 'Pin/Năng lượng, Điện tử, Điện thoại/Máy tính, Âm thanh & Nhà thông minh', '新能源与电子科技组', 'New Energy & Electronics', CURRENT_TIMESTAMP(3)),
('CN03', 'Điện gia dụng, Đồ dùng nhà bếp & Nội thất trang trí', '家电家居与厨具组', 'Home Appliances, Kitchenware & Furniture', CURRENT_TIMESTAMP(3)),
('CN04', 'Vật liệu xây dựng, Cửa kính, Thiết bị vệ sinh, Bơm van, Điện lạnh & Kim khí', '建材五金与暖通卫浴组', 'Building Materials, Hardware & HVAC', CURRENT_TIMESTAMP(3)),
('CN05', 'Máy móc công nghiệp, Tự động hóa & Thiết bị kho vận nâng hạ', '工业机械与仓储物流设备组', 'Industrial Machinery & Intralogistics', CURRENT_TIMESTAMP(3)),
('CN06', 'Nguyên vật liệu sản xuất, Bao bì in ấn, Bảo hộ lao động/PCCC & Vệ sinh CN', '原材料、包装与劳保环卫组', 'Raw Materials, Packaging & PPE', CURRENT_TIMESTAMP(3)),
('CN07', 'Ô tô/Xe máy/Xe điện, Nông nghiệp & Thực phẩm/Thiết bị Nhà hàng Khách sạn', '汽摩农资与餐饮设备组', 'Automotive, Agriculture & HORECA', CURRENT_TIMESTAMP(3)),
('CN08', 'Dệt may phụ liệu, Thời trang giày túi & Mẹ và bé', '纺织服装箱包与母婴组', 'Textiles, Apparel, Bags & Baby Care', CURRENT_TIMESTAMP(3)),
('CN09', 'Mỹ phẩm, Y tế, Đồ chơi, Văn phòng phẩm, Thể thao, Thú cưng, Quà tặng & Tổng hợp', '美妆医疗文体礼品与综合组', 'Beauty, Medical, Toys, Sports, Gifts & General', CURRENT_TIMESTAMP(3));
