/**
 * Reads a workbook a shop actually has.
 *
 * The files that arrive here are produced by Excel, LibreOffice, Google Sheets,
 * Numbers or by this codec's own writer, and they agree on very little beyond the
 * format: strings may be inline or in a shared table, a formula cell may carry a
 * cached value or none at all, and cells may be omitted entirely when empty. The
 * reader handles those cases and reports a file it cannot read as a
 * `SpreadsheetError` with a reason, never as a half-parsed table.
 *
 * A formula cell comes back with both the expression and the cached value the
 * writing application stored. The cached value is what the importer compares its
 * own arithmetic against, and the expression is what lets the preview say which
 * cell disagreed.
 */
import { childElements, firstChild, stripTags, textOf, unescapeXml } from './xml';
import { readZip, ZipFormatError, type ZipEntry } from './zip';

/** Raised when a file cannot be read as a spreadsheet. */
export class SpreadsheetError extends Error {
  public readonly code: 'not-a-spreadsheet' | 'unsupported' | 'corrupt';

  public constructor(code: SpreadsheetError['code'], message: string) {
    super(message);
    this.name = 'SpreadsheetError';
    this.code = code;
  }
}

/** One cell as read back. */
export interface ReadCell {
  /** The value the file carries: text, number, boolean, or null when empty. */
  readonly value: string | number | boolean | null;
  /** The formula, when the cell is a formula cell. */
  readonly formula?: string;
}

/** One worksheet as read back. */
export interface ReadSheet {
  readonly name: string;
  /** Rows as the sheet has them; a gap is an empty row, a gap in a row is a null cell. */
  readonly rows: ReadCell[][];
}

/** A workbook as read back. */
export interface ReadWorkbook {
  readonly sheets: ReadSheet[];
}

/** Splits an `A1` reference into zero-based row and column. */
export function parseCellReference(reference: string): { row: number; column: number } | null {
  const match = /^([A-Z]+)(\d+)$/.exec(reference.trim().toUpperCase());
  if (!match) return null;
  let column = 0;
  for (const letter of match[1]) column = column * 26 + (letter.charCodeAt(0) - 64);
  return { row: Number(match[2]) - 1, column: column - 1 };
}

function entryByName(entries: readonly ZipEntry[], name: string): ZipEntry | undefined {
  return entries.find((entry) => entry.name === name);
}

/** Reads the shared-string table, when the file has one. */
function readSharedStrings(entries: readonly ZipEntry[]): string[] {
  const entry = entryByName(entries, 'xl/sharedStrings.xml');
  if (!entry) return [];
  const xml = Buffer.from(entry.data).toString('utf8');
  return childElements(xml, 'si').map((item) => textOf(item.inner));
}

/** Maps a worksheet part path onto the archive, which may or may not lead with a slash. */
function resolvePartPath(target: string): string {
  const cleaned = target.replace(/^\/+/, '');
  return cleaned.startsWith('xl/') ? cleaned : `xl/${cleaned}`;
}

/** Reads one cell. */
function readCell(xml: string, sharedStrings: readonly string[]): ReadCell {
  const type = /\st="([^"]+)"/.exec(xml)?.[1];
  const formulaElement = firstChild(xml, 'f');
  const valueElement = firstChild(xml, 'v');
  const rawValue = valueElement ? unescapeXml(stripTags(valueElement.inner)) : '';
  const formula = formulaElement ? unescapeXml(stripTags(formulaElement.inner)) : undefined;

  if (type === 'inlineStr') {
    const inline = firstChild(xml, 'is');
    const value = inline ? textOf(inline.inner) : '';
    return formula ? { value, formula } : { value };
  }
  if (type === 's') {
    const index = Number(rawValue);
    const value = Number.isInteger(index) ? (sharedStrings[index] ?? '') : '';
    return formula ? { value, formula } : { value };
  }
  if (type === 'str') {
    return formula ? { value: rawValue, formula } : { value: rawValue };
  }
  if (type === 'b') {
    return formula ? { value: rawValue === '1', formula } : { value: rawValue === '1' };
  }
  if (type === 'e') {
    // An error cell (#N/A, #DIV/0!) is not a number the shop meant to type. It is
    // reported as its text so the importer can say which cell is broken.
    return formula ? { value: rawValue, formula } : { value: rawValue };
  }
  if (rawValue === '') return formula ? { value: null, formula } : { value: null };

  const numeric = Number(rawValue);
  const value = Number.isFinite(numeric) ? numeric : rawValue;
  return formula ? { value, formula } : { value };
}

