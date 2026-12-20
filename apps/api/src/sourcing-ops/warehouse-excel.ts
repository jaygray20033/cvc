import ExcelJS from 'exceljs';

import type { warehouseReport } from './warehouse-report';

export async function warehouseWorkbook(
  report: Awaited<ReturnType<typeof warehouseReport>>,
  costs: boolean,
) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Tổng hợp', {
    views: [{ state: 'frozen', ySplit: 2, xSplit: 1 }],
  });
  const { from, to, group } = report.query;
  const names = {
    source: 'Nguồn báo giá',
    month: 'Tháng',
    category: 'Ngành',
    staff: 'Mã nhân viên',
  };
  const headers = [
    names[group],
    'NCC duy nhất',
    'NCC mới',
    'Lượt báo giá',
    'Phiếu có báo giá',
    'Phiếu đã chọn',
    'Tỷ lệ chốt',
    ...(costs ? ['Giá thấp nhất (CNY)', 'Giá cao nhất (CNY)'] : []),
  ];
  sheet.mergeCells(1, 1, 1, headers.length);
  sheet.getCell('A1').value = 'CVC • Báo cáo kho NCC • ' + from + ' – ' + to + ' UTC';
  sheet.addRow(headers);
  // Only aggregate metrics. Use staff IDs rather than names, emails or notes.
  function add(label: string, row: typeof report.total) {
    sheet.addRow([
      label,
      row.suppliers,
      row.added,
      row.quotes,
      row.requests,
      row.won,
      row.rate === null ? null : row.rate / 100,
      ...(costs ? [row.low ?? null, row.high ?? null] : []),
    ]);
  }
  add('Tổng', report.total);
  for (const row of report.groups)
    add(
      group === 'source' && row.key === 'DIRECT_RECONTACT'
        ? 'Liên hệ lại trực tiếp'
        : group === 'staff'
          ? row.key
          : row.label,
      row,
    );
  sheet.getColumn(7).numFmt = '0.00%';
  sheet.columns.forEach((column, i) => {
    column.width = i === 0 ? 35 : 24;
  });
  for (const n of [1, 2, 3]) {
    const row = sheet.getRow(n);
    row.height = 24;
    row.font = { bold: true, color: { argb: n === 3 ? 'FF134E4A' : 'FFFFFFFF' } };
    row.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: ['', 'FF134E4A', 'FF0F766E', 'FFCCFBF1'][n]! },
    };
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}
