import type { CnTeamCode, NormalizedBilingualSpec } from './sourcing-ops';

// H5.3 — 31 Mainland China Provincial-Level Divisions & Flagship Industrial
// Clusters mapped to the 9 specialized sourcing teams (CN01..CN09), plus
// 1-tap Chinese search keyword & WeChat/1688 factory inquiry generators
// (per `docs/Quy trình bộ phận trung quốc tiếp nhận tìm nguồn hàng.pdf`).

export type CnMacroRegion = 'EAST_CENTRAL' | 'WEST_NORTHEAST';

export interface CnProvinceDirectoryEntry {
  code: string;
  region: CnMacroRegion;
  nameZh: string;
  nameVi: string;
  nameEn: string;
  keyCitiesZh: string;
  keyCitiesVi: string;
  focusProductsZh: string;
  focusProductsVi: string;
  teamCodes: readonly CnTeamCode[];
}

export interface CnIndustrialClusterEntry {
  id: string;
  provinceCode: string;
  provinceZh: string;
  provinceVi: string;
  cityZh: string;
  cityVi: string;
  clusterZh: string;
  clusterVi: string;
  teamCodes: readonly CnTeamCode[];
  specialtyZh: string;
  specialtyVi: string;
  sampleKeywordsZh: readonly string[];
  wholesaleMarketOrZoneZh: string;
}

