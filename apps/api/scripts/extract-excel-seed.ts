/**
 * H3.1 — Extract the real product catalogue embedded in
 * `docs/demo sản phẩm mua hộ bán giùm.xlsx` into a deterministic seed file:
 *
 *   - 40 categories from the `Ngành hàng` sheet (slug / VI / EN / ZH /
 *     keywords / CN sourcing team `CN01..CN09`).
 *   - Every product row of the 40 product sheets (name, internal CNY cost,
 *     supplier, technical specs, options, packaging notes).
 *   - All embedded images from `xl/media/*` mapped to their exact
 *     `(sheet, row)` anchor, normalised to WebP + thumbnail under
 *     `apps/web/public/seed/excel/`.
 *   - Category-level fallback artwork so a product card can never render a
 *     broken image.
 *
 * The script is standalone and idempotent: run it any time the Excel changes,
 * then re-run the API seed. It writes `prisma/seed-data/excel-catalog.json`.
 *
 * Usage (from repo root):
 *   pnpm --filter api seed:extract:excel
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';

import ExcelJS from 'exceljs';
import sharp from 'sharp';

const ROOT = path.resolve(__dirname, '../../..');
const SOURCE_XLSX = path.join(ROOT, 'docs', 'demo sản phẩm mua hộ bán giùm.xlsx');
const OUT_JSON = path.join(ROOT, 'apps/api/prisma/seed-data/excel-catalog.json');
const PUBLIC_PRODUCTS_DIR = path.join(ROOT, 'apps/web/public/seed/excel/products');
const PUBLIC_PREFIX = '/seed/excel/products';
const IMAGE_MAIN_WIDTH = 1200;
const IMAGE_THUMB_WIDTH = 400;
const DEFAULT_FX_CNY_VND = 3600;

type CategoryMeta = {
  nameZh: string;
  nameEn: string;
  keywords: string[];
  cnTeamCode: string;
};

type ProductSpec = { label: string; value: string };
type ProductOption = { label: string; values: string[] };
type ImageRef = {
  src: string;
  thumb: string;
  source: 'excel' | 'category' | 'placeholder';
  imageId?: number;
};

type ExcelProduct = {
  sku: string;
  name: string;
  categorySlug: string;
  sheetName: string;
  rowIndex: number;
  costPriceCny: number | null;
  supplierName: string | null;
  moq: number;
  leadTimeDays: number;
  spec: string;
  description: string;
  specs: ProductSpec[];
  options: ProductOption[];
  packagingInfo: string | null;
  deliveryInfo: string | null;
  certificationInfo: string | null;
  images: ImageRef[];
  costNote: string | null;
};

type ExcelCategory = {
  sortIndex: number;
  name: string;
  slug: string;
  nameZh: string;
  nameEn: string;
  keywords: string[];
  cnTeamCode: string;
  sheetName: string;
  productCount: number;
  imageCount: number;
  placeholderImage: string;
};

type ExcelSupplier = {
  name: string;
  productCount: number;
  sampleSkus: string[];
};

type ExcelCatalogFile = {
  version: 1;
  generatedAt: string;
  source: string;
  fx: { currency: 'CNY'; defaultRate: number };
  categories: ExcelCategory[];
  suppliers: ExcelSupplier[];
  products: ExcelProduct[];
  stats: {
    categories: number;
    products: number;
    suppliers: number;
    embeddedImagesTotal: number;
    embeddedImagesProcessed: number;
    productsWithEmbeddedImage: number;
    productsUsingCategoryImage: number;
    productsUsingPlaceholder: number;
    failedImages: number;
  };
};

/**
 * The Vietnamese names below are the exact 40 rows of the `Ngành hàng` sheet
 * (row 4 → row 43). The English / Chinese labels, search keywords and the
 * Chinese sourcing team mapping (Phase H5) are curated here once.
 */
