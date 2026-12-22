// H4.2 — client-side helpers for the 4-part sourcing-request form.
//
// Category suggestions and per-industry spec templates are UX sugar: the API
// always stores whatever the customer actually selects/enters, and staff can
// re-classify later. Keeping the vocabulary here means the form works with the
// flat 40-category catalogue (H3) without extra backend endpoints.

import type { PublicCategoryItem } from '@/features/public/api';

export interface SpecField {
  key: string;
  label: string;
  unit?: string;
}

export interface SpecRow extends SpecField {
  value: string;
  custom?: boolean;
}

export interface CategorySuggestion {
  category: PublicCategoryItem;
  score: number;
  trail: string[];
}

/** Diacritic-insensitive, lowercase text used for matching (đ -> d). */
export function normalizeVi(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\u0111/g, 'd')
    .replace(/\u0110/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Turns a human label into a stable snake-ish key for structuredSpecs. */
export function slugKey(label: string): string {
  return (
    normalizeVi(label)
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'spec'
  );
}

// Common Vietnamese product words mapped to the seeded category slugs. Matching
// is substring-based after normalization, so "đèn pha LED" hits `den-thanh-pham`.
const CATEGORY_KEYWORDS: Record<string, string[]> = {
  'den-thanh-pham': [
    'den',
    'den led',
    'den pha',
    'den ngoai troi',
    'den trang tri',
    'den ban',
    'den tran',
    'den tuyp',
    'den ray',
    'chieu sang',
    'led',
  ],
  'linh-kien-den': ['chip led', 'driver', 'bang den', 'tan nhiet', 'linh kien den'],
  'do-dien': ['o cam', 'cau dao', 'day dien', 'cong tac', 'aptomat', 'quat dien'],
  'dien-gia-dung': [
    'quat',
    'noi com',
    'may loc nuoc',
    'may hut bui',
    'am dien',
    'bep dien',
    'lo vi song',
    'tu lanh',
    'may giat',
    'gia dung',
  ],
  'gia-dung-do-dung-nha-bep': [
    'chao',
    'noi',
    'hop thuc pham',
    'dao keo',
    'nha bep',
    'binh giu nhiet',
    'binh nuoc',
    'ly',
    'coc',
    'hop',
    'thia',
    'dua',
    'khay',
    'do dung nha bep',
  ],
  'bao-bi-in-an-dong-goi': [
    'bao bi',
    'tui zip',
    'thung carton',
    'mang pe',
    'in an',
    'dong goi',
    'nhan',
    'hop giay',
    'tui vai',
    'seal',
    'catalogue',
  ],
  'det-may-phu-lieu': ['vai', 'chi may', 'khoa keo', 'phu lieu may', 'det may', 'nhan mac'],
  'thoi-trang-giay-dep-tui-xach': [
    'quan ao',
    'ao',
    'quan',
    'giay',
    'dep',
    'tui xach',
    'thoi trang',
    'mu',
    'non',
    'that lung',
    'ao khoac',
    'ao mua',
  ],
  'noi-that-trang-tri': ['ban', 'ghe', 'ke', 'tu', 'do trang tri', 'noi that', 'giuong', 'sofa'],
  'my-pham-cham-soc-ca-nhan': [
    'my pham',
    'dau goi',
    'kem duong',
    'cham soc da',
    'son',
    'trang diem',
    'sua rua mat',
  ],
  'y-te-cham-soc-suc-khoe': ['y te', 'khau trang', 'dung cu y te', 'suc khoe', 'may do huyet ap'],
  'me-be': ['ta bam', 'binh sua', 'do so sinh', 'me va be', 'xe day', 'ghe an'],
  'van-phong-pham-giao-duc': [
    'but',
    'so tay',
    'van phong pham',
    'do dung hoc tap',
    'giay in',
    'cap sach',
  ],
  'the-thao-da-ngoai-du-lich': [
    'luu cam trai',
    'dung cu the thao',
    'da ngoai',
    'du lich',
    'bong',
    'may chay',
  ],
  'thu-cung-phu-kien': ['thuc an thu cung', 'do choi thu cung', 'phu kien thu cung', 'chuong'],
  'qua-tang-thu-cong-le-hoi': ['qua tang', 'do thu cong', 'trang tri le hoi', 'qua luu niem'],
  'quang-cao-bang-hieu-trung-bay': [
    'bien hieu',
    'standee',
    'bang quang cao',
    'trung bay',
    'backdrop',
  ],
  'trang-suc-dong-ho-mat-kinh': [
    'trang suc',
    'dong ho',
    'mat kinh',
    'nhan',
    'day chuyen',
    'bong tai',
  ],
  'o-to-xe-may-xe-dien-phu-tung': ['phu tung o to', 'xe may', 'xe dien', 'lop xe', 'phu tung'],
  'nong-nghiep-lam-vuon-chan-nuoi': [
    'may cat co',
    'hat giong',
    'dung cu lam vuon',
    'chan nuoi',
    'phan bon',
  ],
  'thuc-pham-do-uong-nguyen-lieu': [
    'thuc pham kho',
    'do uong',
    'nguyen lieu',
    'gia vi',
    'banh keo',
    'ca phe',
  ],
  'thiet-bi-nha-hang-khach-san': [
    'bep cong nghiep',
    'thiet bi nha hang',
    'khach san',
    'ban ghe nha hang',
  ],
  'vat-lieu-xay-dung-hoan-thien': ['gach', 'xi mang', 'son', 'da op lat', 'vat lieu xay dung'],
  'cua-kinh-phu-kien': ['cua nhom', 'kinh cuong luc', 'phu kien cua', 'cua cuon'],
  'thiet-bi-phong-tam-ve-sinh': ['sen voi', 'bon cau', 'lavabo', 'thiet bi ve sinh'],
  'may-bom-van-duong-ong': ['may bom', 'van cong nghiep', 'duong ong', 'ong nuoc'],
  'dien-lanh-thong-gio': ['dieu hoa', 'ong gio', 'quat thong gio', 'dien lanh'],
  'may-moc-cong-nghiep-tu-dong-hoa': ['may cnc', 'robot', 'day chuyen', 'tu dong hoa', 'may moc'],
  'kim-khi-dung-cu-co-khi': ['may khoan', 'bu long', 'dung cu', 'kim khi', 'co khi'],
  'nguyen-vat-lieu-san-xuat': ['hat nhua', 'thep', 'nhom', 'nguyen lieu'],
  'kho-van-nang-ha': ['xe nang', 'ke kho', 'pallet', 'thiet bi nang ha'],
  'bao-ho-lao-dong-pccc': ['mu bao ho', 'binh chua chay', 'gang tay', 'bao ho lao dong'],
  'dien-tu-linh-kien': ['mach dien', 'cam bien', 'linh kien dien tu', 'module'],
  'dien-thoai-may-tinh-phu-kien': ['sac du phong', 'cap sac', 'op lung', 'ban phim', 'chuot'],
  'am-thanh-hinh-anh-nhiep-anh': ['loa bluetooth', 'camera', 'tai nghe', 'am thanh'],
  'an-ninh-giam-sat-nha-thong-minh': ['camera ip', 'bao chay', 'khoa thong minh', 'nha thong minh'],
  'pin-ac-quy-nang-luong': ['pin lithium', 'ac quy', 'tram dien', 'pin mat troi'],
  've-sinh-cong-nghiep-moi-truong': ['may chu san', 'hoa chat ve sinh', 'xu ly moi truong'],
  khac: [],
};

// Optional sub-category trails shown under a suggested category. The catalogue
// is flat (40 roots), so these hints only add product-type context to the chip.
const TRAIL_RULES: Record<string, Array<{ match: string[]; path: string[] }>> = {
  'den-thanh-pham': [
    { match: ['pha'], path: ['\u0110\u00e8n ngo\u00e0i tr\u1eddi', '\u0110\u00e8n pha LED'] },
    { match: ['ban'], path: ['\u0110\u00e8n trang tr\u00ed', '\u0110\u00e8n b\u00e0n'] },
    { match: ['led'], path: ['\u0110\u00e8n LED'] },
  ],
  'gia-dung-do-dung-nha-bep': [
    {
      match: ['binh giu nhiet', 'binh nuoc'],
      path: ['\u0110\u1ed3 d\u00f9ng nh\u00e0 b\u1ebfp', 'B\u00ecnh gi\u1eef nhi\u1ec7t'],
    },
    {
      match: ['chao', 'noi'],
      path: ['\u0110\u1ed3 d\u00f9ng nh\u00e0 b\u1ebfp', 'N\u1ed3i & ch\u1ea3o'],
    },
  ],
  'dien-gia-dung': [
    { match: ['quat'], path: ['\u0110i\u1ec7n gia d\u1ee5ng', 'Qu\u1ea1t \u0111i\u1ec7n'] },
    {
      match: ['loc nuoc'],
      path: ['\u0110i\u1ec7n gia d\u1ee5ng', 'M\u00e1y l\u1ecdc n\u01b0\u1edbc'],
    },
  ],
  'bao-bi-in-an-dong-goi': [
    { match: ['tui zip', 'tui'], path: ['Bao b\u00ec m\u1ec1m', 'T\u00fai zip'] },
    { match: ['carton', 'thung'], path: ['Bao b\u00ec c\u1ee9ng', 'Th\u00f9ng carton'] },
  ],
  'thoi-trang-giay-dep-tui-xach': [
    { match: ['ao khoac', 'ao mua', 'ao'], path: ['Th\u1eddi trang', '\u00c1o kho\u00e1c'] },
    { match: ['giay', 'dep'], path: ['Gi\u00e0y d\u00e9p'] },
  ],
};

export function buildCategoryTrail(
  category: Pick<PublicCategoryItem, 'name' | 'slug' | 'parentId'>,
  productName: string,
  categories: ReadonlyArray<PublicCategoryItem> = [],
): string[] {
  const trail = [category.name];
  const seen = new Set<string>();
  let parent = category.parentId;
  while (parent && !seen.has(parent)) {
    seen.add(parent);
    const row = categories.find((item) => item.id === parent);
    if (!row) break;
    trail.unshift(row.name);
    parent = row.parentId;
  }
  const normalized = normalizeVi(productName);
  const rules = TRAIL_RULES[category.slug] ?? [];
  for (const rule of rules) {
    if (rule.match.some((term) => normalized.includes(term))) {
      return [...trail, ...rule.path];
    }
  }
  return trail;
}

/**
 * Ranks catalogue categories against the product name. Returns the best
 * matches (highest keyword overlap first) with a breadcrumb trail for display.
 */
export function suggestCategories(
  productName: string,
  categories: ReadonlyArray<PublicCategoryItem>,
  limit = 5,
): CategorySuggestion[] {
  const normalized = normalizeVi(productName);
  if (!normalized) return [];

  const scored = categories.map((category) => {
    let score = 0;
    for (const term of CATEGORY_KEYWORDS[category.slug] ?? []) {
      if (normalized.includes(normalizeVi(term))) {
        score += term.includes(' ') ? 2 : 1;
      }
    }
    // Also match the category's own name words (e.g. "đồ điện").
    for (const word of normalizeVi(category.name).split(' ')) {
      if (word.length >= 3 && normalized.includes(word)) score += 1;
    }
    return {
      category,
      score,
      trail: buildCategoryTrail(category, productName, categories),
    };
  });

  return scored
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.category.sortIndex - b.category.sortIndex)
    .slice(0, limit);
}