export const CN_PROVINCES: readonly CnProvinceDirectoryEntry[] = [
  // ---- East & Central China (15 provincial-level divisions — PDF Page 6) ----
  {
    code: 'GD',
    region: 'EAST_CENTRAL',
    nameZh: '广东省',
    nameVi: 'Quảng Đông',
    nameEn: 'Guangdong',
    keyCitiesZh: '中山、深圳、广州、佛山、东莞、汕头、潮州、阳江',
    keyCitiesVi: 'Trung Sơn, Thâm Quyến, Quảng Châu, Phật Sơn, Đông Quản, Sán Đầu, Triều Châu',
    focusProductsZh: '灯具照明、电子科技、服装箱包、家电家具、五金模具、玩具美妆',
    focusProductsVi:
      'Đèn chiếu sáng, điện tử, thời trang, gia dụng, nội thất, cơ khí, đồ chơi, mỹ phẩm',
    teamCodes: ['CN01', 'CN02', 'CN03', 'CN04', 'CN05', 'CN08', 'CN09'],
  },
  {
    code: 'ZJ',
    region: 'EAST_CENTRAL',
    nameZh: '浙江省',
    nameVi: 'Chiết Giang',
    nameEn: 'Zhejiang',
    keyCitiesZh: '义乌、绍兴、永康、温州、宁波、台州',
    keyCitiesVi: 'Nghĩa Ô, Thiệu Hưng, Vĩnh Khang, Ôn Châu, Ninh Ba, Thai Châu',
    focusProductsZh: '日用百货、纺织面料、五金厨具、低压电气、小家电、注塑模具、包装',
    focusProductsVi: 'Hàng tiêu dùng, vải dệt, kim khí, thiết bị điện, gia dụng, khuôn, bao bì',
    teamCodes: ['CN01', 'CN03', 'CN04', 'CN05', 'CN06', 'CN08', 'CN09'],
  },
  {
    code: 'JS',
    region: 'EAST_CENTRAL',
    nameZh: '江苏省',
    nameVi: 'Giang Tô',
    nameEn: 'Jiangsu',
    keyCitiesZh: '苏州、无锡、南通、常州、丹阳',
    keyCitiesVi: 'Tô Châu, Vô Tích, Nam Thông, Thường Châu, Đan Dương',
    focusProductsZh: '户外照明、新能源光伏、电子精密制造、家纺、工业机械、医疗器械',
    focusProductsVi:
      'Đèn ngoài trời, năng lượng mới, điện tử, dệt gia dụng, máy móc, thiết bị y tế',
    teamCodes: ['CN01', 'CN02', 'CN03', 'CN05', 'CN08', 'CN09'],
  },
  {
    code: 'FJ',
    region: 'EAST_CENTRAL',
    nameZh: '福建省',
    nameVi: 'Phúc Kiến',
    nameEn: 'Fujian',
    keyCitiesZh: '泉州、晋江、南安、厦门、德化',
    keyCitiesVi: 'Tuyền Châu, Tấn Giang, Nam An, Hạ Môn, Đức Hóa',
    focusProductsZh: '运动鞋服、卫浴水暖、石材建材、工艺陶瓷、光电电子',
    focusProductsVi: 'Giày dép, may mặc, thiết bị vệ sinh, đá xây dựng, gốm sứ, điện tử',
    teamCodes: ['CN01', 'CN02', 'CN03', 'CN04', 'CN08'],
  },
  {
    code: 'SD',
    region: 'EAST_CENTRAL',
    nameZh: '山东省',
    nameVi: 'Sơn Đông',
    nameEn: 'Shandong',
    keyCitiesZh: '青岛、潍坊、临沂、淄博、博兴、高密',
    keyCitiesVi: 'Thanh Đảo, Duy Phường, Lâm Nghi, Truy Bác, Bác Hưng, Cao Mật',
    focusProductsZh: '商用厨具、农机农资、板材建材、化工原料、劳保用品、食品加工',
    focusProductsVi: 'Thiết bị bếp nhà hàng, máy nông nghiệp, gỗ ván, hóa chất, bảo hộ, thực phẩm',
    teamCodes: ['CN03', 'CN04', 'CN05', 'CN06', 'CN07'],
  },
  {
    code: 'SH',
    region: 'EAST_CENTRAL',
    nameZh: '上海市',
    nameVi: 'Thượng Hải',
    nameEn: 'Shanghai',
    keyCitiesZh: '浦东、嘉定、松江工业区',
    keyCitiesVi: 'Phố Đông, Gia Định, Tùng Giang',
    focusProductsZh: '汽车零部件、高端电子、医疗设备、精密自动化机械、美妆研发',
    focusProductsVi: 'Phụ tùng ô tô, điện tử cao cấp, thiết bị y tế, tự động hóa, mỹ phẩm',
    teamCodes: ['CN02', 'CN05', 'CN07', 'CN09'],
  },
  {
    code: 'BJ',
    region: 'EAST_CENTRAL',
    nameZh: '北京市',
    nameVi: 'Bắc Kinh',
    nameEn: 'Beijing',
    keyCitiesZh: '亦庄开发区、中关村科技园',
    keyCitiesVi: 'Khu công nghệ Diệc Trang, Trung Quan Thôn',
    focusProductsZh: '智能科技硬件、通信设备、高端医疗诊断设备',
    focusProductsVi: 'Thiết bị công nghệ thông minh, viễn thông, thiết bị y tế',
    teamCodes: ['CN02', 'CN09'],
  },
  {
    code: 'TJ',
    region: 'EAST_CENTRAL',
    nameZh: '天津市',
    nameVi: 'Thiên Tân',
    nameEn: 'Tianjin',
    keyCitiesZh: '滨海新区、武清工业区',
    keyCitiesVi: 'Tân Hải, Vũ Thanh',
    focusProductsZh: '电动车自行车、港口物流设备、金属管材、汽车部件',
    focusProductsVi: 'Xe điện, xe đạp, thiết bị cảng kho vận, ống kim loại, phụ tùng ô tô',
    teamCodes: ['CN04', 'CN05', 'CN07'],
  },
  {
    code: 'HE',
    region: 'EAST_CENTRAL',
    nameZh: '河北省',
    nameVi: 'Hà Bắc',
    nameEn: 'Hebei',
    keyCitiesZh: '唐山、沧州、邢台、保定白沟、安平',
    keyCitiesVi: 'Đường Sơn, Thương Châu, Hình Đài, Bạch Câu, An Bình',
    focusProductsZh: '钢铁管材、丝网五金、玻璃建材、箱包皮具、童车配件',
    focusProductsVi: 'Thép ống, lưới kim khí, kính xây dựng, túi xách Bạch Câu, xe trẻ em',
    teamCodes: ['CN04', 'CN06', 'CN07', 'CN08'],
  },
  {
    code: 'AH',
    region: 'EAST_CENTRAL',
    nameZh: '安徽省',
    nameVi: 'An Huy',
    nameEn: 'Anhui',
    keyCitiesZh: '合肥、芜湖、滁州',
    keyCitiesVi: 'Hợp Phì, Vu Hồ, Trừ Châu',
    focusProductsZh: '白色家电、新能源汽车与配件、光伏储能电子',
    focusProductsVi: 'Điện gia dụng lớn, ô tô điện & phụ tùng, pin năng lượng',
    teamCodes: ['CN02', 'CN03', 'CN07'],
  },
  {
    code: 'JX',
    region: 'EAST_CENTRAL',
    nameZh: '江西省',
    nameVi: 'Giang Tây',
    nameEn: 'Jiangxi',
    keyCitiesZh: '景德镇、赣州南康、南昌',
    keyCitiesVi: 'Cảnh Đức Trấn, Nam Khang (Cám Châu), Nam Xương',
    focusProductsZh: '日用与艺术陶瓷、实木家具、铜材与电子元件',
    focusProductsVi: 'Gốm sứ Cảnh Đức Trấn, nội thất gỗ Nam Khang, linh kiện điện tử',
    teamCodes: ['CN02', 'CN03', 'CN04'],
  },
  {
    code: 'HA',
    region: 'EAST_CENTRAL',
    nameZh: '河南省',
    nameVi: 'Hà Nam',
    nameEn: 'Henan',
    keyCitiesZh: '郑州、洛阳、新乡、许昌',
    keyCitiesVi: 'Trịnh Châu, Lạc Dương, Tân Hương, Hứa Xương',
    focusProductsZh: '起重仓储设备、矿山农用机械、食品加工原料、发制品',
    focusProductsVi: 'Thiết bị nâng hạ kho vận, máy nông nghiệp, chế biến thực phẩm',
    teamCodes: ['CN05', 'CN07', 'CN09'],
  },
  {
    code: 'HB',
    region: 'EAST_CENTRAL',
    nameZh: '湖北省',
    nameVi: 'Hồ Bắc',
    nameEn: 'Hubei',
    keyCitiesZh: '武汉光谷、十堰、仙桃',
    keyCitiesVi: 'Vũ Hán, Thập Yển, Tiên Đào',
    focusProductsZh: '光电子通信、商用车零部件、无纺布医用劳保制品',
    focusProductsVi: 'Quang điện tử, phụ tùng ô tô tải, đồ bảo hộ & vật tư y tế không dệt',
    teamCodes: ['CN02', 'CN06', 'CN07', 'CN09'],
  },
  {
    code: 'HN',
    region: 'EAST_CENTRAL',
    nameZh: '湖南省',
    nameVi: 'Hồ Nam',
    nameEn: 'Hunan',
    keyCitiesZh: '长沙、株洲、醴陵、邵东',
    keyCitiesVi: 'Trường Sa, Chu Châu, Lễ Lăng, Thiệu Đông',
    focusProductsZh: '工程机械、日用陶瓷、箱包打火机小商品、轨道装备',
    focusProductsVi: 'Máy công trình, gốm gia dụng Lễ Lăng, túi xách & hàng tiêu dùng',
    teamCodes: ['CN03', 'CN05', 'CN08', 'CN09'],
  },
  {
    code: 'SX',
    region: 'EAST_CENTRAL',
    nameZh: '山西省',
    nameVi: 'Sơn Tây',
    nameEn: 'Shanxi',
    keyCitiesZh: '太原、运城、晋中',
    keyCitiesVi: 'Thái Nguyên, Vận Thành, Tấn Trung',
    focusProductsZh: '重工锻造法兰、玻璃器皿、煤化工原料',
    focusProductsVi: 'Mặt bích kim loại rèn, thủy tinh gia dụng, nguyên liệu hóa chất',
    teamCodes: ['CN03', 'CN04', 'CN06'],
  },

  // ---- West & Northeast China (16 provincial-level divisions — PDF Page 7) ----
  {
    code: 'GX',
    region: 'WEST_NORTHEAST',
    nameZh: '广西壮族自治区',
    nameVi: 'Quảng Tây',
    nameEn: 'Guangxi',
    keyCitiesZh: '柳州、南宁、贵港、玉林',
    keyCitiesVi: 'Liễu Châu, Nam Ninh, Quý Cảng, Ngọc Lâm',
    focusProductsZh: '微型汽车与电动车、工程机械、胶合板木材、农副加工',
    focusProductsVi: 'Ô tô, xe máy điện Quý Cảng, máy móc, gỗ ván ép, nông sản',
    teamCodes: ['CN04', 'CN05', 'CN06', 'CN07'],
  },
  {
    code: 'HI',
    region: 'WEST_NORTHEAST',
    nameZh: '海南省',
    nameVi: 'Hải Nam',
    nameEn: 'Hainan',
    keyCitiesZh: '海口、洋浦经济开发区',
    keyCitiesVi: 'Hải Khẩu, Dương Phố',
    focusProductsZh: '热带食品加工、天然橡胶原料、医药保健品',
    focusProductsVi: 'Thực phẩm chế biến nhiệt đới, nguyên liệu cao su, dược mỹ phẩm',
    teamCodes: ['CN06', 'CN07', 'CN09'],
  },
  {
    code: 'SC',
    region: 'WEST_NORTHEAST',
    nameZh: '四川省',
    nameVi: 'Tứ Xuyên',
    nameEn: 'Sichuan',
    keyCitiesZh: '成都、绵阳、德阳',
    keyCitiesVi: 'Thành Đô, Miên Dương, Đức Dương',
    focusProductsZh: '电子信息硬件、重型装备机械、板式家具、餐饮调味食品',
    focusProductsVi: 'Điện tử, máy thiết bị nặng, nội thất Thành Đô, nguyên liệu F&B',
    teamCodes: ['CN02', 'CN03', 'CN05', 'CN07', 'CN08'],
  },
  {
    code: 'CQ',
    region: 'WEST_NORTHEAST',
    nameZh: '重庆市',
    nameVi: 'Trùng Khánh',
    nameEn: 'Chongqing',
    keyCitiesZh: '两江新区、九龙坡汽摩园',
    keyCitiesVi: 'Lưỡng Giang, Cửu Long Pha',
    focusProductsZh: '摩托车及发动机配件、汽车零部件、笔电终端电子、小型农机',
    focusProductsVi: 'Xe máy & động cơ, phụ tùng ô tô, máy tính xách tay, máy nông nghiệp nhỏ',
    teamCodes: ['CN02', 'CN05', 'CN07'],
  },
  {
    code: 'GZ',
    region: 'WEST_NORTHEAST',
    nameZh: '贵州省',
    nameVi: 'Quý Châu',
    nameEn: 'Guizhou',
    keyCitiesZh: '贵阳、遵义',
    keyCitiesVi: 'Quý Dương, Tuân Nghĩa',
    focusProductsZh: '磷化工原料、特色农产食品、电子基础元件',
    focusProductsVi: 'Nguyên liệu hóa chất phốt pho, thực phẩm đặc sản, linh kiện cơ bản',
    teamCodes: ['CN02', 'CN06', 'CN07'],
  },
  {
    code: 'YN',
    region: 'WEST_NORTHEAST',
    nameZh: '云南省',
    nameVi: 'Vân Nam',
    nameEn: 'Yunnan',
    keyCitiesZh: '昆明、玉溪',
    keyCitiesVi: 'Côn Minh, Ngọc Khê',
    focusProductsZh: '园艺农资、农产品干货、有色金属铜锡材料、天然植物提取物',
    focusProductsVi: 'Vật tư nông nghiệp, nông sản sấy, kim loại màu, chiết xuất tự nhiên',
    teamCodes: ['CN06', 'CN07', 'CN09'],
  },
  {
    code: 'SN',
    region: 'WEST_NORTHEAST',
    nameZh: '陕西省',
    nameVi: 'Thiểm Tây',
    nameEn: 'Shaanxi',
    keyCitiesZh: '西安、宝鸡',
    keyCitiesVi: 'Tây An, Bảo Kê',
    focusProductsZh: '输变电电气设备、钛合金金属材料、精密仪器电子',
    focusProductsVi: 'Thiết bị truyền tải điện, vật liệu hợp kim titan Bảo Kê, thiết bị đo',
    teamCodes: ['CN01', 'CN02', 'CN05', 'CN06'],
  },
  {
    code: 'GS',
    region: 'WEST_NORTHEAST',
    nameZh: '甘肃省',
    nameVi: 'Cam Túc',
    nameEn: 'Gansu',
    keyCitiesZh: '兰州、金昌',
    keyCitiesVi: 'Lan Châu, Kim Xương',
    focusProductsZh: '镍铜有色金属原料、石油化工设备、干燥农产原料',
    focusProductsVi: 'Nguyên liệu kim loại niken/đồng, thiết bị hóa dầu, nông sản khô',
    teamCodes: ['CN05', 'CN06', 'CN07'],
  },
  {
    code: 'QH',
    region: 'WEST_NORTHEAST',
    nameZh: '青海省',
    nameVi: 'Thanh Hải',
    nameEn: 'Qinghai',
    keyCitiesZh: '西宁、海西州',
    keyCitiesVi: 'Tây Ninh, Hải Tây',
    focusProductsZh: '锂盐新能源原料、盐湖化工钾肥、光伏组件材料',
    focusProductsVi: 'Nguyên liệu pin lithium, phân bón muối khoáng, vật liệu năng lượng',
    teamCodes: ['CN02', 'CN06', 'CN07'],
  },
  {
    code: 'NX',
    region: 'WEST_NORTHEAST',
    nameZh: '宁夏回族自治区',
    nameVi: 'Ninh Hạ',
    nameEn: 'Ningxia',
    keyCitiesZh: '银川、石嘴山',
    keyCitiesVi: 'Ngân Xuyên, Thạch Chủy Sơn',
    focusProductsZh: '碳化硅工业新材料、煤化工制品、枸杞农产加工',
    focusProductsVi: 'Vật liệu công nghiệp cacbua silic, hóa chất, nông sản chế biến',
    teamCodes: ['CN06', 'CN07'],
  },
  {
    code: 'XJ',
    region: 'WEST_NORTHEAST',
    nameZh: '新疆维吾尔自治区',
    nameVi: 'Tân Cương',
    nameEn: 'Xinjiang',
    keyCitiesZh: '乌鲁木齐、阿克苏、石河子',
    keyCitiesVi: 'Urumqi, Aksu, Thạch Hà Tử',
    focusProductsZh: '棉纱纺织原料、PVC树脂化工、节水滴灌农资、干果农产品',
    focusProductsVi: 'Sợi bông dệt may, hạt nhựa PVC, vật tư tưới nhỏ giọt, nông sản',
    teamCodes: ['CN06', 'CN07', 'CN08'],
  },
  {
    code: 'XZ',
    region: 'WEST_NORTHEAST',
    nameZh: '西藏自治区',
    nameVi: 'Tây Tạng',
    nameEn: 'Tibet',
    keyCitiesZh: '拉萨、林芝',
    keyCitiesVi: 'Lhasa, Lâm Chi',
    focusProductsZh: '民族手工艺礼品、高原特色农产原料',
    focusProductsVi: 'Đồ thủ công mỹ nghệ quà tặng, nguyên liệu đặc sản cao nguyên',
    teamCodes: ['CN07', 'CN09'],
  },
  {
    code: 'NM',
    region: 'WEST_NORTHEAST',
    nameZh: '内蒙古自治区',
    nameVi: 'Nội Mông',
    nameEn: 'Inner Mongolia',
    keyCitiesZh: '包头、呼和浩特、鄂尔多斯',
    keyCitiesVi: 'Bao Đầu, Hô Hòa Hạo Đặc, Ordos',
    focusProductsZh: '稀土磁性材料、羊绒羊毛纺织、铝材化工原料、乳制品原料',
    focusProductsVi: 'Vật liệu nam châm đất hiếm, len cashmere, nhôm & hóa chất, nguyên liệu sữa',
    teamCodes: ['CN02', 'CN06', 'CN07', 'CN08'],
  },
  {
    code: 'LN',
    region: 'WEST_NORTHEAST',
    nameZh: '辽宁省',
    nameVi: 'Liêu Ninh',
    nameEn: 'Liaoning',
    keyCitiesZh: '沈阳、大连、鞍山',
    keyCitiesVi: 'Thẩm Dương, Đại Liên, An Sơn',
    focusProductsZh: '数控机床、工业泵阀轴承、特种钢材、冷链设备',
    focusProductsVi: 'Máy công cụ CNC, bơm van ổ bi công nghiệp, thép đặc chủng, kho lạnh',
    teamCodes: ['CN04', 'CN05', 'CN06'],
  },
  {
    code: 'JL',
    region: 'WEST_NORTHEAST',
    nameZh: '吉林省',
    nameVi: 'Cát Lâm',
    nameEn: 'Jilin',
    keyCitiesZh: '长春、吉林市',
    keyCitiesVi: 'Trường Xuân, Cát Lâm',
    focusProductsZh: '汽车整车与底盘配件、木制品板材、玉米深加工农资',
    focusProductsVi: 'Phụ tùng khung gầm ô tô, gỗ ván công nghiệp, nông sản chế biến',
    teamCodes: ['CN04', 'CN06', 'CN07'],
  },
  {
    code: 'HL',
    region: 'WEST_NORTHEAST',
    nameZh: '黑龙江省',
    nameVi: 'Hắc Long Giang',
    nameEn: 'Heilongjiang',
    keyCitiesZh: '哈尔滨、大庆',
    keyCitiesVi: 'Cáp Nhĩ Tân, Đại Khánh',
    focusProductsZh: '重型发电与焊接设备、石化塑料原料、大型农机具与谷物',
    focusProductsVi: 'Thiết bị cơ điện nặng, hạt nhựa hóa dầu Đại Khánh, máy nông nghiệp lớn',
    teamCodes: ['CN05', 'CN06', 'CN07'],
  },
] as const;