const CATEGORY_META: Record<string, CategoryMeta> = {
  'Đèn thành phẩm': {
    nameEn: 'Finished Lighting',
    nameZh: '成品灯具',
    keywords: ['đèn pha', 'đèn năng lượng mặt trời', 'đèn đường', 'đèn led', 'đèn xách tay'],
    cnTeamCode: 'CN01',
  },
  'Linh kiện đèn': {
    nameEn: 'Lighting Components',
    nameZh: '灯具配件',
    keywords: ['chip led', 'driver', 'bóng đèn', 'tấm pin mặt trời', 'linh kiện đèn'],
    cnTeamCode: 'CN01',
  },
  'Đồ điện': {
    nameEn: 'Electrical Equipment',
    nameZh: '电气设备',
    keywords: ['ổ cắm', 'cầu dao', 'dây điện', 'quạt điện', 'thiết bị điện'],
    cnTeamCode: 'CN01',
  },
  'Pin, ắc quy & năng lượng': {
    nameEn: 'Batteries & Energy',
    nameZh: '电池与新能源',
    keywords: ['pin lithium', 'ắc quy', 'trạm điện', 'pin mặt trời', 'lưu trữ điện'],
    cnTeamCode: 'CN02',
  },
  'Điện tử & linh kiện': {
    nameEn: 'Electronics & Components',
    nameZh: '电子元器件',
    keywords: ['mạch điện', 'cảm biến', 'linh kiện điện tử', 'module', 'bo mạch'],
    cnTeamCode: 'CN02',
  },
  'Điện thoại, máy tính & phụ kiện': {
    nameEn: 'Phones, Computers & Accessories',
    nameZh: '手机电脑配件',
    keywords: ['sạc dự phòng', 'cáp sạc', 'ốp lưng', 'bàn phím', 'phụ kiện máy tính'],
    cnTeamCode: 'CN02',
  },
  'Âm thanh, hình ảnh & nhiếp ảnh': {
    nameEn: 'Audio, Visual & Photography',
    nameZh: '音视频摄影',
    keywords: ['loa bluetooth', 'camera', 'tai nghe', 'thiết bị âm thanh', 'nhiếp ảnh'],
    cnTeamCode: 'CN02',
  },
  'An ninh, giám sát & nhà thông minh': {
    nameEn: 'Security, Surveillance & Smart Home',
    nameZh: '安防智能家居',
    keywords: ['camera ip', 'báo cháy', 'khóa thông minh', 'nhà thông minh', 'giám sát'],
    cnTeamCode: 'CN02',
  },
  'Điện gia dụng': {
    nameEn: 'Home Appliances',
    nameZh: '家用电器',
    keywords: ['quạt điện', 'nồi cơm', 'máy lọc nước', 'máy hút bụi', 'gia dụng'],
    cnTeamCode: 'CN03',
  },
  'Gia dụng & đồ dùng nhà bếp': {
    nameEn: 'Kitchenware & Household',
    nameZh: '厨房家居用品',
    keywords: ['chảo chống dính', 'hộp thực phẩm', 'bình giữ nhiệt', 'dao kéo', 'nhà bếp'],
    cnTeamCode: 'CN03',
  },
  'Nội thất & trang trí': {
    nameEn: 'Furniture & Decor',
    nameZh: '家具装饰',
    keywords: ['bàn ghế', 'kệ', 'tủ', 'đồ trang trí', 'nội thất'],
    cnTeamCode: 'CN03',
  },
  'Vật liệu xây dựng & hoàn thiện': {
    nameEn: 'Building Materials',
    nameZh: '建材',
    keywords: ['gạch', 'xi măng', 'sơn', 'đá ốp lát', 'vật liệu xây dựng'],
    cnTeamCode: 'CN04',
  },
  'Cửa, kính & phụ kiện': {
    nameEn: 'Doors, Glass & Fittings',
    nameZh: '门窗玻璃五金',
    keywords: ['cửa nhôm', 'kính cường lực', 'phụ kiện cửa', 'cửa cuốn', 'kính'],
    cnTeamCode: 'CN04',
  },
  'Thiết bị phòng tắm & vệ sinh': {
    nameEn: 'Bathroom & Sanitary',
    nameZh: '卫浴洁具',
    keywords: ['sen vòi', 'bồn cầu', 'lavabo', 'thiết bị vệ sinh', 'phòng tắm'],
    cnTeamCode: 'CN04',
  },
  'Máy bơm, van & đường ống': {
    nameEn: 'Pumps, Valves & Pipes',
    nameZh: '泵阀管道',
    keywords: ['máy bơm', 'van công nghiệp', 'đường ống', 'ống nước', 'phụ kiện ống'],
    cnTeamCode: 'CN04',
  },
  'Điện lạnh & thông gió': {
    nameEn: 'HVAC & Ventilation',
    nameZh: '制冷通风',
    keywords: ['điều hòa', 'ống gió', 'quạt thông gió', 'điện lạnh', 'hệ thống lạnh'],
    cnTeamCode: 'CN04',
  },
  'Máy móc công nghiệp & tự động hóa': {
    nameEn: 'Industrial Machinery & Automation',
    nameZh: '工业机械自动化',
    keywords: ['máy cnc', 'robot', 'dây chuyền', 'tự động hóa', 'máy công nghiệp'],
    cnTeamCode: 'CN05',
  },
  'Kim khí, dụng cụ & cơ khí': {
    nameEn: 'Hardware, Tools & Metalwork',
    nameZh: '五金工具',
    keywords: ['máy khoan', 'bu lông', 'dụng cụ', 'kim khí', 'cơ khí'],
    cnTeamCode: 'CN04',
  },
  'Nguyên vật liệu sản xuất': {
    nameEn: 'Production Materials',
    nameZh: '生产原材料',
    keywords: ['hạt nhựa', 'thép', 'nhôm', 'nguyên liệu', 'vật tư sản xuất'],
    cnTeamCode: 'CN06',
  },
  'Bao bì, in ấn & đóng gói': {
    nameEn: 'Packaging & Printing',
    nameZh: '包装印刷',
    keywords: ['túi zip', 'thùng carton', 'màng pe', 'in ấn', 'đóng gói'],
    cnTeamCode: 'CN06',
  },
  'Kho vận & nâng hạ': {
    nameEn: 'Warehousing & Lifting',
    nameZh: '仓储搬运',
    keywords: ['xe nâng', 'kệ kho', 'pallet', 'thiết bị nâng hạ', 'kho vận'],
    cnTeamCode: 'CN05',
  },
  'Bảo hộ lao động & PCCC': {
    nameEn: 'PPE & Fire Safety',
    nameZh: '劳保消防',
    keywords: ['mũ bảo hộ', 'bình chữa cháy', 'găng tay', 'bảo hộ lao động', 'pccc'],
    cnTeamCode: 'CN06',
  },
  'Ô tô, xe máy, xe điện & phụ tùng': {
    nameEn: 'Vehicles & Parts',
    nameZh: '汽摩电动配件',
    keywords: ['phụ tùng ô tô', 'xe máy', 'xe điện', 'lốp xe', 'phụ tùng'],
    cnTeamCode: 'CN07',
  },
  'Nông nghiệp, làm vườn & chăn nuôi': {
    nameEn: 'Agriculture & Garden',
    nameZh: '农业园林畜牧',
    keywords: ['máy cắt cỏ', 'hạt giống', 'dụng cụ làm vườn', 'chăn nuôi', 'nông nghiệp'],
    cnTeamCode: 'CN07',
  },
  'Thực phẩm, đồ uống & nguyên liệu': {
    nameEn: 'Food, Beverage & Ingredients',
    nameZh: '食品饮料原料',
    keywords: ['thực phẩm khô', 'đồ uống', 'nguyên liệu', 'gia vị', 'bánh kẹo'],
    cnTeamCode: 'CN07',
  },
  'Thiết bị nhà hàng & khách sạn': {
    nameEn: 'Restaurant & Hotel Equipment',
    nameZh: '餐饮酒店设备',
    keywords: ['bếp công nghiệp', 'thiết bị nhà hàng', 'khách sạn', 'bàn ghế nhà hàng'],
    cnTeamCode: 'CN07',
  },
  'Dệt may & phụ liệu': {
    nameEn: 'Textiles & Garment Accessories',
    nameZh: '纺织辅料',
    keywords: ['vải', 'chỉ may', 'khóa kéo', 'phụ liệu may mặc', 'dệt may'],
    cnTeamCode: 'CN08',
  },
  'Thời trang, giày dép & túi xách': {
    nameEn: 'Fashion, Footwear & Bags',
    nameZh: '服装鞋包',
    keywords: ['quần áo', 'giày dép', 'túi xách', 'thời trang', 'balo'],
    cnTeamCode: 'CN08',
  },
  'Mỹ phẩm & chăm sóc cá nhân': {
    nameEn: 'Cosmetics & Personal Care',
    nameZh: '美妆个护',
    keywords: ['mỹ phẩm', 'dầu gội', 'kem dưỡng', 'chăm sóc da', 'cá nhân'],
    cnTeamCode: 'CN09',
  },
  'Y tế & chăm sóc sức khỏe': {
    nameEn: 'Medical & Healthcare',
    nameZh: '医疗健康',
    keywords: ['thiết bị y tế', 'khẩu trang', 'dụng cụ y tế', 'sức khỏe', 'y tế'],
    cnTeamCode: 'CN09',
  },
  'Mẹ & bé': {
    nameEn: 'Mother & Baby',
    nameZh: '母婴用品',
    keywords: ['tã bỉm', 'bình sữa', 'đồ sơ sinh', 'mẹ và bé', 'xe đẩy'],
    cnTeamCode: 'CN08',
  },
  'Đồ chơi, mô hình & sưu tầm': {
    nameEn: 'Toys, Models & Collectibles',
    nameZh: '玩具模型',
    keywords: ['đồ chơi trẻ em', 'mô hình', 'xếp hình', 'sưu tầm', 'gấu bông'],
    cnTeamCode: 'CN09',
  },
  'Văn phòng phẩm & giáo dục': {
    nameEn: 'Office & Education',
    nameZh: '办公教育',
    keywords: ['bút', 'sổ tay', 'văn phòng phẩm', 'đồ dùng học tập', 'giáo dục'],
    cnTeamCode: 'CN09',
  },
  'Thể thao, dã ngoại & du lịch': {
    nameEn: 'Sports, Outdoor & Travel',
    nameZh: '运动户外',
    keywords: ['lều cắm trại', 'dụng cụ thể thao', 'dã ngoại', 'du lịch', 'thể thao'],
    cnTeamCode: 'CN09',
  },
  'Thú cưng & phụ kiện': {
    nameEn: 'Pet Supplies',
    nameZh: '宠物用品',
    keywords: ['thức ăn thú cưng', 'đồ chơi thú cưng', 'phụ kiện thú cưng', 'chó mèo'],
    cnTeamCode: 'CN09',
  },
  'Quà tặng, thủ công & lễ hội': {
    nameEn: 'Gifts, Crafts & Festive',
    nameZh: '礼品工艺品',
    keywords: ['quà tặng', 'đồ thủ công', 'trang trí lễ hội', 'quà lưu niệm'],
    cnTeamCode: 'CN09',
  },
  'Quảng cáo, bảng hiệu & trưng bày': {
    nameEn: 'Advertising & Display',
    nameZh: '广告展示',
    keywords: ['biển hiệu', 'standee', 'bảng quảng cáo', 'trưng bày', 'in pp'],
    cnTeamCode: 'CN09',
  },
  'Trang sức, đồng hồ & mắt kính': {
    nameEn: 'Jewelry, Watches & Eyewear',
    nameZh: '珠宝钟表眼镜',
    keywords: ['trang sức', 'đồng hồ', 'mắt kính', 'phụ kiện thời trang', 'kính mát'],
    cnTeamCode: 'CN09',
  },
  'Vệ sinh công nghiệp & môi trường': {
    nameEn: 'Industrial Cleaning & Environment',
    nameZh: '工业清洁环保',
    keywords: ['máy chà sàn', 'hóa chất vệ sinh', 'xử lý môi trường', 'vệ sinh công nghiệp'],
    cnTeamCode: 'CN06',
  },
  Khác: {
    nameEn: 'Others',
    nameZh: '其他',
    keywords: ['tổng hợp', 'khác', 'sản phẩm đa ngành'],
    cnTeamCode: 'CN09',
  },
};

