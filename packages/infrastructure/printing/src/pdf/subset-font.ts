/**
 * TrueType subsetting for PDF embedding (Printing.md §2.5).
 *
 * A PDF that embeds both weights whole is ~850 KB, which is a real cost on every
 * invoice a shop emails. The obvious fix — a subsetter that renumbers glyphs —
 * breaks this renderer, because the PDF addresses glyphs by id through
 * `CIDToGIDMap /Identity`: a renumbered glyph would be the wrong letter. So this
 * subsetter keeps the glyph id space intact and only removes the *outlines* of
 * glyphs the document never drew. `numGlyphs`, `loca` and the glyph ids all stay
 * exactly as they were, and an unused glyph becomes empty rather than absent.
 *
 * The result is a structurally valid TrueType with the same metrics tables and a
 * much smaller `glyf`. A test renders the same document with and without
 * subsetting and compares the pixels, so "the glyphs are identical" is checked
 * rather than assumed.
 */
import type { TrueTypeFont } from '../text/ttf';

/** Tables copied verbatim. `glyf`, `loca` and `head` are rebuilt. */
const COPIED_TABLES = ['hhea', 'maxp', 'hmtx', 'OS/2', 'name', 'post', 'cvt ', 'fpgm', 'prep', 'gasp', 'cmap'] as const;

/** Sum of a table's bytes as big-endian 32-bit words, as the format defines it. */
function tableChecksum(data: Uint8Array): number {
  let sum = 0;
  const padded = data.length + ((4 - (data.length % 4)) % 4);
  for (let offset = 0; offset < padded; offset += 4) {
    let word = 0;
    for (let byte = 0; byte < 4; byte++) {
      const index = offset + byte;
      word = (word << 8) | (index < data.length ? data[index] : 0);
    }
    sum = (sum + (word >>> 0)) >>> 0;
  }
  return sum;
}

/** Rounds a length up to a 4-byte boundary. */
function align4(value: number): number {
  return (value + 3) & ~3;
}

/** Reads a big-endian uint16 from a table. */
function readU16(data: Uint8Array, offset: number): number {
  return (data[offset] << 8) | data[offset + 1];
}

/** Writes a big-endian uint16 into a buffer. */
function writeU16(target: Uint8Array, offset: number, value: number): void {
  target[offset] = (value >>> 8) & 0xff;
  target[offset + 1] = value & 0xff;
}

/** Writes a big-endian uint32 into a buffer. */
function writeU32(target: Uint8Array, offset: number, value: number): void {
  target[offset] = (value >>> 24) & 0xff;
  target[offset + 1] = (value >>> 16) & 0xff;
  target[offset + 2] = (value >>> 8) & 0xff;
  target[offset + 3] = value & 0xff;
}

/**
 * Builds a font program containing only the outlines of `usedGlyphIds`.
 *
 * Composite components are pulled in automatically: a kept glyph that is built
 * from others keeps those too, or it would print as a hole.
 */
