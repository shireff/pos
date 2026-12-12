/**
 * Embeds a TrueType font into a PDF as a composite (Type 0) font
 * (Printing.md §2.5).
 *
 * The font is embedded rather than referenced by name: the desktop install is
 * offline and the machine that opens the PDF may have no Arabic font at all. A
 * PDF that names a font it cannot find substitutes something else, which is how
 * Arabic turns into boxes on a tax invoice.
 *
 * Encoding is Identity-H with `CIDToGIDMap /Identity`, so a character code in
 * the content stream *is* the glyph id from the font this code shaped. Nothing
 * re-maps it downstream, and a viewer draws exactly the glyphs chosen here.
 * A `ToUnicode` CMap is attached so the text layer still maps glyphs back to
 * characters.
 */
import type { TrueTypeFont } from '../text/ttf';
import { subsetTrueTypeFont } from './subset-font';
import { PdfWriter, pdfNumber, pdfUtf16HexString } from './writer';

/** The glyph ids a page uses, so only those are written to the ToUnicode map. */
export type UsedGlyphs = Map<number, Set<number>>;

/** Handles for an embedded font, as referenced from the content stream. */
export interface EmbeddedFont {
  /** Object id of the Type0 font, referenced as `/F<n> <id> 0 R`. */
  readonly fontObjectId: number;
  /** Resource name used in the content stream, e.g. `F1`. */
  readonly resourceName: string;
}

const BASE_NAME_PREFIX = 'PrintEmbedded';

/**
 * Embeds a font and returns its object id. `slot` gives the resource name so
 * two weights cannot collide.
 */
export function embedTrueTypeFont(
  writer: PdfWriter,
  font: TrueTypeFont,
  usedGlyphs: UsedGlyphs,
  slot: number,
  subset = true,
): EmbeddedFont {
  const baseFont = `${BASE_NAME_PREFIX}${slot}`;
  const metrics = font.metrics;
  const scale = 1000 / metrics.unitsPerEm;

  // ToUnicode: glyph id -> the character it was drawn for, so a viewer can copy
  // text out of the PDF. Built only from glyphs this document actually used.
  const toUnicodeEntries: string[] = [];
  for (const [glyphId, codePoints] of usedGlyphs) {
    for (const codePoint of codePoints) {
      toUnicodeEntries.push(`<${glyphId.toString(16).padStart(4, '0').toUpperCase()}> ${pdfUtf16HexString(String.fromCodePoint(codePoint))}`);
    }
  }
  const toUnicodeBody =
    `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n` +
    `/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n` +
    `/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n` +
    `1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n` +
    toUnicodeBlocks(toUnicodeEntries) +
    `endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`;
  const toUnicodeId = writer.addStream('', new TextEncoder().encode(toUnicodeBody));

  // Widths, in 1/1000 em, for every glyph the document used. Consecutive glyph
  // ids are grouped so the array stays compact on a long report.
  const widths: string[] = [];
  const glyphIds = [...usedGlyphs.keys()].sort((a, b) => a - b);
  let index = 0;
  while (index < glyphIds.length) {
    const start = glyphIds[index];
    const run: number[] = [start];
    while (index + 1 < glyphIds.length && glyphIds[index + 1] === glyphIds[index] + 1) {
      index += 1;
      run.push(glyphIds[index]);
    }
    widths.push(`${run[0]} [${run.map((gid) => pdfNumber(font.advanceWidth(gid) * scale)).join(' ')}]`);
    index += 1;
  }
  const widthArray = `[${widths.join(' ')}]`;

  // The font program, subsetted to the outlines this document draws. The glyph
  // id space is kept intact so `/CIDToGIDMap /Identity` still addresses the right
  // glyph; unused glyphs are emptied rather than renumbered (subset-font.ts).
  const program = subset ? subsetTrueTypeFont(font, new Set(usedGlyphs.keys())) : font.rawBytes;
  const fontFileId = writer.addStream(`/Length1 ${program.length}`, program);

  const flags = 4; // symbolic: the glyphs are addressed by id, not by name
  const descriptorId = writer.addObject(
    `<< /Type /FontDescriptor /FontName /${baseFont} /Flags ${flags} ` +
      `/FontBBox [${pdfNumber(metrics.bbox.xMin * scale)} ${pdfNumber(metrics.bbox.yMin * scale)} ${pdfNumber(metrics.bbox.xMax * scale)} ${pdfNumber(metrics.bbox.yMax * scale)}] ` +
      `/ItalicAngle ${pdfNumber(metrics.italicAngle)} /Ascent ${pdfNumber(metrics.ascender * scale)} ` +
      `/Descent ${pdfNumber(metrics.descender * scale)} /CapHeight ${pdfNumber(metrics.capHeight * scale)} ` +
      `/StemV ${metrics.weightClass >= 600 ? 120 : 80} /FontFile2 ${fontFileId} 0 R >>`,
  );

  const cidFontId = writer.addObject(
    `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${baseFont} ` +
      `/CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> ` +
      `/FontDescriptor ${descriptorId} 0 R /DW 1000 /W ${widthArray} /CIDToGIDMap /Identity >>`,
  );

  const fontObjectId = writer.addObject(
    `<< /Type /Font /Subtype /Type0 /BaseFont /${baseFont} /Encoding /Identity-H ` +
      `/DescendantFonts [${cidFontId} 0 R] /ToUnicode ${toUnicodeId} 0 R >>`,
  );

  return { fontObjectId, resourceName: `F${slot}` };
}

/** Splits ToUnicode entries into blocks of at most 100, as the CMap format requires. */
function toUnicodeBlocks(entries: readonly string[]): string {
  if (entries.length === 0) return '';
  const blocks: string[] = [];
  for (let start = 0; start < entries.length; start += 100) {
    const slice = entries.slice(start, start + 100);
    blocks.push(`${slice.length} beginbfchar\n${slice.join('\n')}\nendbfchar\n`);
  }
  return blocks.join('');
}