function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function cellText(value: ExcelJS.CellValue): string {
  if (value == null) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    if ('result' in value && value.result != null)
      return cellText(value.result as ExcelJS.CellValue);
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText
        .map((part) => part.text)
        .join('')
        .trim();
    }
    if ('text' in value && typeof value.text === 'string') return value.text.trim();
    if ('error' in value) return '';
  }
  return '';
}

function cellNumber(value: ExcelJS.CellValue): number | null {
  const text = cellText(value)
    .replace(/,/g, '')
    .replace(/[^\d.-]/g, '');
  if (!text) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
}

function noteText(cell: ExcelJS.Cell): string | null {
  const note = cell.note;
  if (!note) return null;
  if (typeof note === 'string') return note.trim() || null;
  if (typeof note === 'object' && Array.isArray(note.texts)) {
    const text = note.texts
      .map((part) => cellText(part.text as ExcelJS.CellValue))
      .join('\n')
      .trim();
    return text || null;
  }
  return null;
}

const HEADING_RE =
  /^(tên sản phẩm|linh kiện(,\s*phụ kiện,\s*vật tư)?|thành phẩm|giá vốn.*|danh mục.*)$/i;

function parseSpecs(raw: string, note: string | null): ProductSpec[] {
  const lines = `${raw}\n${note ?? ''}`
    .split(/\r?\n/)
    .map((line) => line.replace(/^[\s•\-–]+/, '').trim())
    .filter(Boolean);
  const specs: ProductSpec[] = [];
  const usedLabels = new Map<string, number>();
  const seenValues = new Set<string>();
  for (const line of lines) {
    if (HEADING_RE.test(line)) continue;
    const match = line.match(/^([^:：]{1,80})[:：]\s*(.+)$/);
    let label = match ? match[1].trim() : 'Thông tin';
    let value = (match ? match[2] : line).trim();
    value = value.replace(/\s+/g, ' ').slice(0, 255);
    if (!value) continue;
    // Column G and the cell note often carry the same spec lines (the note adds
    // a label such as "Đóng gói" but keeps the value). Skip exact duplicates on
    // the value so product detail pages don't repeat every spec twice.
    const valueKey = value.toLocaleLowerCase('vi');
    if (seenValues.has(valueKey)) continue;
    seenValues.add(valueKey);
    label = label.replace(/\s+/g, ' ').slice(0, 100);
    const seen = usedLabels.get(label) ?? 0;
    usedLabels.set(label, seen + 1);
    if (seen > 0) label = `${label} (${seen + 1})`.slice(0, 100);
    specs.push({ label, value });
    if (specs.length >= 40) break;
  }
  return specs;
}