export function subsetTrueTypeFont(font: TrueTypeFont, usedGlyphIds: ReadonlySet<number>): Uint8Array {
  const numGlyphs = font.numGlyphs;
  const glyfTable = font.tableData('glyf');
  const locaTable = font.tableData('loca');
  const head = font.tableData('head');
  if (!glyfTable || !locaTable || !head) {
    throw new Error('subsetTrueTypeFont: the font has no glyf, loca or head table, so it is not a TrueType outline font');
  }

  // Glyph 0 (.notdef) is always kept; a viewer falls back to it for anything
  // missing, and a font without it is invalid.
  const keep = new Set<number>([0]);
  for (const glyphId of usedGlyphIds) {
    if (glyphId >= 0 && glyphId < numGlyphs) keep.add(glyphId);
  }
  // Pull in composite components, following nesting.
  const queue = [...keep];
  while (queue.length > 0) {
    const glyphId = queue.pop() as number;
    for (const component of font.componentGlyphIds(glyphId)) {
      if (!keep.has(component) && component < numGlyphs) {
        keep.add(component);
        queue.push(component);
      }
    }
  }

  // Rebuild glyf and loca in the long loca format, keeping glyph ids in place.
  const originalLongLoca = ((head[50] << 8) | head[51]) === 1;
  const glyphOffsets: number[] = new Array(numGlyphs + 1).fill(0);
  const glyphChunks: Uint8Array[] = [];
  let cursor = 0;
  for (let glyphId = 0; glyphId < numGlyphs; glyphId++) {
    glyphOffsets[glyphId] = cursor;
    if (!keep.has(glyphId)) continue;
    const start = originalLongLoca
      ? ((locaTable[glyphId * 4] << 24) | (locaTable[glyphId * 4 + 1] << 16) | (locaTable[glyphId * 4 + 2] << 8) | locaTable[glyphId * 4 + 3]) >>> 0
      : readU16(locaTable, glyphId * 2) * 2;
    const end = originalLongLoca
      ? ((locaTable[(glyphId + 1) * 4] << 24) | (locaTable[(glyphId + 1) * 4 + 1] << 16) | (locaTable[(glyphId + 1) * 4 + 2] << 8) | locaTable[(glyphId + 1) * 4 + 3]) >>> 0
      : readU16(locaTable, (glyphId + 1) * 2) * 2;
    if (end <= start) continue;
    const data = glyfTable.subarray(start, end);
    glyphChunks.push(data);
    cursor += align4(data.length);
  }
  glyphOffsets[numGlyphs] = cursor;

  const glyf = new Uint8Array(cursor);
  const loca = new Uint8Array((numGlyphs + 1) * 4);
  let writeCursor = 0;
  for (let glyphId = 0; glyphId < numGlyphs; glyphId++) {
    writeU32(loca, glyphId * 4, glyphOffsets[glyphId]);
  }
  writeU32(loca, numGlyphs * 4, cursor);
  for (const chunk of glyphChunks) {
    glyf.set(chunk, writeCursor);
    writeCursor += align4(chunk.length);
  }

  const newHead = new Uint8Array(head);
  // Long loca offsets, and a zeroed checksum adjustment that is recomputed at
  // the end over the whole file.
  writeU16(newHead, 50, 1);
  writeU32(newHead, 8, 0);

  const tables = new Map<string, Uint8Array>();
  for (const tag of COPIED_TABLES) {
    const data = font.tableData(tag);
    if (data) tables.set(tag, data);
  }
  tables.set('head', newHead);
  tables.set('glyf', glyf);
  tables.set('loca', loca);

  const tags = [...tables.keys()].sort();
  const numTables = tags.length;
  const header = new Uint8Array(12);
  writeU32(header, 0, 0x00010000);
  writeU16(header, 4, numTables);
  let entrySelector = 0;
  while (1 << (entrySelector + 1) <= numTables) entrySelector++;
  const searchRange = 16 * (1 << entrySelector);
  writeU16(header, 6, searchRange);
  writeU16(header, 8, entrySelector);
  writeU16(header, 10, numTables * 16 - searchRange);

  const directory = new Uint8Array(numTables * 16);
  const body: Uint8Array[] = [];
  let offset = 12 + directory.length;
  for (let index = 0; index < numTables; index++) {
    const tag = tags[index];
    const data = tables.get(tag) as Uint8Array;
    const entry = index * 16;
    for (let byte = 0; byte < 4; byte++) directory[entry + byte] = tag.charCodeAt(byte) & 0xff;
    writeU32(directory, entry + 4, tableChecksum(data));
    writeU32(directory, entry + 8, offset);
    writeU32(directory, entry + 12, data.length);
    const padded = new Uint8Array(align4(data.length));
    padded.set(data);
    body.push(padded);
    offset += padded.length;
  }

  const total = 12 + directory.length + body.reduce((sum, part) => sum + part.length, 0);
  const output = new Uint8Array(total);
  output.set(header, 0);
  output.set(directory, 12);
  let writeOffset = 12 + directory.length;
  for (const part of body) {
    output.set(part, writeOffset);
    writeOffset += part.length;
  }

  // head.checkSumAdjustment is the value that makes the whole file sum to a
  // constant. Some validators check it; setting it correctly costs one pass.
  const headOffset = (() => {
    for (let index = 0; index < numTables; index++) {
      const entry = 12 + index * 16;
      const tag = String.fromCharCode(output[entry], output[entry + 1], output[entry + 2], output[entry + 3]);
      if (tag === 'head') return (output[entry + 8] << 24 | output[entry + 9] << 16 | output[entry + 10] << 8 | output[entry + 11]) >>> 0;
    }
    return -1;
  })();
  if (headOffset >= 0) {
    const adjustment = (0xb1b0afba - tableChecksum(output)) >>> 0;
    writeU32(output, headOffset + 8, adjustment);
  }

  return output;
}
