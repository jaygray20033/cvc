import { inflateRawSync } from 'node:zlib';

import { Prisma } from '@prisma/client';

// P4.27 - bank statement parsing (CSV/TSV and XLSX).
//
// Vietnamese banks export different column names, so the first non-empty row
// is treated as a header and mapped by normalized name (diacritics removed).
// A signed `amount` column or separate `credit`/`debit` columns are supported.
// XLSX is read with a small ZIP + XML reader to avoid adding a dependency.

export interface ParsedStatementRow {
  lineNo: number;
  transactionDate: Date;
  description: string;
  // Signed: money in positive, money out negative.
  amount: Prisma.Decimal;
  reference: string | null;
}

const HEADER_ALIASES: Record<string, string[]> = {
  date: [
    'ngay',
    'ngaythang',
    'ngaygiaodich',
    'ngayhachtoan',
    'transactiondate',
    'transdate',
    'bookingdate',
    'valuedate',
    'date',
    'thoigian',
    'time',
  ],
  description: [
    'mota',
    'diengiai',
    'noidung',
    'noidunggiaodich',
    'description',
    'remark',
    'memo',
    'details',
    'transactiondescription',
    'narrative',
  ],
  reference: [
    'mathamchieu',
    'magiaodich',
    'madinhdanh',
    'reference',
    'referenceno',
    'transactionref',
    'transactionid',
    'ref',
  ],
  amount: ['sotien', 'sotiengiaodich', 'amount', 'transactionamount', 'giatri', 'value'],
  credit: ['credit', 'phatsinhco', 'ghico', 'moneyin', 'thu', 'sotienco', 'creditamount', 'cod'],
  debit: ['debit', 'phatsinhno', 'ghino', 'moneyout', 'chi', 'sotienno', 'debitamount', 'no'],
};

function normalizeHeader(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function decodeXml(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

// ---- CSV / TSV ----

function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim().length > 0) ?? '';
  const counts: Array<[string, number]> = [
    [',', (firstLine.match(/,/g) ?? []).length],
    [';', (firstLine.match(/;/g) ?? []).length],
    ['\t', (firstLine.match(/\t/g) ?? []).length],
  ];
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ',';
}

function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
      continue;
    }
    if (char === delimiter) {
      row.push(field);
      field = '';
      continue;
    }
    if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      continue;
    }
    if (char === '\r') continue;
    field += char;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

// ---- XLSX (ZIP + sheet XML) ----

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  localOffset: number;
}