function parseOptions(specs: ProductSpec[]): ProductOption[] {
  const options: ProductOption[] = [];
  const seen = new Set<string>();
  const optionLabels = /công suất|dung tích|kích thước|điện áp|số led|số mức|màu sắc|quang thông/i;
  for (const spec of specs) {
    if (!optionLabels.test(spec.label)) continue;
    const candidates = spec.value
      .split(/\s*[/|]\s*|\s+hoặc\s+/i)
      .map((part) => part.trim())
      .filter((part) => part.length >= 1 && part.length <= 60);
    if (candidates.length < 2 || candidates.length > 12) continue;
    const label = spec.label.replace(/\s*\(\d+\)$/, '');
    if (seen.has(label)) continue;
    seen.add(label);
    options.push({ label, values: [...new Set(candidates)] });
    if (options.length >= 5) break;
  }
  return options;
}

function parseMoq(specs: ProductSpec[]): number {
  for (const spec of specs) {
    const match = spec.value.match(/(\d{1,5})\s*(?:cái|chiếc|bộ|pcs|hộp|thùng)\b/i);
    if (match) {
      const value = Number(match[1]);
      if (Number.isInteger(value) && value >= 1 && value <= 100_000) return value;
    }
  }
  return 50;
}

function buildPackagingInfo(specs: ProductSpec[]): string | null {
  const lines = specs
    .filter((spec) =>
      /đóng gói|thùng|hộp|số lượng\/thùng|khối lượng cả bì/i.test(spec.label + spec.value),
    )
    .map((spec) => (spec.label === 'Thông tin' ? spec.value : `${spec.label}: ${spec.value}`));
  return lines.length ? lines.join('\n').slice(0, 1000) : null;
}

