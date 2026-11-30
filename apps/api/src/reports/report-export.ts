// P4.28 - dependency-free report exporters. CSV opens in Excel; XLSX is a
// minimal single-sheet workbook (ZIP store) and the PDF reuses the small
// Helvetica renderer used for wallet statements.

export type ReportCell = string | number | null | undefined;

export interface ReportTable {
  name: string;
  headers: string[];
  rows: ReportCell[][];
}

export interface ReportDocument {
  title: string;
  subtitle: string;
  tables: ReportTable[];
}

function csvCell(value: ReportCell): string {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function buildReportCsv(doc: ReportDocument): Buffer {
  const lines = [`# ${doc.title}`, `# ${doc.subtitle}`];
  for (const table of doc.tables) {
    lines.push('', `# ${table.name}`, table.headers.map(csvCell).join(','));
    for (const row of table.rows) lines.push(row.map(csvCell).join(','));
  }
  // BOM so Excel detects UTF-8 Vietnamese text.
  return Buffer.from(`\uFEFF${lines.join('\r\n')}\r\n`, 'utf8');
}

function toAscii(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^\x20-\x7E]/g, '?');
}

function pdfText(value: string): string {
  return value.replace(/[\\()]/g, (match) => `\\${match}`);
}

function text(x: number, y: number, size: number, font: 'F1' | 'F2', value: string): string {
  return `BT /${font} ${size} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${pdfText(
    toAscii(value),
  )}) Tj ET\n`;
}

function truncate(value: string, length: number): string {
  return value.length > length ? `${value.slice(0, Math.max(0, length - 3))}...` : value;
}

export function buildReportPdf(doc: ReportDocument): Buffer {
  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const margin = 36;
  const bottom = 44;
  const lineHeight = 14;

  // Flatten tables into printable lines so pagination stays simple.
  type Line = { kind: 'title' | 'head' | 'row'; cells: string[] };
  const lines: Line[] = [];
  for (const table of doc.tables) {
    lines.push({ kind: 'title', cells: [table.name] });
    lines.push({ kind: 'head', cells: table.headers });
    for (const row of table.rows)
      lines.push({ kind: 'row', cells: row.map((cell) => String(cell ?? '')) });
    lines.push({ kind: 'row', cells: [] });
  }

  const firstPageRows = Math.floor((pageHeight - margin - 100 - bottom) / lineHeight);
  const pageRows = Math.floor((pageHeight - margin - 40 - bottom) / lineHeight);
  const chunks: Line[][] = [];
  let index = 0;
  const first = lines.slice(0, firstPageRows);
  chunks.push(first);
  index = first.length;
  while (index < lines.length) {
    chunks.push(lines.slice(index, index + pageRows));
    index += pageRows;
  }

  const contents = chunks.map((chunk, page) => {
    let stream = '';
    let y = pageHeight - margin;
    if (page === 0) {
      stream += text(margin, y, 15, 'F2', doc.title);
      y -= 18;
      stream += text(margin, y, 8, 'F1', truncate(doc.subtitle, 110));
      y -= 18;
    } else {
      stream += text(margin, y, 10, 'F2', `${doc.title} (cont.)`);
      y -= 20;
    }

    for (const line of chunk) {
      if (line.kind === 'row' && line.cells.length === 0) {
        y -= lineHeight / 2;
        continue;
      }
      if (line.kind === 'title') {
        stream += text(margin, y, 10, 'F2', truncate(line.cells[0], 100));
        y -= lineHeight;
        continue;
      }
      const width = Math.max(1, line.cells.length);
      const columnWidth = (pageWidth - margin * 2) / width;
      const size = line.kind === 'head' ? 7 : 7.5;
      const font = line.kind === 'head' ? 'F2' : 'F1';
      line.cells.forEach((cell, column) => {
        stream += text(
          margin + column * columnWidth,
          y,
          size,
          font,
          truncate(cell, Math.max(6, Math.floor(columnWidth / (size * 0.5)))),
        );
      });
      y -= lineHeight;
    }

    stream += text(
      margin,
      bottom,
      7,
      'F1',
      `Page ${page + 1}/${chunks.length} - CVC generated report`,
    );
    return stream;
  });

  const objects: string[] = [];
  const pageObjectNumbers = contents.map((_, page) => 5 + page * 2);
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageObjectNumbers
    .map((number) => `${number} 0 R`)
    .join(' ')}] /Count ${contents.length} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objects[4] =
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';

  contents.forEach((stream, page) => {
    const pageNumber = 5 + page * 2;
    const contentNumber = pageNumber + 1;
    objects[pageNumber] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] ` +
      `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentNumber} 0 R >>`;
    objects[contentNumber] =
      `<< /Length ${Buffer.byteLength(stream, 'ascii')} >>\nstream\n${stream}endstream`;
  });

  let document = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let number = 1; number < objects.length; number += 1) {
    offsets[number] = Buffer.byteLength(document, 'ascii');
    document += `${number} 0 obj\n${objects[number]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(document, 'ascii');
  document += `xref\n0 ${objects.length}\n`;
  document += '0000000000 65535 f \n';
  for (let number = 1; number < objects.length; number += 1) {
    document += `${String(offsets[number]).padStart(10, '0')} 00000 n \n`;
  }
  document += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(document, 'ascii');
}