function readZipEntries(buffer: Buffer): Map<string, ZipEntry> {
  let eocd = -1;
  const floor = Math.max(0, buffer.length - 65_557);
  for (let index = buffer.length - 22; index >= floor; index -= 1) {
    if (buffer.readUInt32LE(index) === 0x06054b50) {
      eocd = index;
      break;
    }
  }
  if (eocd < 0) throw new Error('XLSX_INVALID_ZIP');
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const entries = new Map<string, ZipEntry>();
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error('XLSX_INVALID_CENTRAL_DIR');
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
    entries.set(name, { name, method, compressedSize, localOffset });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function readZipEntry(buffer: Buffer, entry: ZipEntry): Buffer {
  const offset = entry.localOffset;
  if (buffer.readUInt32LE(offset) !== 0x04034b50) throw new Error('XLSX_INVALID_LOCAL_HEADER');
  const nameLength = buffer.readUInt16LE(offset + 26);
  const extraLength = buffer.readUInt16LE(offset + 28);
  const start = offset + 30 + nameLength + extraLength;
  const data = buffer.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return data;
  if (entry.method === 8) return inflateRawSync(data);
  throw new Error('XLSX_UNSUPPORTED_COMPRESSION');
}

function columnIndex(cellRef: string | undefined, fallback: number): number {
  const letters = /^([A-Z]+)/i.exec(cellRef ?? '')?.[1];
  if (!letters) return fallback;
  let value = 0;
  for (const char of letters.toUpperCase()) value = value * 26 + (char.charCodeAt(0) - 64);
  return value - 1;
}

function readSharedStrings(xml: string | null): string[] {
  if (!xml) return [];
  const strings: string[] = [];
  const itemRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let match: RegExpExecArray | null;
  while ((match = itemRe.exec(xml))) {
    const texts: string[] = [];
    const textRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let textMatch: RegExpExecArray | null;
    while ((textMatch = textRe.exec(match[1]))) texts.push(decodeXml(textMatch[1]));
    strings.push(texts.join(''));
  }
  return strings;
}

function readSheetRows(xml: string, shared: string[]): string[][] {
  const rows: string[][] = [];
  const rowRe = /<\w*:?row\b[^>]*>([\s\S]*?)<\/\w*:?row>/g;
  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowRe.exec(xml))) {
    const cells: string[] = [];
    const cellRe = /<\w*:?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\w*:?c>)/g;
    let cellMatch: RegExpExecArray | null;
    let fallback = 0;
    while ((cellMatch = cellRe.exec(rowMatch[1]))) {
      const attrs = cellMatch[1] ?? '';
      const body = cellMatch[2] ?? '';
      const type = /\bt="([^"]+)"/.exec(attrs)?.[1];
      const ref = /\br="([^"]+)"/.exec(attrs)?.[1];
      const index = columnIndex(ref, fallback);
      fallback = index + 1;

      let value = '';
      const inline = /<is\b[^>]*>([\s\S]*?)<\/is>/.exec(body);
      if (inline) {
        value = (inline[1].match(/<t\b[^>]*>([\s\S]*?)<\/t>/g) ?? [])
          .map((chunk) => decodeXml(chunk.replace(/<[^>]+>/g, '')))
          .join('');
      } else {
        const raw = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? '';
        value = decodeXml(raw);
        if (type === 's' && value !== '') value = shared[Number(value)] ?? '';
      }
      cells[index] = value;
    }
    rows.push(Array.from(cells, (cell) => cell ?? ''));
  }
  return rows;
}

function readXlsxRows(buffer: Buffer): string[][] {
  const entries = readZipEntries(buffer);
  const sharedEntry = entries.get('xl/sharedStrings.xml');
  const shared = sharedEntry
    ? readSharedStrings(readZipEntry(buffer, sharedEntry).toString('utf8'))
    : [];
  const sheets = [...entries.keys()]
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const sheet = sheets[0];
  if (!sheet) throw new Error('XLSX_NO_WORKSHEET');
  return readSheetRows(
    readZipEntry(buffer, entries.get(sheet) as ZipEntry).toString('utf8'),
    shared,
  );
}

// ---- value parsing ----

export function parseStatementAmount(raw: string): Prisma.Decimal | null {
  let text = String(raw ?? '').trim();
  if (!text) return null;
  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1);
  }
  text = text.replace(/[^\d.,-]/g, '');
  if (text.startsWith('-')) {
    negative = true;
    text = text.slice(1);
  }
  if (!text || !/\d/.test(text)) return null;

  const lastComma = text.lastIndexOf(',');
  const lastDot = text.lastIndexOf('.');
  let decimalSeparator = '';
  if (lastComma >= 0 && lastDot >= 0) {
    decimalSeparator = lastComma > lastDot ? ',' : '.';
  } else if (lastComma >= 0) {
    const parts = text.split(',');
    decimalSeparator = parts.length === 2 && parts[1].length !== 3 ? ',' : '';
  } else if (lastDot >= 0) {
    const parts = text.split('.');
    decimalSeparator = parts.length === 2 && parts[1].length !== 3 ? '.' : '';
  }

  let normalized: string;
  if (decimalSeparator) {
    const thousandSeparator = decimalSeparator === ',' ? '.' : ',';
    normalized = text.split(thousandSeparator).join('').replace(decimalSeparator, '.');
  } else {
    normalized = text.replace(/[.,]/g, '');
  }
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return null;
  return new Prisma.Decimal(negative ? `-${normalized}` : normalized);
}