function buildDeliveryInfo(specs: ProductSpec[], note: string | null): string | null {
  const lines = [
    ...specs
      .filter((spec) => /exw|fob|cif|ddp|vận chuyển|giao hàng|thuế/i.test(spec.label + spec.value))
      .map((spec) => (spec.label === 'Thông tin' ? spec.value : `${spec.label}: ${spec.value}`)),
    ...(note && /exw|fob|cif|ddp|vận chuyển|giao hàng|thuế/i.test(note) ? [note] : []),
  ];
  return lines.length ? lines.join('\n').slice(0, 1000) : null;
}

function buildCertificationInfo(specs: ProductSpec[]): string | null {
  const lines = specs
    .filter((spec) =>
      /chứng nhận|certificate|certification|rohs|\bce\b|\biso\b|fda/i.test(
        spec.label + ' ' + spec.value,
      ),
    )
    .map((spec) => (spec.label === 'Thông tin' ? spec.value : `${spec.label}: ${spec.value}`));
  return lines.length ? lines.join('\n').slice(0, 1000) : null;
}

function buildSummary(specs: ProductSpec[]): string {
  const summary = specs
    .slice(0, 6)
    .map((spec) => (spec.label === 'Thông tin' ? spec.value : `${spec.label}: ${spec.value}`))
    .join(' • ');
  return summary.slice(0, 500);
}