// ---- XLSX (minimal, stored ZIP) ----

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

interface ZipEntry {
  name: string;
  data: Buffer;
}

function zipStore(entries: ZipEntry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  // Fixed DOS timestamp (2026-01-01 00:00) keeps exports deterministic.
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const crc = crc32(entry.data);
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(entry.data.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    name.copy(local, 30);
    locals.push(local, entry.data);

    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(entry.data.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    name.copy(central, 46);
    centrals.push(central);
    offset += local.length + entry.data.length;
  }

  const centralBuffer = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, centralBuffer, eocd]);
}

function xml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function columnName(index: number): string {
  let value = index + 1;
  let name = '';
  while (value > 0) {
    const remainder = (value - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    value = Math.floor((value - 1) / 26);
  }
  return name;
}

function sheetXml(doc: ReportDocument): string {
  const rows: string[] = [];
  let rowNumber = 1;
  const pushRow = (cells: ReportCell[]) => {
    const xmlCells = cells
      .map((cell, column) => {
        const ref = `${columnName(column)}${rowNumber}`;
        const textValue = String(cell ?? '');
        if (textValue === '') return '';
        const numeric = typeof cell === 'number' || /^-?\d+(?:\.\d+)?$/.test(textValue);
        if (numeric) return `<c r="${ref}"><v>${textValue}</v></c>`;
        return `<c r="${ref}" t="inlineStr"><is><t>${xml(textValue)}</t></is></c>`;
      })
      .join('');
    rows.push(`<row r="${rowNumber}">${xmlCells}</row>`);
    rowNumber += 1;
  };

  pushRow([doc.title]);
  pushRow([doc.subtitle]);
  for (const table of doc.tables) {
    pushRow([]);
    pushRow([table.name]);
    pushRow(table.headers);
    for (const row of table.rows) pushRow(row);
  }

  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<sheetData>' +
    rows.join('') +
    '</sheetData></worksheet>'
  );
}

export function buildReportXlsx(doc: ReportDocument): Buffer {
  const files: ZipEntry[] = [
    {
      name: '[Content_Types].xml',
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
          '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
          '</Types>',
        'utf8',
      ),
    },
    {
      name: '_rels/.rels',
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
          '</Relationships>',
        'utf8',
      ),
    },
    {
      name: 'xl/workbook.xml',
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
          'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
          '<sheets><sheet name="Report" sheetId="1" r:id="rId1"/></sheets></workbook>',
        'utf8',
      ),
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
          '</Relationships>',
        'utf8',
      ),
    },
    {
      name: 'xl/worksheets/sheet1.xml',
      data: Buffer.from(sheetXml(doc), 'utf8'),
    },
  ];
  return zipStore(files);
}