export const CN_INDUSTRIAL_CLUSTERS: readonly CnIndustrialClusterEntry[] = [
  // CN01 — Lighting & Electrical
  {
    id: 'gd-zhongshan-guzhen',
    provinceCode: 'GD',
    provinceZh: '广东省',
    provinceVi: 'Quảng Đông',
    cityZh: '中山市',
    cityVi: 'Trung Sơn',
    clusterZh: '古镇灯饰照明产业带',
    clusterVi: 'Cụm chiếu sáng Cổ Trấn – Trung Sơn',
    teamCodes: ['CN01'],
    specialtyZh: 'LED投光灯、太阳能路灯、商业装饰灯、驱动电源与灯具配件',
    specialtyVi: 'Đèn pha LED, đèn đường năng lượng mặt trời, đèn trang trí, nguồn & linh kiện đèn',
    sampleKeywordsZh: ['中山古镇 LED投光灯 厂家', '古镇太阳能路灯 源头工厂', '户外防水灯具 OEM'],
    wholesaleMarketOrZoneZh: '古镇星光联盟 / 华艺广场 / 时代灯饰广场',
  },
  {
    id: 'js-changzhou-zouqu',
    provinceCode: 'JS',
    provinceZh: '江苏省',
    provinceVi: 'Giang Tô',
    cityZh: '常州市',
    cityVi: 'Thường Châu',
    clusterZh: '邹区户外工程照明产业带',
    clusterVi: 'Cụm đèn công trình ngoài trời Trâu Khu – Thường Châu',
    teamCodes: ['CN01'],
    specialtyZh: '高杆路灯、工矿灯、庭院景观灯、防爆照明',
    specialtyVi: 'Đèn đường cột cao, đèn nhà xưởng highbay, đèn sân vườn, đèn chống cháy nổ',
    sampleKeywordsZh: ['常州邹区 户外路灯厂家', 'LED工矿灯 源头工厂'],
    wholesaleMarketOrZoneZh: '常州邹区灯具城',
  },
  {
    id: 'zj-ningbo-wenzhou-elec',
    provinceCode: 'ZJ',
    provinceZh: '浙江省',
    provinceVi: 'Chiết Giang',
    cityZh: '宁波余姚 / 温州柳市',
    cityVi: 'Ninh Ba / Liễu Thị – Ôn Châu',
    clusterZh: '余姚户外灯具与柳市高低压电气产业带',
    clusterVi: 'Cụm đèn Ninh Ba & thiết bị điện đóng cắt Liễu Thị – Ôn Châu',
    teamCodes: ['CN01'],
    specialtyZh: '断路器开关、配电箱、插座线缆、庭院工作灯',
    specialtyVi: 'Aptomat, tủ điện, công tắc ổ cắm, cáp điện, đèn chiếu sáng ngoài trời',
    sampleKeywordsZh: ['温州柳市 低压电器厂家', '宁波余姚 LED工作灯工厂'],
    wholesaleMarketOrZoneZh: '乐清柳市中国电器城 / 余姚梁弄灯具区',
  },

  // CN02 — New Energy & Electronics
  {
    id: 'gd-shenzhen-huaqiangbei',
    provinceCode: 'GD',
    provinceZh: '广东省',
    provinceVi: 'Quảng Đông',
    cityZh: '深圳市 / 东莞市',
    cityVi: 'Thâm Quyến / Đông Quản',
    clusterZh: '深圳华强北电子智能硬件与储能产业带',
    clusterVi: 'Cụm điện tử, pin lưu trữ & nhà thông minh Thâm Quyến – Đông Quản',
    teamCodes: ['CN02'],
    specialtyZh: '锂电池储能、光伏逆变器、手机电脑周边、蓝牙音频、智能家居安防',
    specialtyVi: 'Pin lithium lưu trữ, biến tần solar, phụ kiện ĐT/máy tính, âm thanh, smarthome',
    sampleKeywordsZh: [
      '深圳 磷酸铁锂储能电池 工厂',
      '深圳 智能家居传感器 OEM',
      '东莞 蓝牙音箱源头厂家',
    ],
    wholesaleMarketOrZoneZh: '深圳华强北电子市场 / 宝安固戍电子工业区 / 东莞长安镇',
  },
  {
    id: 'js-suzhou-electronics',
    provinceCode: 'JS',
    provinceZh: '江苏省',
    provinceVi: 'Giang Tô',
    cityZh: '苏州市 / 无锡市',
    cityVi: 'Tô Châu / Vô Tích',
    clusterZh: '苏锡光伏组件与精密电子制造产业带',
    clusterVi: 'Cụm tấm pin mặt trời & linh kiện điện tử chính xác Tô Châu – Vô Tích',
    teamCodes: ['CN02'],
    specialtyZh: '太阳能光伏板、精密连接器、工业显示模组',
    specialtyVi: 'Tấm pin năng lượng mặt trời, đầu nối chính xác, màn hình công nghiệp',
    sampleKeywordsZh: ['江苏 光伏太阳能板 生产厂家', '苏州 精密连接器工厂'],
    wholesaleMarketOrZoneZh: '苏州工业园区 / 无锡新能源产业园',
  },

  // CN03 — Home Appliances, Kitchenware & Furniture
  {
    id: 'gd-foshan-shunde-lecong',
    provinceCode: 'GD',
    provinceZh: '广东省',
    provinceVi: 'Quảng Đông',
    cityZh: '佛山市 / 中山市',
    cityVi: 'Phật Sơn / Trung Sơn',
    clusterZh: '顺德家电与乐从龙江家具产业带',
    clusterVi: 'Cụm điện gia dụng Thuận Đức & nội thất Lạc Tòng – Phật Sơn',
    teamCodes: ['CN03'],
    specialtyZh: '厨房小家电、风扇空气炸锅、办公与民用家具、不锈钢餐厨具',
    specialtyVi: 'Điện gia dụng nhà bếp, quạt, nồi chiên, nội thất văn phòng & gia đình',
    sampleKeywordsZh: ['佛山顺德 厨房小家电 OEM工厂', '佛山乐从 办公家具源头厂家'],
    wholesaleMarketOrZoneZh: '顺德容桂家电园 / 乐从国际家具城',
  },
  {
    id: 'zj-yongkang-cixi-home',
    provinceCode: 'ZJ',
    provinceZh: '浙江省',
    provinceVi: 'Chiết Giang',
    cityZh: '金华永康 / 宁波慈溪',
    cityVi: 'Vĩnh Khang / Từ Khê – Ninh Ba',
    clusterZh: '永康保温杯锅具与慈溪生活小家电产业带',
    clusterVi: 'Cụm bình giữ nhiệt/nồi chảo Vĩnh Khang & điện gia dụng Từ Khê',
    teamCodes: ['CN03'],
    specialtyZh: '不锈钢保温杯、不粘锅炊具、取暖器电风扇、净水饮水机',
    specialtyVi: 'Bình giữ nhiệt inox, nồi chảo chống dính, quạt/máy lọc nước gia dụng',
    sampleKeywordsZh: ['永康 304不锈钢保温杯 厂家', '宁波慈溪 小家电源头工厂'],
    wholesaleMarketOrZoneZh: '永康中国科技五金城 / 慈溪附海家电基地',
  },

  // CN04 — Building Materials, Sanitary, Valves & Hardware
  {
    id: 'gd-foshan-fj-nanan-build',
    provinceCode: 'GD',
    provinceZh: '广东省 / 福建省',
    provinceVi: 'Quảng Đông / Phúc Kiến',
    cityZh: '佛山南庄 / 潮州 / 泉州南安',
    cityVi: 'Phật Sơn / Triều Châu / Nam An – Tuyền Châu',
    clusterZh: '佛山瓷砖门窗与潮州南安卫浴水暖产业带',
    clusterVi: 'Cụm gạch/nhôm kính Phật Sơn, sứ vệ sinh Triều Châu & vòi van Nam An',
    teamCodes: ['CN04'],
    specialtyZh: '瓷砖岩板、铝合金门窗玻璃、马桶卫浴洁具、水龙头泵阀暖通',
    specialtyVi: 'Gạch ốp lát, cửa nhôm kính, thiết bị vệ sinh, vòi nước, bơm van & HVAC',
    sampleKeywordsZh: [
      '佛山 铝合金门窗建材 厂家',
      '潮州 智能马桶卫浴工厂',
      '泉州南安 水暖阀门厂家',
    ],
    wholesaleMarketOrZoneZh: '佛山中国陶瓷城 / 南安仑苍水暖城 / 潮州古巷卫浴镇',
  },
  {
    id: 'zj-taizhou-valve-hardware',
    provinceCode: 'ZJ',
    provinceZh: '浙江省',
    provinceVi: 'Chiết Giang',
    cityZh: '台州玉环 / 温州龙湾',
    cityVi: 'Ngọc Hoàn – Thai Châu / Ôn Châu',
    clusterZh: '玉环铜阀水泵与不锈钢管件五金产业带',
    clusterVi: 'Cụm van đồng, máy bơm Ngọc Hoàn & phụ kiện inox Ôn Châu',
    teamCodes: ['CN04'],
    specialtyZh: '黄铜球阀角阀、离心水泵、不锈钢法兰管件、五金紧固件',
    specialtyVi: 'Van bi đồng, máy bơm nước, phụ kiện ống inox, bu lông ốc vít kim khí',
    sampleKeywordsZh: ['台州玉环 铜阀门水暖厂家', '温州龙湾 不锈钢管件工厂'],
    wholesaleMarketOrZoneZh: '玉环阀门产业园 / 温州不锈钢市场',
  },

  // CN05 — Industrial Machinery, Automation & Intralogistics
  {
    id: 'gd-dongguan-sd-qingdao-mach',
    provinceCode: 'GD',
    provinceZh: '广东省 / 山东省 / 江苏省',
    provinceVi: 'Quảng Đông / Sơn Đông / Giang Tô',
    cityZh: '东莞 / 宁波 / 济南 / 苏州',
    cityVi: 'Đông Quản / Ninh Ba / Tế Nam / Tô Châu',
    clusterZh: '工业自动化机床、包装机械与仓储叉车产业带',
    clusterVi: 'Cụm máy CNC, máy đóng gói tự động hóa & xe nâng thiết bị kho vận',
    teamCodes: ['CN05'],
    specialtyZh: '激光切割机、灌装封口包装机、电动叉车托盘车、重型仓储货架',
    specialtyVi: 'Máy cắt laser, máy chiết rót đóng gói, xe nâng tay/điện, kệ kho tải nặng',
    sampleKeywordsZh: [
      '济南 光纤激光切割机 源头厂家',
      '东莞 自动包装机械工厂',
      '南京 重型仓储货架厂家',
    ],
    wholesaleMarketOrZoneZh: '东莞大朗机械城 / 济南激光装备园 / 新乡起重产业园',
  },

  // CN06 — Raw Materials, Packaging, PPE & Industrial Cleaning
  {
    id: 'zj-cangnan-sd-gaomi-pack-ppe',
    provinceCode: 'ZJ',
    provinceZh: '浙江省 / 山东省',
    provinceVi: 'Chiết Giang / Sơn Đông',
    cityZh: '温州苍南 / 山东高密 / 临沂',
    cityVi: 'Thương Nam – Ôn Châu / Cao Mật – Sơn Đông',
    clusterZh: '苍南软包装印刷与高密劳保消防环卫产业带',
    clusterVi: 'Cụm bao bì in ấn Thương Nam & bảo hộ lao động/PCCC Cao Mật – Sơn Đông',
    teamCodes: ['CN06'],
    specialtyZh: '彩印包装袋纸箱、塑料化工颗粒、劳保鞋手套安全帽、消防器材与洗地机',
    specialtyVi: 'Túi hộp bao bì in màu, hạt nhựa hóa chất, giày găng bảo hộ, PCCC & máy chà sàn',
    sampleKeywordsZh: ['温州苍南 食品软包装袋 定制厂家', '山东高密 劳保鞋手套源头工厂'],
    wholesaleMarketOrZoneZh: '苍南龙港印刷包装城 / 高密安防劳保产业园',
  },

  // CN07 — Automotive/EV, Agriculture & HORECA Equipment
  {
    id: 'cq-auto-sd-weifang-boxing',
    provinceCode: 'SD',
    provinceZh: '山东省 / 重庆市 / 广东省',
    provinceVi: 'Sơn Đông / Trùng Khánh / Quảng Đông',
    cityZh: '重庆 / 广州 / 潍坊 / 博兴',
    cityVi: 'Trùng Khánh / Quảng Châu / Duy Phường / Bác Hưng',
    clusterZh: '汽摩电动车配件、潍坊农机农资与博兴商用厨具产业带',
    clusterVi: 'Cụm phụ tùng ô tô/xe máy Trùng Khánh, nông cơ Duy Phường & bếp HORECA Bác Hưng',
    teamCodes: ['CN07'],
    specialtyZh: '汽车摩托车配件、温室大棚农机具、商用不锈钢冰箱灶具与酒店餐饮设备',
    specialtyVi:
      'Phụ tùng ô tô/xe máy/xe điện, máy & vật tư nông nghiệp, bếp inox nhà hàng khách sạn',
    sampleKeywordsZh: [
      '博兴兴福镇 商用不锈钢厨具厂家',
      '潍坊 农业机械大棚设备工厂',
      '广州陈田 汽车配件厂家',
    ],
    wholesaleMarketOrZoneZh: '山东博兴兴福国际厨具城 / 广州永福汽配城 / 重庆汽摩工业园',
  },

  // CN08 — Textiles, Apparel, Footwear, Bags & Baby Products
  {
    id: 'gd-guangzhou-zj-keqiao-fj-jinjiang',
    provinceCode: 'GD',
    provinceZh: '广东省 / 浙江省 / 福建省',
    provinceVi: 'Quảng Đông / Chiết Giang / Phúc Kiến',
    cityZh: '广州中大狮岭 / 绍兴柯桥 / 泉州晋江',
    cityVi: 'Quảng Châu / Thiệu Hưng / Tấn Giang',
    clusterZh: '中大柯桥纺织面料、广州服装狮岭箱包与晋江鞋业母婴产业带',
    clusterVi: 'Cụm vải Trung Đại/Kha Kiều, may mặc túi xách Quảng Châu & giày dép Tấn Giang',
    teamCodes: ['CN08'],
    specialtyZh: '针织梭织面料辅料、男女童装OEM、狮岭白沟箱包、晋江运动鞋与母婴推车用品',
    specialtyVi: 'Vải & phụ liệu may, quần áo OEM, túi xách balo, giày dép Tấn Giang & đồ mẹ bé',
    sampleKeywordsZh: [
      '绍兴柯桥 面料源头厂家',
      '广州狮岭 箱包双肩包定制工厂',
      '泉州晋江 运动鞋代工厂',
    ],
    wholesaleMarketOrZoneZh: '广州中大轻纺城 / 绍兴柯桥中国轻纺城 / 花都狮岭皮革皮具城',
  },

  // CN09 — Cosmetics, Medical, Toys, Stationery, Sports, Pet & Gifts
  {
    id: 'zj-yiwu-gd-chenghai-baiyun',
    provinceCode: 'ZJ',
    provinceZh: '浙江省 / 广东省 / 江苏省',
    provinceVi: 'Chiết Giang / Quảng Đông / Giang Tô',
    cityZh: '浙江义乌 / 汕头澄海 / 广州白云 / 江苏丹阳',
    cityVi: 'Nghĩa Ô / Trừng Hải – Sán Đầu / Quảng Châu / Đan Dương',
    clusterZh: '义乌文体宠物礼品、澄海玩具、白云美妆与江苏医疗耗材产业带',
    clusterVi:
      'Cụm quà tặng/VPP/thú cưng Nghĩa Ô, đồ chơi Trừng Hải, mỹ phẩm Quảng Châu & y tế Giang Tô',
    teamCodes: ['CN09'],
    specialtyZh: '玩具益智、办公文具、体育健身、宠物用品、广告节庆礼品饰品、护肤包材与医疗耗材',
    specialtyVi:
      'Đồ chơi, văn phòng phẩm, thể thao, thú cưng, quà tặng quảng cáo, mỹ phẩm & vật tư y tế',
    sampleKeywordsZh: [
      '义乌 促销礼品办公文具 源头厂家',
      '汕头澄海 塑料益智玩具工厂',
      '广州白云 美妆护肤OEM工厂',
    ],
    wholesaleMarketOrZoneZh: '义乌国际商贸城一至五区 / 汕头澄海宝奥国际玩具城 / 广州美博城',
  },
] as const;