async function writeWebp(input: Buffer, fileBase: string): Promise<void> {
  const sharpInput = sharp(input, { failOn: 'none' }).rotate();
  await sharpInput
    .clone()
    .resize({
      width: IMAGE_MAIN_WIDTH,
      height: IMAGE_MAIN_WIDTH,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .webp({ quality: 82 })
    .toFile(`${fileBase}.webp`);
  await sharpInput
    .clone()
    .resize({ width: IMAGE_THUMB_WIDTH, height: IMAGE_THUMB_WIDTH, fit: 'cover' })
    .webp({ quality: 76 })
    .toFile(`${fileBase}-thumb.webp`);
}

function placeholderSvg(name: string, index: number): string {
  const palettes = [
    ['#0f766e', '#115e59'],
    ['#1d4ed8', '#1e3a8a'],
    ['#b45309', '#7c2d12'],
    ['#7e22ce', '#4c1d95'],
    ['#be123c', '#881337'],
  ];
  const [from, to] = palettes[index % palettes.length];
  const words = name.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (`${current} ${word}`.trim().length > 22 && current) {
      lines.push(current);
      current = word;
    } else {
      current = `${current} ${word}`.trim();
    }
  }
  if (current) lines.push(current);
  const text = lines
    .slice(0, 3)
    .map(
      (line, idx) =>
        `<text x="600" y="${390 + idx * 72}" text-anchor="middle" font-family="Arial, sans-serif" font-size="56" font-weight="700" fill="#ffffff">${escapeXml(line)}</text>`,
    )
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>
  <rect width="1200" height="900" fill="url(#g)"/>
  <circle cx="1040" cy="120" r="260" fill="#ffffff" opacity="0.07"/>
  <circle cx="140" cy="820" r="300" fill="#ffffff" opacity="0.06"/>
  <text x="600" y="250" text-anchor="middle" font-family="Arial, sans-serif" font-size="34" letter-spacing="10" fill="#ffffff" opacity="0.8">CVC CATALOG</text>
  ${text}
  <text x="600" y="650" text-anchor="middle" font-family="Arial, sans-serif" font-size="30" fill="#ffffff" opacity="0.72">Sản phẩm đang cập nhật ảnh thực tế</text>
</svg>`;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

async function writePlaceholder(
  name: string,
  index: number,
  categorySlug: string,
): Promise<ImageRef> {
  const dir = path.join(PUBLIC_PRODUCTS_DIR, categorySlug);
  await fs.mkdir(dir, { recursive: true });
  const base = path.join(dir, 'placeholder');
  const svg = Buffer.from(placeholderSvg(name, index));
  try {
    await writeWebp(svg, base);
  } catch {
    const fallback = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900"><rect width="1200" height="900" fill="#0f766e"/></svg>`;
    await writeWebp(Buffer.from(fallback), base);
  }
  return {
    src: `${PUBLIC_PREFIX}/${categorySlug}/placeholder.webp`,
    thumb: `${PUBLIC_PREFIX}/${categorySlug}/placeholder-thumb.webp`,
    source: 'placeholder',
  };
}

