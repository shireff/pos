/**
 * Writes a workbook Excel, LibreOffice, Google Sheets and Numbers all open.
 *
 * The parts written are the minimum a spreadsheet application insists on:
 * content types, package relationships, the workbook, its relationship part, one
 * stylesheet and one part per sheet. Strings are written inline rather than in a
 * shared-string table, because a shared table is an optimisation for large files
 * and one more thing that can disagree with the cell that points at it.
 *
 * Two details exist for this product rather than for the format:
 *
 * - `rightToLeft` sets the sheet's reading direction, so an Arabic shop opens the
 *   template with the first column on the right, where it reads it.
 * - A money cell carries the `0.00` format, so `12.5` shows as `12.50` and the
 *   shop sees the same number the importer will read.
 */
import { escapeXml } from './xml';
import { writeZip } from './zip';

/** A cell as the writer understands it. */
export type XlsxCell =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'number'; readonly value: number; readonly money?: boolean }
  | {
      readonly kind: 'formula';
      readonly formula: string;
      /** The value a reader sees before the application recalculates. */
      readonly cached: number;
      readonly money?: boolean;
    }
  | { readonly kind: 'blank' };

/** Shorthands so a caller reads like a table. */
export const text = (value: string): XlsxCell => ({ kind: 'text', text: value });
export const num = (value: number): XlsxCell => ({ kind: 'number', value });
export const money = (value: number): XlsxCell => ({ kind: 'number', value, money: true });
export const formula = (expression: string, cached: number, format: 'money' | 'number' = 'money'): XlsxCell => ({
  kind: 'formula',
  formula: expression,
  cached,
  money: format === 'money',
});
export const blank = (): XlsxCell => ({ kind: 'blank' });

/** One worksheet. */
export interface SheetInput {
  readonly name: string;
  readonly rows: readonly (readonly XlsxCell[])[];
  /** Style the first row as a heading and freeze it. */
  readonly headerRow?: boolean;
  /** Read the sheet right to left (Arabic). */
  readonly rightToLeft?: boolean;
  /** Column widths in characters, by zero-based column index. */
  readonly columnWidths?: Readonly<Record<number, number>>;
}

/** Cell style indexes in the stylesheet this writer emits. */
const STYLE = { plain: 0, heading: 1, money: 2 } as const;

/** Converts a zero-based column index to its letters (0 → A, 26 → AA). */
export function columnLetters(index: number): string {
  let remaining = index;
  let letters = '';
  do {
    letters = String.fromCharCode(65 + (remaining % 26)) + letters;
    remaining = Math.floor(remaining / 26) - 1;
  } while (remaining >= 0);
  return letters;
}

/** The `A1` reference of a zero-based row and column. */
export function cellReference(row: number, column: number): string {
  return `${columnLetters(column)}${row + 1}`;
}

function renderCell(cell: XlsxCell, row: number, column: number, heading: boolean): string {
  const reference = cellReference(row, column);
  switch (cell.kind) {
    case 'blank':
      return '';
    case 'text':
      if (cell.text === '') return '';
      return `<c r="${reference}"${heading ? ` s="${STYLE.heading}"` : ''} t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell.text)}</t></is></c>`;
    case 'number':
      return `<c r="${reference}"${cell.money ? ` s="${STYLE.money}"` : ''}><v>${cell.value}</v></c>`;
    case 'formula':
      return `<c r="${reference}"${cell.money ? ` s="${STYLE.money}"` : ''}><f>${escapeXml(cell.formula)}</f><v>${cell.cached}</v></c>`;
  }
}

function renderSheet(sheet: SheetInput): string {
  const rows = sheet.rows
    .map((cells, rowIndex) => {
      const heading = sheet.headerRow === true && rowIndex === 0;
      const rendered = cells
        .map((cell, columnIndex) => renderCell(cell, rowIndex, columnIndex, heading))
        .join('');
      if (rendered === '') return '';
      // Row heights and spans are optional; the row reference is what a reader
      // uses to keep a row's position after an empty one above it.
      return `<row r="${rowIndex + 1}">${rendered}</row>`;
    })
    .join('');

  const widths = Object.entries(sheet.columnWidths ?? {})
    .map(([index, width]) => `<col min="${Number(index) + 1}" max="${Number(index) + 1}" width="${width}" customWidth="1"/>`)
    .join('');

  const pane = sheet.headerRow
    ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'
    : '';

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetViews><sheetView workbookViewId="0"${sheet.rightToLeft ? ' rightToLeft="1"' : ''}>${pane}</sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>${widths ? `<cols>${widths}</cols>` : ''}
<sheetData>${rows}</sheetData>
</worksheet>`;
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="0.00"/></numFmts>
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border/></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="3">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

/**
 * Builds the workbook bytes.
 *
 * `modifiedAt` is a parameter rather than the clock so the same template built
 * twice is byte-identical; the template test asserts on that instead of keeping a
 * binary fixture in the repository.
 */
export function writeXlsx(sheets: readonly SheetInput[], modifiedAt?: Date): Uint8Array {
  if (sheets.length === 0) throw new Error('writeXlsx: a workbook needs at least one sheet');

  const seen = new Set<string>();
  for (const sheet of sheets) {
    if (sheet.name.length === 0 || sheet.name.length > 31) {
      throw new Error(`writeXlsx: sheet name "${sheet.name}" must be 1 to 31 characters`);
    }
    if (/[\\/?*[\]:]/.test(sheet.name)) {
      throw new Error(`writeXlsx: sheet name "${sheet.name}" cannot contain \\ / ? * [ ] :`);
    }
    if (seen.has(sheet.name)) throw new Error(`writeXlsx: duplicate sheet name "${sheet.name}"`);
    seen.add(sheet.name);
  }

  const sheetEntries = sheets.map((sheet, index) => ({
    name: `xl/worksheets/sheet${index + 1}.xml`,
    data: Buffer.from(renderSheet(sheet), 'utf8'),
  }));

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
${sheets
  .map(
    (_sheet, index) =>
      `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
  )
  .join('\n')}
</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets>
${sheets
  .map(
    (sheet, index) =>
      `<sheet name="${escapeXml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`,
  )
  .join('\n')}
</sheets>
</workbook>`;

  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${sheets
  .map(
    (_sheet, index) =>
      `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
  )
  .join('\n')}
<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  return writeZip(
    [
      { name: '[Content_Types].xml', data: Buffer.from(contentTypes, 'utf8') },
      { name: '_rels/.rels', data: Buffer.from(rootRels, 'utf8') },
      { name: 'xl/workbook.xml', data: Buffer.from(workbook, 'utf8') },
      { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(workbookRels, 'utf8') },
      { name: 'xl/styles.xml', data: Buffer.from(STYLES, 'utf8') },
      ...sheetEntries,
    ],
    modifiedAt,
  );
}