// Spec templates per industry group. Labels are stored as-is in
// structuredSpecs so Vietnamese staff can read them without translation.
const LIGHT_SPECS: SpecField[] = [
  { key: 'power', label: 'C\u00f4ng su\u1ea5t', unit: 'W' },
  { key: 'voltage', label: '\u0110i\u1ec7n \u00e1p', unit: 'V' },
  { key: 'color_temperature', label: 'Nhi\u1ec7t \u0111\u1ed9 m\u00e0u', unit: 'K' },
  { key: 'luminous_flux', label: 'Quang th\u00f4ng / \u0110\u1ed9 s\u00e1ng', unit: 'lm' },
  { key: 'ip_rating', label: 'C\u1ea5p ch\u1ed1ng n\u01b0\u1edbc / b\u1ee5i (IP)' },
  { key: 'beam_angle', label: 'G\u00f3c chi\u1ebfu s\u00e1ng', unit: '\u00b0' },
  { key: 'housing_material', label: 'Ch\u1ea5t li\u1ec7u v\u1ecf' },
  { key: 'warranty', label: 'Th\u1eddi gian b\u1ea3o h\u00e0nh', unit: 'th\u00e1ng' },
];

const HOME_SPECS: SpecField[] = [
  { key: 'material', label: 'Ch\u1ea5t li\u1ec7u' },
  { key: 'capacity_size', label: 'Dung t\u00edch / K\u00edch th\u01b0\u1edbc' },
  { key: 'color', label: 'M\u00e0u s\u1eafc' },
  { key: 'weight', label: '\u0110\u1ecbnh l\u01b0\u1ee3ng' },
  { key: 'packing', label: 'Quy c\u00e1ch \u0111\u00f3ng g\u00f3i' },
];