export function getClustersForCnTeam(
  teamCode?: CnTeamCode | string | null,
  searchQuery?: string,
): CnIndustrialClusterEntry[] {
  const q = searchQuery?.trim().toLowerCase() ?? '';
  const filtered = CN_INDUSTRIAL_CLUSTERS.filter((cluster) => {
    const matchesTeam = !teamCode || (cluster.teamCodes as readonly string[]).includes(teamCode);
    if (!matchesTeam) return false;
    if (!q) return true;
    const hay = [
      cluster.provinceZh,
      cluster.provinceVi,
      cluster.cityZh,
      cluster.cityVi,
      cluster.clusterZh,
      cluster.clusterVi,
      cluster.specialtyZh,
      cluster.specialtyVi,
      ...cluster.sampleKeywordsZh,
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });
  return filtered;
}

export function getProvincesForCnTeam(
  teamCode?: CnTeamCode | string | null,
  region?: CnMacroRegion | 'ALL',
  searchQuery?: string,
): CnProvinceDirectoryEntry[] {
  const q = searchQuery?.trim().toLowerCase() ?? '';
  const list = CN_PROVINCES.filter((prov) => {
    if (region && region !== 'ALL' && prov.region !== region) return false;
    if (!q) return true;
    const hay = [
      prov.nameZh,
      prov.nameVi,
      prov.nameEn,
      prov.keyCitiesZh,
      prov.keyCitiesVi,
      prov.focusProductsZh,
      prov.focusProductsVi,
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });

  if (!teamCode) return [...list];

  // Sort matching-team provinces to the top while keeping all 31 searchable!
  return [...list].sort((a, b) => {
    const aHit = (a.teamCodes as readonly string[]).includes(teamCode) ? 0 : 1;
    const bHit = (b.teamCodes as readonly string[]).includes(teamCode) ? 0 : 1;
    return aHit - bHit;
  });
}

/**
 * Auto-generates Chinese search keywords for 1688 / Alibaba / Baidu (PDF Page 9).
 */
export function buildSuggestedChineseKeywords(input: {
  productNameZh?: string | null;
  productNameVi?: string | null;
  categoryNameZh?: string | null;
  specs?: readonly NormalizedBilingualSpec[];
  topClusterCityZh?: string | null;
}): string[] {
  const baseName = (
    input.productNameZh?.trim() ||
    input.categoryNameZh?.trim() ||
    input.productNameVi?.trim() ||
    ''
  ).trim();
  if (!baseName) return [];

  const specTokens = (input.specs ?? [])
    .map((s) => (s.valueZh?.trim() || s.valueVi?.trim() || '').trim())
    .filter(Boolean)
    .slice(0, 3);

  const cityPrefix = input.topClusterCityZh?.split('/')[0]?.trim() ?? '';

  const candidates = [
    baseName,
    specTokens.length > 0 ? `${baseName} ${specTokens.join(' ')}` : null,
    cityPrefix ? `${cityPrefix} ${baseName} 厂家` : null,
    `${baseName} 源头工厂`,
    `${baseName} 定制OEM 批发`,
  ].filter((v): v is string => Boolean(v && v.trim()));

  return [...new Set(candidates)];
}

// Check free text as well as the structured handoff. Never interpolate the target or customer profile.
export function unsafeFactoryInquiry(value: string): boolean {
  const text = value
    .normalize('NFKC')
    .replace(/[\u200b-\u200d\ufeff]/gu, '')
    .toLowerCase();
  return /@|https?:\/\/|www\.|zalo|wechat|weixin|微信|电话|联系方式|sđt|số điện thoại|liên hệ|(?:\+?\d[\d ().-]{7,}\d)|giá\s*(?:mục tiêu|mong muốn|dự kiến|tối đa|vốn|gốc)|ngân sách|target\s*(?:unit\s*)?price|budget|目标价|预期价|预算|限价|底价|成本价|(?:[$¥￥₫]|cny|usd|vnd|rmb|人民币)\s*\d|\d\s*(?:[$¥￥₫]|cny|usd|vnd|rmb|元|đồng|đ\b)/iu.test(
    text,
  );
}

export function buildFactoryInquiryTemplate(input: {
  productNameZh?: string | null;
  productNameVi?: string | null;
  quantity?: number | null;
  unit?: string | null;
  specs?: readonly NormalizedBilingualSpec[];
  technicalNotes?: string | null;
}): { zh: string; vi: string } {
  const safe = (v?: string | null) => (v?.trim() && !unsafeFactoryInquiry(v) ? v.trim() : '');
  const zhName = safe(input.productNameZh),
    viName = safe(input.productNameVi);
  const unit = safe(input.unit);
  const zhUnit =
    (
      { cái: '个', chiếc: '件', bộ: '套', hộp: '盒', đôi: '双', pcs: '件' } as Record<
        string,
        string
      >
    )[unit.toLowerCase()] ||
    unit ||
    '件';
  const specs = (input.specs ?? []).filter(
    (s) =>
      ![s.key, s.labelVi, s.labelZh, s.valueVi, s.valueZh, s.unit].some(
        (v) => v && unsafeFactoryInquiry(v),
      ),
  );
  const line = (label: string, value: string, unit?: string, separator = ': ') =>
    label +
    separator +
    value +
    (unit && !value.toLowerCase().endsWith(unit.toLowerCase()) ? ' ' + unit : '');
  const [viNotes, zhNotes] = (input.technicalNotes ?? '').split(/\r?\n中文 · /u).map((block) =>
    block
      .split(/[\r\n;；]+/u)
      .map(safe)
      .filter(Boolean)
      .join('\n'),
  );
  const zh = [
    '您好！我们是 CVC 中越商贸对接团队，请协助报价。',
    '产品名称：' + (zhName || viName || '定制采购产品'),
    '采购数量：' +
      (input.quantity ? input.quantity + ' ' + zhUnit : '数量待定，请按起订量（MOQ）阶梯报价'),
    ...specs.map((s) => line(s.labelZh || s.labelVi, s.valueZh || s.valueVi, s.unit, '：')),
    ...(zhNotes || viNotes ? ['补充要求：' + (zhNotes || viNotes)] : []),
    '请确认能否提供样品、按要求包装及印刷标志，并分列样品、包装和印刷费用。',
    '请提供产品实拍图、型号、规格书、人民币单价（CNY）、起订量（MOQ）、是否含税、生产周期、交货条件（EXW/FOB）及地点、付款方式、质保和报价有效期。若有规格差异，请逐项注明。',
    '请一并提供贵公司全称和公司简介或营业执照，谢谢！',
  ].join('\n');
  const vi = [
    'Xin chào, chúng tôi là đội kết nối thương mại Việt – Trung của CVC. Mong quý công ty báo giá cho nhu cầu sau.',
    'Sản phẩm: ' + (viName || zhName || 'Sản phẩm theo yêu cầu'),
    'Số lượng: ' +
      (input.quantity
        ? input.quantity.toLocaleString('vi-VN') + ' ' + (unit || 'đơn vị')
        : 'Chưa xác định, xin báo giá theo bậc MOQ'),
    ...specs.map((s) => line(s.labelVi, s.valueVi, s.unit)),
    ...(viNotes || zhNotes ? ['Yêu cầu bổ sung: ' + (viNotes || zhNotes)] : []),
    'Vui lòng xác nhận khả năng gửi mẫu, đóng gói theo yêu cầu và in logo. Xin báo riêng phí từng khoản.',
    'Vui lòng gửi ảnh thực tế, model, tài liệu kỹ thuật, đơn giá CNY, số lượng tối thiểu (MOQ), giá đã gồm thuế hay chưa, thời gian sản xuất, điều kiện (EXW/FOB) và địa điểm giao hàng, cách thanh toán, bảo hành và hiệu lực báo giá. Nếu thông số khác yêu cầu, xin nêu rõ từng điểm.',
    'Xin gửi kèm tên đầy đủ của công ty và hồ sơ giới thiệu hoặc giấy phép kinh doanh. Cảm ơn quý công ty!',
  ].join('\n');
  return { zh, vi };
}

export interface FastReQuoteLastQuote {
  quotedAt?: string | Date | null;
  quantity?: number | null;
  unit?: string | null;
  unitPriceCny?: string | number | null;
  leadTimeDays?: number | null;
}

/**
 * H5.4 — "Hỏi lại giá nhanh theo thời điểm (快速重新询价)" message generator.
 * Reuses 100% of the previously stored Chinese specs & sample images and only
 * asks the factory for today's CNY unit price + current lead time. Contains
 * zero customer PII (no buyer name/phone/Zalo/email), only normalization data.
 */
export function buildFastReQuoteTemplate(input: {
  productNameZh?: string | null;
  productNameVi?: string | null;
  supplierNameZh?: string | null;
  quantity?: number | null;
  unit?: string | null;
  specs?: readonly NormalizedBilingualSpec[];
  technicalNotes?: string | null;
  imageCount?: number | null;
  lastQuote?: FastReQuoteLastQuote | null;
}): { zh: string; vi: string } {
  const prodZh = input.productNameZh?.trim() || input.productNameVi?.trim() || '定制采购产品';
  const prodVi =
    input.productNameVi?.trim() || input.productNameZh?.trim() || 'Sản phẩm theo yêu cầu';
  const unitZh = input.unit?.trim() || '件';
  const unitVi = input.unit?.trim() || 'đơn vị';
  const qtyZh = input.quantity
    ? `${input.quantity.toLocaleString('en-US')} ${unitZh}`
    : '按最新起订量(MOQ)阶梯报价';
  const qtyVi = input.quantity
    ? `${input.quantity.toLocaleString('vi-VN')} ${unitVi}`
    : 'Theo bậc MOQ mới nhất';

  const specsZh =
    input.specs && input.specs.length > 0
      ? input.specs
          .map(
            (s) =>
              `${s.labelZh || s.labelVi}：${s.valueZh || s.valueVi}${s.unit ? ` ${s.unit}` : ''}`,
          )
          .join('；')
      : '按上次确认的参数（无需重复填写）';
  const specsVi =
    input.specs && input.specs.length > 0
      ? input.specs.map((s) => `${s.labelVi}: ${s.valueVi}${s.unit ? ` ${s.unit}` : ''}`).join('; ')
      : 'Theo thông số đã chốt lần trước (không cần nhập lại)';

  const last = input.lastQuote;
  const lastDate = last?.quotedAt
    ? new Date(last.quotedAt).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' })
    : null;
  const lastDateVi = last?.quotedAt
    ? new Date(last.quotedAt).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
    : null;
  const lastPrice = last?.unitPriceCny != null ? `¥${last.unitPriceCny}` : null;
  const lastQty = last?.quantity ? `${last.quantity.toLocaleString('en-US')} ${unitZh}` : null;

  const referenceZh = [
    lastDate ? `上次询价日期：${lastDate}` : null,
    lastQty ? `上次数量：${lastQty}` : null,
    lastPrice ? `上次单价：${lastPrice} CNY` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const referenceVi = [
    lastDateVi ? `Lần hỏi trước: ${lastDateVi}` : null,
    last?.quantity ? `Số lượng trước: ${last.quantity.toLocaleString('vi-VN')} ${unitVi}` : null,
    lastPrice ? `Đơn giá trước: ${lastPrice} CNY` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const imagesZh =
    input.imageCount && input.imageCount > 0
      ? `• 参考图片：沿用上次已发送的 ${input.imageCount} 张样品图（无需重新上传）`
      : null;
  const imagesVi =
    input.imageCount && input.imageCount > 0
      ? `• Ảnh mẫu: dùng lại ${input.imageCount} ảnh đã gửi lần trước (không cần gửi lại)`
      : null;

  const notesZh = input.technicalNotes?.trim()
    ? `• 补充要求（保持不变）：${input.technicalNotes.trim()}`
    : null;
  const notesVi = input.technicalNotes?.trim()
    ? `• Yêu cầu bổ sung (giữ nguyên): ${input.technicalNotes.trim()}`
    : null;

  const greetingZh = input.supplierNameZh?.trim()
    ? `${input.supplierNameZh.trim()}您好，`
    : '您好，';

  const zh = [
    `${greetingZh}我们之前已就以下产品向贵司询价${referenceZh ? `（${referenceZh}）` : ''}。`,
    '现越南客户有新的采购计划，请按原已确认参数再次报价：',
    `• 产品名称：${prodZh}`,
    `• 本次采购数量：${qtyZh}`,
    `• 产品规格（沿用上次参数）：${specsZh}`,
    ...(imagesZh ? [imagesZh] : []),
    ...(notesZh ? [notesZh] : []),
    '请仅回复以下两项即可：① 今日最新单价（CNY，注明含税/不含税及 EXW/FOB）；② 当前生产交期（天）。如参数无变化无需重复填写，谢谢！',
  ].join('\n');

  const vi = [
    `Xin chào${input.supplierNameZh?.trim() ? ` ${input.supplierNameZh.trim()}` : ''}, chúng tôi đã từng hỏi giá sản phẩm dưới đây${referenceVi ? ` (${referenceVi})` : ''}.`,
    'Hiện khách hàng Việt Nam có kế hoạch mua mới, vui lòng báo lại theo đúng thông số đã chốt:',
    `• Sản phẩm: ${prodVi}`,
    `• Số lượng cần hỏi hôm nay: ${qtyVi}`,
    `• Thông số (giữ nguyên lần trước): ${specsVi}`,
    ...(imagesVi ? [imagesVi] : []),
    ...(notesVi ? [notesVi] : []),
    'Quý công ty chỉ cần trả lời 2 mục: ① Đơn giá CNY mới hôm nay (ghi rõ 含税/不含税 và EXW/FOB); ② Thời gian giao hàng hiện tại (ngày). Nếu thông số không đổi thì không cần nhập lại, xin cảm ơn!',
  ].join('\n');

  return { zh, vi };
}
