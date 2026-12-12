import { describe, expect, it } from 'vitest';
import { crc32, readZip, writeZip } from './zip';
import { blank, cellReference, columnLetters, formula, money, num, text, writeXlsx } from './xlsx-write';
import { parseCellReference, readXlsx, SpreadsheetError } from './xlsx-read';
import { readCsv } from './csv';

describe('zip container', () => {
  it('computes the CRC-32 the format specifies', () => {
    // The check value from the CRC-32 specification; a wrong polynomial passes
    // round trips against itself and fails against every other tool.
    expect(crc32(Buffer.from('123456789', 'utf8'))).toBe(0xcbf43926);
  });

  it('round-trips stored and deflated entries, including Arabic names', () => {
    const archive = writeZip([
      { name: 'a.txt', data: Buffer.from('hello', 'utf8') },
      { name: 'ملف/ب.xml', data: Buffer.from('<x/>', 'utf8'), compress: false },
    ]);

    const entries = readZip(archive);
    expect(entries.map((entry) => entry.name)).toEqual(['a.txt', 'ملف/ب.xml']);
    expect(Buffer.from(entries[0].data).toString('utf8')).toBe('hello');
    expect(Buffer.from(entries[1].data).toString('utf8')).toBe('<x/>');
  });
});

describe('cell references', () => {
  it('maps columns past Z', () => {
    expect(columnLetters(0)).toBe('A');
    expect(columnLetters(25)).toBe('Z');
    expect(columnLetters(26)).toBe('AA');
    expect(cellReference(0, 27)).toBe('AB1');
    expect(parseCellReference('AB12')).toEqual({ row: 11, column: 27 });
    expect(parseCellReference('nonsense')).toBeNull();
  });
});

describe('workbook round trip', () => {
  it('reads back every cell a template writes', () => {
    const bytes = writeXlsx([
      {
        name: 'الأصناف',
        rightToLeft: true,
        headerRow: true,
        rows: [
          [text('اسم الصنف'), text('الكمية'), text('سعر الشراء'), text('الإجمالي')],
          [text('شاي العروسة 250 جم'), num(12), money(18.5), formula('B2*C2', 222)],
          [text('سكر'), blank(), money(0), blank()],
        ],
      },
      { name: 'القيم المقبولة', rows: [[text('الوحدة')], [text('قطعة')]] },
    ]);

    const workbook = readXlsx(bytes);

    expect(workbook.sheets.map((sheet) => sheet.name)).toEqual(['الأصناف', 'القيم المقبولة']);
    expect(workbook.sheets[0].rows[0].map((cell) => cell.value)).toEqual([
      'اسم الصنف',
      'الكمية',
      'سعر الشراء',
      'الإجمالي',
    ]);
    expect(workbook.sheets[0].rows[1][1].value).toBe(12);
    expect(workbook.sheets[0].rows[1][2].value).toBe(18.5);
    // The formula keeps both the expression and the value the sheet shows, which
    // is what lets the importer compare its arithmetic with the sheet's own.
    expect(workbook.sheets[0].rows[1][3]).toEqual({ value: 222, formula: 'B2*C2' });
    expect(workbook.sheets[0].rows[2][1].value).toBeNull();
  });

  it('is byte-identical for the same input, so the template can be asserted on', () => {
    const build = () => writeXlsx([{ name: 'S', rows: [[text('a'), num(1)]] }], new Date(Date.UTC(2026, 0, 1)));
    expect(Buffer.from(build()).equals(Buffer.from(build()))).toBe(true);
  });

  it('rejects a sheet name a spreadsheet application would refuse', () => {
    expect(() => writeXlsx([{ name: 'a/b', rows: [] }])).toThrow(/cannot contain/);
    expect(() => writeXlsx([{ name: 'x'.repeat(32), rows: [] }])).toThrow(/1 to 31/);
  });
});

describe('reading files other applications wrote', () => {
  it('reads shared strings and cells that were omitted because they are empty', () => {
    // Built by hand to look like Excel's output: shared-string indexes, a row
    // whose middle cell does not exist, and a formula with no cached value.
    const sheet = `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <sheetData>
        <row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row>
        <row r="3"><c r="A3"><v>4</v></c><c r="B3"><f>A3*2</f></c></row>
      </sheetData></worksheet>`;
    const sharedStrings = `<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <si><t>الصنف</t></si><si><t>السعر</t></si></sst>`;
    const workbook = `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
      <sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`;
    const rels = `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>`;

    const bytes = writeZip([
      { name: 'xl/workbook.xml', data: Buffer.from(workbook, 'utf8') },
      { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(rels, 'utf8') },
      { name: 'xl/sharedStrings.xml', data: Buffer.from(sharedStrings, 'utf8') },
      { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(sheet, 'utf8') },
    ]);

    const read = readXlsx(bytes);
    expect(read.sheets[0].rows[0][0].value).toBe('الصنف');
    expect(read.sheets[0].rows[0][1].value).toBeNull();
    expect(read.sheets[0].rows[0][2].value).toBe('السعر');
    // Row 2 was never written; it comes back as an empty row so row numbers in
    // the preview match the row numbers the shop sees in Excel.
    expect(read.sheets[0].rows[1]).toEqual([]);
    expect(read.sheets[0].rows[2][0].value).toBe(4);
    expect(read.sheets[0].rows[2][1]).toEqual({ value: null, formula: 'A3*2' });
  });

  it('says a file is not a spreadsheet instead of returning an empty one', () => {
    expect(() => readXlsx(Buffer.from('not a zip at all', 'utf8'))).toThrow(SpreadsheetError);
  });
});

describe('csv', () => {
  it('reads quoted fields with delimiters, newlines and a byte-order mark', () => {
    const rows = readCsv('\uFEFFname,qty,note\r\n"شاي, 250 جم",12,"two\nlines"\r\n');
    expect(rows).toEqual([
      ['name', 'qty', 'note'],
      ['شاي, 250 جم', '12', 'two\nlines'],
    ]);
  });

  it('detects a semicolon file', () => {
    expect(readCsv('a;b;c\n1;2;3\n')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ]);
  });
});