const PACKAGING_SPECS: SpecField[] = [
  { key: 'material', label: 'Ch\u1ea5t li\u1ec7u' },
  { key: 'size', label: 'K\u00edch th\u01b0\u1edbc' },
  { key: 'weight', label: '\u0110\u1ecbnh l\u01b0\u1ee3ng' },
  { key: 'color', label: 'M\u00e0u s\u1eafc' },
  { key: 'packing', label: 'Quy c\u00e1ch \u0111\u00f3ng g\u00f3i' },
  { key: 'printing', label: 'Y\u00eau c\u1ea7u in \u1ea5n' },
];

const TEXTILE_SPECS: SpecField[] = [
  { key: 'material', label: 'Ch\u1ea5t li\u1ec7u' },
  { key: 'size', label: 'K\u00edch th\u01b0\u1edbc' },
  { key: 'color', label: 'M\u00e0u s\u1eafc' },
  { key: 'gsm', label: '\u0110\u1ecbnh l\u01b0\u1ee3ng', unit: 'GSM' },
  { key: 'packing', label: 'Quy c\u00e1ch \u0111\u00f3ng g\u00f3i' },
];

const ELECTRONICS_SPECS: SpecField[] = [
  { key: 'power', label: 'C\u00f4ng su\u1ea5t', unit: 'W' },
  { key: 'voltage', label: '\u0110i\u1ec7n \u00e1p', unit: 'V' },
  { key: 'size', label: 'K\u00edch th\u01b0\u1edbc' },
  { key: 'material', label: 'Ch\u1ea5t li\u1ec7u' },
  { key: 'warranty', label: 'Th\u1eddi gian b\u1ea3o h\u00e0nh', unit: 'th\u00e1ng' },
];

