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
    team: 'Đội TQ',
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
    'NCC đã tham gia',
    'NCC chưa tham gia',
    'Khách duy nhất',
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
      row.linked,
      row.external,
      row.buyers,
    ]);
  }
  add('Tổng', report.total);
  for (const row of report.groups)
    add(
      row.key === 'UNKNOWN'
        ? 'Chưa xác định'
        : group === 'source' && row.key === 'DIRECT_RECONTACT'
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
  function section(title: string, columns: string[], rows: (string | number)[][]) {
    const tab = book.addWorksheet(title, { views: [{ state: 'frozen', ySplit: 2 }] });
    tab.mergeCells(1, 1, 1, columns.length);
    tab.getCell('A1').value = title + ' • ' + from + ' – ' + to + ' UTC';
    tab.addRow(columns);
    for (const row of rows) tab.addRow(row);
    tab.columns.forEach((col, i) => {
      col.width = i === 0 ? 40 : 25;
    });
    for (const n of [1, 2]) {
      tab.getRow(n).height = 24;
      tab.getRow(n).font = sheet.getRow(n).font;
      tab.getRow(n).fill = sheet.getRow(n).fill;
    }
  }
  const { newSuppliers, demand, teams, movement } = report;
  section(
    'NCC tạo trong kỳ',
    ['NCC mới trong kho', 'Đã tham gia', 'Chưa tham gia'],
    [[newSuppliers.created, newSuppliers.linked, newSuppliers.external]],
  );
  section(
    'Nhu cầu theo ngày tạo phiếu',
    ['Ngành hàng', 'Phiếu yêu cầu', 'Khách duy nhất'],
    [
      ['Tổng', demand.requests, demand.buyers],
      ...demand.categories.map((c) => [c.label ?? 'Chưa xác định', c.requests, c.buyers]),
    ],
  );
  section(
    'Đội TQ theo ngày giao việc',
    ['Đội TQ', 'Được giao', 'Đã nhận', 'Hoàn thành', 'Xong đúng hạn SLA'],
    teams.map((t) => [t.team, t.assigned, t.accepted, t.completed, t.onTime]),
  );
  if (costs && movement)
    section(
      'Biến động giá vốn CNY',
      ['Số nhóm tăng giá', 'Số nhóm giảm giá', 'Số nhóm không đổi'],
      [[movement.up, movement.down, movement.flat]],
    );
  return Buffer.from(await book.xlsx.writeBuffer());
}
