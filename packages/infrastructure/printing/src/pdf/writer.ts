/**
 * A minimal PDF object writer (Printing.md §2.5).
 *
 * There is no PDF library in this project and no paid SDK is allowed, so the
 * PDF path writes the file itself: a header, a body of numbered objects, a
 * cross-reference table and a trailer. Only what the renderer emits is
 * supported — dictionaries, streams, and the standard page tree — which keeps
 * the writer small enough to be read and audited.
 */

/** A PDF object body: either literal bytes or text to be encoded as Latin-1. */
type ObjectBody = Uint8Array | string;

function latin1(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 0xff;
  return bytes;
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Escapes a string for use inside a PDF literal string `( ... )`. */
export function pdfLiteralString(text: string): string {
  let out = '(';
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === '(' || ch === ')' || ch === '\\') out += `\\${ch}`;
    else if (code < 32 || code > 126) out += `\\${code.toString(8).padStart(3, '0')}`;
    else out += ch;
  }
  return `${out})`;
}

/** Encodes text as a PDF hex string of UTF-16BE code units, with a BOM. */
export function pdfUtf16HexString(text: string): string {
  let hex = 'FEFF';
  for (let i = 0; i < text.length; i++) {
    hex += text.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase();
  }
  return `<${hex}>`;
}

/** Formats a number for a PDF content stream or dictionary. */
export function pdfNumber(value: number): string {
  if (!Number.isFinite(value)) throw new Error(`pdfNumber: ${value} is not finite`);
  const rounded = Math.round(value * 1000) / 1000;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

/** Builds a PDF file from numbered objects. */
export class PdfWriter {
  private readonly bodies = new Map<number, ObjectBody>();
  private nextId = 1;

  /** Reserves an object number to be filled in later, e.g. a page's parent. */
  public reserveId(): number {
    const id = this.nextId++;
    return id;
  }

  /** Adds an object and returns its id. */
  public addObject(body: ObjectBody): number {
    const id = this.reserveId();
    this.bodies.set(id, body);
    return id;
  }

  /** Adds a stream object with the given dictionary entries. */
  public addStream(dictionary: string, data: Uint8Array): number {
    const dict = dictionary.trim().replace(/^<<|>>$/g, '').trim();
    const head = `<< ${dict.length > 0 ? `${dict} ` : ''}/Length ${data.length} >>\nstream\n`;
    return this.addObject(concat([latin1(head), data, latin1('\nendstream')]));
  }

  /** Fills a reserved object. */
  public setObject(id: number, body: ObjectBody): void {
    this.bodies.set(id, body);
  }

  /** Serialises the file. `rootId` must be the document catalog. */
  public build(rootId: number, infoId?: number): Uint8Array {
    const parts: Uint8Array[] = [];
    // The binary comment line marks the file as binary for transfer tools.
    parts.push(latin1('%PDF-1.7\n%\u00e2\u00e3\u00cf\u00d3\n'));

    const offsets = new Map<number, number>();
    let position = parts[0].length;

    for (let id = 1; id < this.nextId; id++) {
      const body = this.bodies.get(id);
      if (body === undefined) throw new Error(`PdfWriter: object ${id} was reserved but never written`);
      const objectBytes = concat([latin1(`${id} 0 obj\n`), typeof body === 'string' ? latin1(body) : body, latin1('\nendobj\n')]);
      offsets.set(id, position);
      parts.push(objectBytes);
      position += objectBytes.length;
    }

    const xrefOffset = position;
    const count = this.nextId;
    let xref = `xref\n0 ${count}\n0000000000 65535 f \n`;
    for (let id = 1; id < count; id++) {
      xref += `${String(offsets.get(id) ?? 0).padStart(10, '0')} 00000 n \n`;
    }
    const trailer = `trailer\n<< /Size ${count} /Root ${rootId} 0 R${infoId !== undefined ? ` /Info ${infoId} 0 R` : ''} >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
    parts.push(latin1(xref + trailer));
    return concat(parts);
  }
}
