const zhUnits = new Map(
  Object.entries({
    cái: '个',
    chiếc: '件',
    bộ: '套',
    hộp: '盒',
    thùng: '箱',
    đôi: '双',
    tháng: '个月',
    ngày: '天',
    năm: '年',
    giờ: '小时',
    mét: '米',
    tấn: '吨',
    cuộn: '卷',
    tấm: '张',
    gói: '包',
  }),
);
export function bilingualUnit(unit?: string | null) {
  if (!unit) return '';
  const zh = zhUnits.get(unit.trim().toLowerCase());
  return zh ? zh + ' (' + unit + ')' : unit;
}
// Respect explicit units, including existing RFQs submitted as "5W" + "W".
export function formatSpec(value?: string, unit?: string) {
  const text = value?.trim() ?? '';
  const suffix = unit?.trim();
  if (!suffix || !text) return text;
  const before = text.slice(0, -suffix.length);
  if (text.toLowerCase().endsWith(suffix.toLowerCase()) && (!before || /[\s\d]$/u.test(before))) {
    return before ? before.trimEnd() + ' ' + suffix : text;
  }
  return text + ' ' + suffix;
}