/** Reads a worksheet part into rows. */
function readSheet(xml: string, sharedStrings: readonly string[]): ReadCell[][] {
  const sheetData = firstChild(xml, 'sheetData');
  if (!sheetData) return [];

  const rows: ReadCell[][] = [];
  for (const row of childElements(sheetData.inner, 'row')) {
    const rowIndex = Number(row.attributes.r ?? rows.length + 1) - 1;
    const cells: ReadCell[] = [];
    for (const cell of childElements(row.inner, 'c')) {
      const reference = cell.attributes.r;
      const position = reference ? parseCellReference(reference) : null;
      const column = position ? position.column : cells.length;
      // A cell may be omitted when it is empty, so the column comes from the
      // reference and not from the order the cells happen to appear in.
      while (cells.length < column) cells.push({ value: null });
      cells[column] = readCell(`<c ${Object.entries(cell.attributes).map(([k, v]) => `${k}="${v}"`).join(' ')}>${cell.inner}</c>`, sharedStrings);
    }
    while (rows.length < rowIndex) rows.push([]);
    rows[rowIndex] = cells;
  }
  return rows;
}

/**
 * Reads a workbook from bytes.
 *
 * Throws `SpreadsheetError` when the bytes are not a workbook this reader
 * understands. It never returns a partial workbook: a caller that gets a result
 * can trust every sheet in it was read.
 */
export function readXlsx(bytes: Uint8Array): ReadWorkbook {
  let entries: ZipEntry[];
  try {
    entries = readZip(bytes);
  } catch (error) {
    if (error instanceof ZipFormatError) {
      throw new SpreadsheetError('not-a-spreadsheet', error.message);
    }
    throw error;
  }

  const workbookEntry = entryByName(entries, 'xl/workbook.xml');
  if (!workbookEntry) {
    throw new SpreadsheetError('not-a-spreadsheet', 'the file is a zip archive but has no xl/workbook.xml');
  }

  const workbookXml = Buffer.from(workbookEntry.data).toString('utf8');
  const sheetsElement = firstChild(workbookXml, 'sheets');
  if (!sheetsElement) throw new SpreadsheetError('corrupt', 'the workbook declares no sheets');

  const relsEntry = entryByName(entries, 'xl/_rels/workbook.xml.rels');
  const relsXml = relsEntry ? Buffer.from(relsEntry.data).toString('utf8') : '';
  const targets = new Map<string, string>();
  for (const relationship of childElements(relsXml, 'Relationship')) {
    if (relationship.attributes.Id && relationship.attributes.Target) {
      targets.set(relationship.attributes.Id, relationship.attributes.Target);
    }
  }

  const sharedStrings = readSharedStrings(entries);
  const sheets: ReadSheet[] = [];

  for (const sheet of childElements(sheetsElement.inner, 'sheet')) {
    const name = sheet.attributes.name ?? '';
    const relationshipId = sheet.attributes['r:id'];
    const target = relationshipId ? targets.get(relationshipId) : undefined;
    if (!target) {
      throw new SpreadsheetError('corrupt', `sheet "${name}" has no part in the archive`);
    }
    const part = entryByName(entries, resolvePartPath(target));
    if (!part) {
      throw new SpreadsheetError('corrupt', `sheet part "${target}" is missing from the archive`);
    }
    sheets.push({ name, rows: readSheet(Buffer.from(part.data).toString('utf8'), sharedStrings) });
  }

  return { sheets };
}
