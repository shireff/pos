/**
 * CSV, for the shop that saves the template as a comma-separated file.
 *
 * The template is a workbook because it needs a second sheet listing the accepted
 * values, and a CSV cannot carry that. But a shop that only has a plain text
 * editor, or an export from another system, still deserves a working import, so
 * the parser reads RFC 4180 with the three delimiters shops actually produce
 * (comma, semicolon, tab) and reports nothing it cannot represent: a CSV import
 * is one sheet, and the importer says so in the preview.
 */

/** Reads CSV text into rows. Quoted fields may contain delimiters and newlines. */
export function readCsv(input: string, delimiter?: string): string[][] {
  // A byte-order mark is not part of the first header; leaving it in makes
  // "Product name" and "\uFEFFProduct name" different headers.
  const text = input.replace(/^\uFEFF/, '');
  const separator = delimiter ?? detectDelimiter(text);

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index++;
        } else {
          quoted = false;
        }
      } else {
        field += character;
      }
      continue;
    }
    if (character === '"') {
      quoted = true;
      continue;
    }
    if (character === separator) {
      row.push(field);
      field = '';
      continue;
    }
    if (character === '\r') {
      if (text[index + 1] === '\n') index++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      continue;
    }
    if (character === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      continue;
    }
    field += character;
  }

  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  // A trailing newline produces one empty row; it is not data.
  return rows.filter((candidate, index) => index < rows.length - 1 || candidate.some((cell) => cell !== ''));
}

/** Picks the delimiter the file most likely uses, from its first line. */
export function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const candidates = [',', ';', '\t'];
  let best = ',';
  let bestCount = -1;
  for (const candidate of candidates) {
    // Count outside quotes only, so a comma inside an address does not decide it.
    let count = 0;
    let quoted = false;
    for (const character of firstLine) {
      if (character === '"') quoted = !quoted;
      else if (character === candidate && !quoted) count++;
    }
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return best;
}
