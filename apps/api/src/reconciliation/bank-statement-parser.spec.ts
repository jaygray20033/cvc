import { buildReportXlsx } from '../reports/report-export';
import {
  parseBankStatement,
  parseSpreadsheetBuffer,
  parseStatementAmount,
  parseStatementDate,
} from './bank-statement-parser';

describe('bank statement imports', () => {
  it('reads stored XLSX worksheets with Unicode, XML escapes and sparse columns', () => {
    const workbook = buildReportXlsx({
      title: 'Sao kê',
      subtitle: '',
      tables: [
        {
          name: 'Giao dịch',
          headers: ['Date', 'Reference', 'Description', 'Amount'],
          rows: [['2026-01-01', null, 'Đã trả <CVC> & "NCC"', '9007199254740993.01']],
        },
      ],
    });
    expect(parseSpreadsheetBuffer(workbook, 'upload.bin')).toEqual(
      expect.arrayContaining([
        ['Date', 'Reference', 'Description', 'Amount'],
        ['2026-01-01', '', 'Đã trả <CVC> & "NCC"', '9007199254740993.01'],
      ]),
    );
  });

  it.each([
    ['January 2, 2026 UTC', '2026-01-02T00:00:00.000Z'],
    ['2026/1/2', '2026-01-02T00:00:00.000Z'],
    ['2-1-2026', '2026-01-02T00:00:00.000Z'],
    ['', null],
  ])('normalizes statement date %p', (raw, expected) => {
    expect(parseStatementDate(raw)?.toISOString() ?? null).toBe(expected);
  });

  it.each([
    ['9,007,199,254,740,993.01', '9007199254740993.01'],
    ['(9.007.199.254.740.993,01)', '-9007199254740993.01'],
    ['-1,25', '-1.25'],
    ['1.000', '1000'],
    ['1,000', '1000'],
    ['1.25', '1.25'],
  ])('reads %s as the exact decimal %s', (value, expected) => {
    expect(parseStatementAmount(value)?.toFixed()).toBe(expected);
  });

  it.each(['', 'VND', '1-2', '--50'])('rejects invalid amount %p', (value) => {
    expect(parseStatementAmount(value)).toBeNull();
  });

  it('uses signed amounts and preserves quoted descriptions and references', () => {
    const file = Buffer.from(
      '\uFEFF\r\nNgày giao dịch;Diễn giải;Số tiền;Mã tham chiếu\r\n' +
        '14/12/2026;"Đã hoàn; mã ""CVC""";(1.250,50);PAY-01\r\n' +
        '2026-12-15;Tổng cộng;0;\r\n' +
        'không rõ;Ngày không hợp lệ;250;\r\n',
    );
    const rows = parseBankStatement(file, 'statement.csv');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      lineNo: 1,
      transactionDate: new Date('2026-12-14T00:00:00.000Z'),
      description: 'Đã hoàn; mã "CVC"',
      reference: 'PAY-01',
    });
    expect(rows[0].amount.toFixed()).toBe('-1250.5');
  });

  it('subtracts debit from credit and accepts a statement with only a debit column', () => {
    const mixed = parseBankStatement(
      Buffer.from('Date\tCredit\tDebit\n45990\t1200\t200'),
      'mixed.tsv',
    );
    const outgoing = parseBankStatement(Buffer.from('Date,Debit\n2026-12-14,300'), 'debit.csv');
    expect(mixed.map((row) => row.amount.toFixed())).toEqual(['1000']);
    expect(outgoing.map((row) => row.amount.toFixed())).toEqual(['-300']);
    expect(outgoing[0]).toMatchObject({ description: '', reference: null });
  });

  it('accepts an empty statement and rejects missing money columns', () => {
    expect(parseBankStatement(Buffer.from('\r\n'), 'empty.csv')).toEqual([]);
    expect(() => parseBankStatement(Buffer.from('Date,Description'), 'invalid.csv')).toThrow(
      'BANK_STATEMENT_COLUMNS',
    );
  });
});