async function main(): Promise<void> {
  console.log(`[H3.1] Reading ${SOURCE_XLSX}`);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(SOURCE_XLSX);

  const categorySheet = workbook.worksheets[0];
  if (!categorySheet) throw new Error('Workbook has no category sheet.');

  const categoryRows: string[] = [];
  for (let row = 4; row <= 43; row += 1) {
    const name = cellText(categorySheet.getRow(row).getCell(1).value);
    if (name && !HEADING_RE.test(name)) categoryRows.push(name);
  }
  if (categoryRows.length !== 40) {
    throw new Error(`Expected 40 category rows, found ${categoryRows.length}.`);
  }

  const productSheets = workbook.worksheets.slice(1);
  if (productSheets.length !== 40) {
    throw new Error(`Expected 40 product sheets, found ${productSheets.length}.`);
  }

  await fs.rm(PUBLIC_PRODUCTS_DIR, { recursive: true, force: true });
  await fs.mkdir(path.join(PUBLIC_PRODUCTS_DIR, '_shared'), { recursive: true });

  const media =
    (workbook.model as unknown as { media?: Array<{ buffer?: Buffer; extension?: string }> })
      .media ?? [];
  console.log(`[H3.1] Embedded media in workbook: ${media.length}`);

  const imagePaths = new Map<number, { src: string; thumb: string }>();
  const failedImages: number[] = [];
  for (let imageId = 0; imageId < media.length; imageId += 1) {
    const buffer = media[imageId]?.buffer;
    if (!buffer) {
      failedImages.push(imageId);
      continue;
    }
    const base = path.join(PUBLIC_PRODUCTS_DIR, '_shared', `image-${imageId + 1}`);
    try {
      await writeWebp(buffer, base);
      imagePaths.set(imageId, {
        src: `${PUBLIC_PREFIX}/_shared/image-${imageId + 1}.webp`,
        thumb: `${PUBLIC_PREFIX}/_shared/image-${imageId + 1}-thumb.webp`,
      });
    } catch (error) {
      console.warn(
        `[H3.1] Image ${imageId + 1} failed:`,
        error instanceof Error ? error.message : error,
      );
      failedImages.push(imageId);
    }
  }

  const categories: ExcelCategory[] = [];
  const products: ExcelProduct[] = [];
  const supplierCounts = new Map<string, { count: number; skus: string[] }>();
  const categoryImageIds = new Map<string, Set<number>>();
  let productsWithEmbeddedImage = 0;
  let productsUsingCategoryImage = 0;
  let productsUsingPlaceholder = 0;

  for (let sheetIndex = 0; sheetIndex < productSheets.length; sheetIndex += 1) {
    const sheet = productSheets[sheetIndex];
    const categoryName = categoryRows[sheetIndex];
    const categorySlug = slugify(categoryName);
    const meta = CATEGORY_META[categoryName] ?? {
      nameEn: categoryName,
      nameZh: categoryName,
      keywords: [categoryName],
      cnTeamCode: 'CN09',
    };

    const imagesByRow = new Map<number, number[]>();
    for (const image of sheet.getImages()) {
      const row = image.range.tl.nativeRow + 1;
      const list = imagesByRow.get(row) ?? [];
      list.push(image.imageId);
      imagesByRow.set(row, list);
    }

    const sheetProducts: ExcelProduct[] = [];
    for (let rowIndex = 8; rowIndex <= sheet.rowCount; rowIndex += 1) {
      const row = sheet.getRow(rowIndex);
      const name = cellText(row.getCell(2).value);
      if (!name || HEADING_RE.test(name)) continue;

      const category = categorySlug;
      const note = noteText(row.getCell(2));
      const specs = parseSpecs(cellText(row.getCell(7).value), note);
      const costPriceCny = cellNumber(row.getCell(4).value);
      const supplierName = cellText(row.getCell(6).value) || null;
      const rowImageIds = (imagesByRow.get(rowIndex) ?? []).filter((id) => imagePaths.has(id));
      const images: ImageRef[] = rowImageIds.map((id) => ({
        ...imagePaths.get(id)!,
        source: 'excel' as const,
        imageId: id,
      }));

      if (images.length) {
        productsWithEmbeddedImage += 1;
        const known = categoryImageIds.get(categorySlug) ?? new Set<number>();
        for (const id of rowImageIds) known.add(id);
        categoryImageIds.set(categorySlug, known);
      }

      const sku = `CVC-EX-${String(sheetIndex + 1).padStart(2, '0')}-${String(
        sheetProducts.length + 1,
      ).padStart(3, '0')}`;
      const product: ExcelProduct = {
        sku,
        name: name.slice(0, 200),
        categorySlug: category,
        sheetName: sheet.name,
        rowIndex,
        costPriceCny,
        supplierName,
        moq: parseMoq(specs),
        leadTimeDays: 15 + ((sheetIndex + rowIndex) % 5) * 3,
        spec: buildSummary(specs),
        description: specs
          .map((spec) => (spec.label === 'Thông tin' ? spec.value : `${spec.label}: ${spec.value}`))
          .join('\n')
          .slice(0, 5000),
        specs,
        options: parseOptions(specs),
        packagingInfo: buildPackagingInfo(specs),
        deliveryInfo: buildDeliveryInfo(specs, note),
        certificationInfo: buildCertificationInfo(specs),
        images,
        costNote: note,
      };
      sheetProducts.push(product);

      if (supplierName) {
        const entry = supplierCounts.get(supplierName) ?? { count: 0, skus: [] };
        entry.count += 1;
        if (entry.skus.length < 5) entry.skus.push(sku);
        supplierCounts.set(supplierName, entry);
      }
    }

    products.push(...sheetProducts);
    const placeholder = await writePlaceholder(categoryName, sheetIndex, categorySlug);
    categories.push({
      sortIndex: sheetIndex,
      name: categoryName,
      slug: categorySlug,
      nameZh: meta.nameZh,
      nameEn: meta.nameEn,
      keywords: meta.keywords,
      cnTeamCode: meta.cnTeamCode,
      sheetName: sheet.name,
      productCount: sheetProducts.length,
      imageCount: categoryImageIds.get(categorySlug)?.size ?? 0,
      placeholderImage: placeholder.src,
    });
  }

  // Assign category fallback artwork to rows without their own embedded image.
  const productsByCategory = new Map<string, ExcelProduct[]>();
  for (const product of products) {
    const list = productsByCategory.get(product.categorySlug) ?? [];
    list.push(product);
    productsByCategory.set(product.categorySlug, list);
  }
  for (const [categorySlug, list] of productsByCategory) {
    const fallbackIds = [...(categoryImageIds.get(categorySlug) ?? new Set<number>())];
    const placeholder = categories.find(
      (category) => category.slug === categorySlug,
    )?.placeholderImage;
    for (const product of list) {
      if (product.images.length) continue;
      if (fallbackIds.length) {
        product.images = fallbackIds.slice(0, 2).map((id) => ({
          ...imagePaths.get(id)!,
          source: 'category' as const,
          imageId: id,
        }));
        productsUsingCategoryImage += 1;
      } else if (placeholder) {
        product.images = [
          {
            src: placeholder,
            thumb: placeholder.replace(/\.webp$/, '-thumb.webp'),
            source: 'placeholder',
          },
        ];
        productsUsingPlaceholder += 1;
      }
    }
  }

  const suppliers: ExcelSupplier[] = [...supplierCounts.entries()]
    .map(([name, entry]) => ({
      name,
      productCount: entry.count,
      sampleSkus: entry.skus,
    }))
    .sort((a, b) => b.productCount - a.productCount);

  const stats = {
    categories: categories.length,
    products: products.length,
    suppliers: suppliers.length,
    embeddedImagesTotal: media.length,
    embeddedImagesProcessed: imagePaths.size,
    productsWithEmbeddedImage,
    productsUsingCategoryImage,
    productsUsingPlaceholder,
    failedImages: failedImages.length,
  };

  const output: ExcelCatalogFile = {
    version: 1,
    generatedAt: new Date().toISOString(),
    source: path.relative(ROOT, SOURCE_XLSX).replace(/\\/g, '/'),
    fx: { currency: 'CNY', defaultRate: DEFAULT_FX_CNY_VND },
    categories,
    suppliers,
    products,
    stats,
  };

  await fs.mkdir(path.dirname(OUT_JSON), { recursive: true });
  await fs.writeFile(OUT_JSON, `${JSON.stringify(output, null, 2)}\n`, 'utf8');

  const withPrice = products.filter((product) => product.costPriceCny != null).length;
  const withImages = products.filter((product) => product.images.length > 0).length;
  console.log('');
  console.log('=== H3.1 Excel catalogue extraction report ===');
  console.log(`  Categories ............ ${stats.categories}/40`);
  console.log(`  Products .............. ${stats.products} (${withPrice} with CNY cost)`);
  console.log(`  Suppliers ............. ${stats.suppliers}`);
  console.log(
    `  Embedded images ....... ${stats.embeddedImagesProcessed}/${stats.embeddedImagesTotal} normalised to WebP`,
  );
  console.log(`  Products with image ... ${withImages}/${stats.products}`);
  console.log(`    - embedded ......... ${productsWithEmbeddedImage}`);
  console.log(`    - category fallback . ${productsUsingCategoryImage}`);
  console.log(`    - placeholder ....... ${productsUsingPlaceholder}`);
  if (failedImages.length) console.log(`  FAILED image ids ...... ${failedImages.join(', ')}`);
  console.log(`  JSON .................. ${path.relative(ROOT, OUT_JSON)}`);
  console.log(`  WebP images ........... ${path.relative(ROOT, PUBLIC_PRODUCTS_DIR)}`);
  console.log('');
  if (failedImages.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error('[H3.1] Extraction failed:', error);
  process.exit(1);
});