const FURNITURE_SPECS: SpecField[] = [
  { key: 'material', label: 'Ch\u1ea5t li\u1ec7u' },
  { key: 'size', label: 'K\u00edch th\u01b0\u1edbc' },
  { key: 'color', label: 'M\u00e0u s\u1eafc' },
  { key: 'packing', label: 'Quy c\u00e1ch \u0111\u00f3ng g\u00f3i' },
];

const DEFAULT_SPECS: SpecField[] = [
  { key: 'material', label: 'Ch\u1ea5t li\u1ec7u' },
  { key: 'size', label: 'K\u00edch th\u01b0\u1edbc' },
  { key: 'color', label: 'M\u00e0u s\u1eafc' },
  { key: 'packing', label: 'Quy c\u00e1ch \u0111\u00f3ng g\u00f3i' },
];

const SPEC_BY_SLUG: Record<string, SpecField[]> = {
  'den-thanh-pham': LIGHT_SPECS,
  'linh-kien-den': LIGHT_SPECS,
  'do-dien': ELECTRONICS_SPECS,
  'pin-ac-quy-nang-luong': ELECTRONICS_SPECS,
  'dien-tu-linh-kien': ELECTRONICS_SPECS,
  'dien-thoai-may-tinh-phu-kien': ELECTRONICS_SPECS,
  'am-thanh-hinh-anh-nhiep-anh': ELECTRONICS_SPECS,
  'an-ninh-giam-sat-nha-thong-minh': ELECTRONICS_SPECS,
  'dien-gia-dung': HOME_SPECS,
  'gia-dung-do-dung-nha-bep': HOME_SPECS,
  'noi-that-trang-tri': FURNITURE_SPECS,
  'thiet-bi-nha-hang-khach-san': FURNITURE_SPECS,
  'bao-bi-in-an-dong-goi': PACKAGING_SPECS,
  'det-may-phu-lieu': TEXTILE_SPECS,
  'thoi-trang-giay-dep-tui-xach': TEXTILE_SPECS,
};

/** Spec fields to show for the selected category (generic fallback). */
export function getSpecFields(category?: Pick<PublicCategoryItem, 'slug'> | null): SpecField[] {
  if (!category?.slug) return DEFAULT_SPECS;
  return SPEC_BY_SLUG[category.slug] ?? DEFAULT_SPECS;
}

/**
 * Merges a template into whatever the customer already typed. Existing values
 * are preserved by key/label; custom rows that don't collide are kept.
 */
export function applySpecTemplate(existing: SpecRow[], template: SpecField[]): SpecRow[] {
  const next = template.map((field) => {
    const prev = existing.find(
      (row) => row.key === field.key || normalizeVi(row.label) === normalizeVi(field.label),
    );
    return { ...field, value: prev?.value ?? '', custom: false };
  });
  const templateLabels = new Set(next.map((row) => normalizeVi(row.label)));
  // A later suggestion or a new category must not discard a populated field.
  const retained = existing.filter(
    (row) =>
      (row.custom || row.value.trim()) &&
      !templateLabels.has(normalizeVi(row.label)) &&
      !next.some((field) => field.key === row.key),
  );
  return [...next, ...retained.map((row) => ({ ...row, custom: true }))];
}

/** Turns "Dung tích: 700 ml" prefill options into structured spec rows. */
export function specsFromOptions(options: string[], template: SpecField[]): SpecRow[] {
  const rows = applySpecTemplate([], template);
  for (const option of options) {
    const trimmed = option.trim();
    if (!trimmed) continue;
    const separator = trimmed.indexOf(':');
    const label = separator > 0 ? trimmed.slice(0, separator).trim() : '';
    const value = separator > 0 ? trimmed.slice(separator + 1).trim() : trimmed;
    if (!label || !value) continue;
    const existing = rows.find((row) => normalizeVi(row.label) === normalizeVi(label));
    if (existing) {
      existing.value = value;
    } else {
      rows.push({ key: slugKey(label), label, value, unit: '', custom: true });
    }
  }
  return rows;
}