export function parseStatementDate(raw: string): Date | null {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  let match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(text);
  if (match) {
    return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  }
  match = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/.exec(text);
  if (match) {
    return new Date(Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1])));
  }
  // Excel serial date (days since 1899-12-30).
  if (/^\d{5}(?:\.\d+)?$/.test(text)) {
    const serial = Number(text);
    return new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000);
  }
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function findColumn(headers: string[], aliases: string[], used: Set<number>): number {
  for (const alias of aliases) {
    const exact = headers.findIndex((header, index) => !used.has(index) && header === alias);
    if (exact >= 0) return exact;
  }
  for (const alias of aliases) {
    const partial = headers.findIndex(
      (header, index) =>
        !used.has(index) && header.length > 0 && (header.includes(alias) || alias.includes(header)),
    );
    if (partial >= 0) return partial;
  }
  return -1;
}

export function parseSpreadsheetBuffer(buffer: Buffer, fileName: string): string[][] {
  const isXlsx = buffer.length > 4 && buffer.readUInt32LE(0) === 0x04034b50;
  if (isXlsx || /\.xlsx$/i.test(fileName)) return readXlsxRows(buffer);
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
  return parseDelimited(text, detectDelimiter(text));
}

function toTableRows(buffer: Buffer, fileName: string): string[][] {
  return parseSpreadsheetBuffer(buffer, fileName);
}

export function parseBankStatement(buffer: Buffer, fileName: string): ParsedStatementRow[] {
  const table = toTableRows(buffer, fileName);
  const headerIndex = table.findIndex((row) =>
    row.some((cell) => String(cell ?? '').trim() !== ''),
  );
  if (headerIndex < 0) return [];

  const headers = table[headerIndex].map((cell) => normalizeHeader(String(cell ?? '')));
  const used = new Set<number>();
  const dateCol = findColumn(headers, HEADER_ALIASES.date, used);
  if (dateCol >= 0) used.add(dateCol);
  const descriptionCol = findColumn(headers, HEADER_ALIASES.description, used);
  if (descriptionCol >= 0) used.add(descriptionCol);
  const referenceCol = findColumn(headers, HEADER_ALIASES.reference, used);
  if (referenceCol >= 0) used.add(referenceCol);
  const creditCol = findColumn(headers, HEADER_ALIASES.credit, used);
  if (creditCol >= 0) used.add(creditCol);
  const debitCol = findColumn(headers, HEADER_ALIASES.debit, used);
  if (debitCol >= 0) used.add(debitCol);
  const amountCol = findColumn(headers, HEADER_ALIASES.amount, used);
  if (amountCol >= 0) used.add(amountCol);

  if (dateCol < 0 || (amountCol < 0 && creditCol < 0 && debitCol < 0)) {
    throw new Error('BANK_STATEMENT_COLUMNS');
  }

  const rows: ParsedStatementRow[] = [];
  let lineNo = 0;
  for (let index = headerIndex + 1; index < table.length; index += 1) {
    const row = table[index];
    if (!row || row.every((cell) => String(cell ?? '').trim() === '')) continue;

    const transactionDate = parseStatementDate(String(row[dateCol] ?? ''));
    let amount: Prisma.Decimal | null = null;
    if (creditCol >= 0 || debitCol >= 0) {
      const credit = creditCol >= 0 ? parseStatementAmount(String(row[creditCol] ?? '')) : null;
      const debit = debitCol >= 0 ? parseStatementAmount(String(row[debitCol] ?? '')) : null;
      if (credit || debit) {
        amount = (credit ?? new Prisma.Decimal(0)).minus(debit ?? new Prisma.Decimal(0));
      }
    } else if (amountCol >= 0) {
      amount = parseStatementAmount(String(row[amountCol] ?? ''));
    }
    // Zero-value rows are bank headers/footers, not movements.
    if (!transactionDate || !amount || amount.isZero()) continue;

    lineNo += 1;
    const description = String(descriptionCol >= 0 ? (row[descriptionCol] ?? '') : '').trim();
    const reference = String(referenceCol >= 0 ? (row[referenceCol] ?? '') : '').trim();
    rows.push({
      lineNo,
      transactionDate,
      description: description.slice(0, 500),
      amount,
      reference: reference ? reference.slice(0, 100) : null,
    });
  }
  return rows;
}
