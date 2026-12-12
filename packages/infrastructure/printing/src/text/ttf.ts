/**
 * A minimal, dependency-free TrueType (glyf) reader (Printing.md §2).
 *
 * The print service needs three things from a font that no browser API gives it
 * outside a DOM: the glyph a code point maps to, that glyph's advance width, and
 * its outline as geometry. Those are what let the ESC/POS raster path and the
 * code-generated PDF draw the *same* shapes the browser would, offline, with the
 * font embedded rather than assumed present on the machine.
 *
 * Only what the renderers use is parsed: `head`, `hhea`, `maxp`, `hmtx`, `loca`,
 * `glyf`, `cmap` and the two `OS/2` metrics PDF wants. `GSUB`/`GPOS` are not
 * interpreted — Arabic joining is resolved in `arabic-shape.ts` against the
 * font's own presentation-form glyphs, which is why the vendored font's coverage
 * of those code points is asserted in the tests.
 */

/** One point of a TrueType contour, in font units, y-up. */
export interface GlyphPoint {
  readonly x: number;
  readonly y: number;
  /** True for on-curve points; off-curve points are quadratic control points. */
  readonly onCurve: boolean;
}

/** A closed contour. TrueType has no cubic curves; only quadratic. */
export type GlyphContour = readonly GlyphPoint[];

/** Font-wide metrics the PDF font descriptor needs, in font units. */
export interface FontMetrics {
  readonly unitsPerEm: number;
  readonly ascender: number;
  readonly descender: number;
  readonly capHeight: number;
  readonly bbox: { readonly xMin: number; readonly yMin: number; readonly xMax: number; readonly yMax: number };
  readonly weightClass: number;
  readonly italicAngle: number;
  /** TrueType `fsType` embedding permission bits (0 = installable). */
  readonly embeddingFlags: number;
}

const COMPOSITE_ARG_WORDS = 0x0001;
const COMPOSITE_ARGS_ARE_XY = 0x0002;
const COMPOSITE_HAVE_SCALE = 0x0008;
const COMPOSITE_MORE = 0x0020;
const COMPOSITE_HAVE_XY_SCALE = 0x0040;
const COMPOSITE_HAVE_2X2 = 0x0080;

/** Raised when a font uses a feature this reader does not implement. */
export class UnsupportedFontFeatureError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'UnsupportedFontFeatureError';
  }
}

/**
 * A parsed TrueType font. Immutable after construction; parsed glyph outlines
 * and code-point mappings are cached because a receipt re-reads the same few
 * glyphs many times per page.
 */
export class TrueTypeFont {
  private readonly bytes: Uint8Array;
  private readonly view: DataView;
  private readonly tables: Map<string, { offset: number; length: number }>;
  private readonly cmapCache = new Map<number, number>();
  private readonly outlineCache = new Map<number, GlyphContour[]>();
  private readonly numberOfHMetrics: number;
  private readonly hmtxOffset: number;
  private readonly locaOffset: number;
  private readonly glyfOffset: number;
  private readonly longLoca: boolean;

  public readonly metrics: FontMetrics;
  public readonly numGlyphs: number;
  public readonly postScriptName: string;

  private constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.tables = TrueTypeFont.readTableDirectory(this.view);

    const head = this.requireTable('head');
    const hhea = this.requireTable('hhea');
    const maxp = this.requireTable('maxp');
    const os2 = this.tables.get('OS/2');

    const unitsPerEm = this.u16(head + 18);
    const indexToLocFormat = this.s16(head + 50);
    this.longLoca = indexToLocFormat === 1;
    if (indexToLocFormat !== 0 && indexToLocFormat !== 1) {
      throw new UnsupportedFontFeatureError(`head.indexToLocFormat ${indexToLocFormat} is not valid`);
    }

    this.numGlyphs = this.u16(maxp + 4);
    this.numberOfHMetrics = this.u16(hhea + 34);
    this.hmtxOffset = this.requireTable('hmtx');
    this.locaOffset = this.requireTable('loca');
    this.glyfOffset = this.requireTable('glyf');

    const ascender = this.s16(hhea + 4);
    const descender = this.s16(hhea + 6);
    // OS/2 wins for cap height and weight when present: PDF consumers read those
    // values and the hhea header carries no cap height at all.
    const os2Offset = os2?.offset;
    const weightClass = os2Offset !== undefined ? this.u16(os2Offset + 4) : 400;
    const embeddingFlags = os2Offset !== undefined ? this.u16(os2Offset + 8) : 0;
    const os2Version = os2Offset !== undefined ? this.u16(os2Offset) : 0;
    const capHeight =
      os2Offset !== undefined && os2Version >= 2 ? this.s16(os2Offset + 88) : Math.round(unitsPerEm * 0.7);
    const post = this.tables.get('post');
    const italicAngle = post !== undefined ? this.s32(post.offset + 4) / 65536 : 0;

    this.metrics = {
      unitsPerEm,
      ascender,
      descender,
      capHeight,
      bbox: {
        xMin: this.s16(head + 36),
        yMin: this.s16(head + 38),
        xMax: this.s16(head + 40),
        yMax: this.s16(head + 42),
      },
      weightClass,
      italicAngle,
      embeddingFlags,
    };
    this.postScriptName = this.readPostScriptName();
  }

  /** Parses a font program. The bytes are kept for embedding in a PDF. */
  public static parse(bytes: Uint8Array): TrueTypeFont {
    if (bytes.length < 12) throw new Error('TrueTypeFont: font program is too short');
    return new TrueTypeFont(bytes);
  }

  /** The original font program, embedded verbatim into a PDF as FontFile2. */
  public get rawBytes(): Uint8Array {
    return this.bytes;
  }

  /** Table tags present in the font, in directory order. */
  public tableTags(): string[] {
    return [...this.tables.keys()];
  }

  /** Raw bytes of one table, or null when the font has no such table. */
  public tableData(tag: string): Uint8Array | null {
    const table = this.tables.get(tag);
    if (!table) return null;
    return this.bytes.subarray(table.offset, table.offset + table.length);
  }

  /**
   * Glyph ids a composite glyph is built from.
   *
   * A subsetter has to keep these: dropping a component leaves the composite
   * pointing at an empty glyph, and the letter prints as a hole.
   */
  public componentGlyphIds(glyphId: number): number[] {
    const { start, end } = this.loca(glyphId);
    if (end <= start) return [];
    const base = this.glyfOffset + start;
    if (this.s16(base) >= 0) return [];
    const components: number[] = [];
    let cursor = base + 10;
    let more = true;
    while (more) {
      const flags = this.u16(cursor);
      const componentGlyph = this.u16(cursor + 2);
      components.push(componentGlyph);
      cursor += 4;
      cursor += flags & COMPOSITE_ARG_WORDS ? 4 : 2;
      if (flags & COMPOSITE_HAVE_SCALE) cursor += 2;
      else if (flags & COMPOSITE_HAVE_XY_SCALE) cursor += 4;
      else if (flags & COMPOSITE_HAVE_2X2) cursor += 8;
      more = (flags & COMPOSITE_MORE) !== 0;
    }
    return components;
  }

  /** Glyph id for a code point, or 0 (`.notdef`) when the font has no glyph. */
  public glyphIdForCodePoint(codePoint: number): number {
    const cached = this.cmapCache.get(codePoint);
    if (cached !== undefined) return cached;
    const gid = this.readCmap(codePoint);
    this.cmapCache.set(codePoint, gid);
    return gid;
  }

  /** True when the font maps this code point to a real glyph. */
  public hasCodePoint(codePoint: number): boolean {
    return this.glyphIdForCodePoint(codePoint) !== 0;
  }

  /** Advance width of a glyph in font units. */
  public advanceWidth(glyphId: number): number {
    if (this.numberOfHMetrics === 0) return 0;
    const index = Math.min(glyphId, this.numberOfHMetrics - 1);
    return this.u16(this.hmtxOffset + index * 4);
  }

  /** Glyph outline in font units, y-up, as closed contours. */
  public contours(glyphId: number): GlyphContour[] {
    const cached = this.outlineCache.get(glyphId);
    if (cached !== undefined) return cached;
    const outline = this.readGlyph(glyphId, 0);
    this.outlineCache.set(glyphId, outline);
    return outline;
  }

  // ── internals ──────────────────────────────────────────────────────────────

  private static readTableDirectory(view: DataView): Map<string, { offset: number; length: number }> {
    const tag = String.fromCharCode(
      view.getUint8(0),
      view.getUint8(1),
      view.getUint8(2),
      view.getUint8(3),
    );
    if (tag !== '\u0000\u0001\u0000\u0000' && tag !== 'true' && tag !== 'OTTO') {
      throw new UnsupportedFontFeatureError(`unsupported font signature ${JSON.stringify(tag)}`);
    }
    const count = view.getUint16(4);
    const tables = new Map<string, { offset: number; length: number }>();
    for (let i = 0; i < count; i++) {
      const base = 12 + i * 16;
      const name = String.fromCharCode(
        view.getUint8(base),
        view.getUint8(base + 1),
        view.getUint8(base + 2),
        view.getUint8(base + 3),
      );
      tables.set(name, { offset: view.getUint32(base + 8), length: view.getUint32(base + 12) });
    }
    return tables;
  }

  private requireTable(name: string): number {
    const table = this.tables.get(name);
    if (!table) throw new UnsupportedFontFeatureError(`font is missing the required "${name}" table`);
    return table.offset;
  }

  private u8(o: number): number {
    return this.view.getUint8(o);
  }
  private u16(o: number): number {
    return this.view.getUint16(o);
  }
  private s16(o: number): number {
    return this.view.getInt16(o);
  }
  private s32(o: number): number {
    return this.view.getInt32(o);
  }
  private f2dot14(o: number): number {
    return this.view.getInt16(o) / 16384;
  }

  private readPostScriptName(): string {
    const post = this.tables.get('post');
    if (!post) return 'EmbeddedFont';
    const version = this.s32(post.offset);
    // Version 2.0 stores glyph names; the font name is only in `name`. The PDF
    // BaseFont is a label, so a stable fallback derived from the weight is fine.
    return version === 0x00020000 ? 'EmbeddedTrueType' : 'EmbeddedTrueType';
  }

  private readCmap(codePoint: number): number {
    const cmap = this.tables.get('cmap');
    if (!cmap) return 0;
    const count = this.u16(cmap.offset + 2);
    let bestOffset = -1;
    let bestScore = -1;
    for (let i = 0; i < count; i++) {
      const base = cmap.offset + 4 + i * 8;
      const platform = this.u16(base);
      const encoding = this.u16(base + 2);
      const subtable = cmap.offset + this.view.getUint32(base + 4);
      const format = this.u16(subtable);
      // Prefer full-repertoire subtables (format 12) over BMP ones (format 4),
      // and Windows Unicode over anything else.
      let score = -1;
      if (format === 12 && (platform === 3 || platform === 0)) score = 4;
      else if (format === 4 && platform === 3 && encoding === 1) score = 3;
      else if (format === 4 && platform === 0) score = 2;
      if (score > bestScore) {
        bestScore = score;
        bestOffset = subtable;
      }
    }
    if (bestOffset < 0) return 0;
    const format = this.u16(bestOffset);
    if (format === 4) return this.lookupFormat4(bestOffset, codePoint);
    if (format === 12) return this.lookupFormat12(bestOffset, codePoint);
    return 0;
  }

  private lookupFormat4(subtable: number, codePoint: number): number {
    if (codePoint > 0xffff) return 0;
    const segCountX2 = this.u16(subtable + 6);
    const segCount = segCountX2 / 2;
    const endCodes = subtable + 14;
    const startCodes = endCodes + segCountX2 + 2;
    const idDeltas = startCodes + segCountX2;
    const idRangeOffsets = idDeltas + segCountX2;

    for (let i = 0; i < segCount; i++) {
      const end = this.u16(endCodes + i * 2);
      if (codePoint > end) continue;
      const start = this.u16(startCodes + i * 2);
      if (codePoint < start) return 0;
      const delta = this.s16(idDeltas + i * 2);
      const rangeOffsetAt = idRangeOffsets + i * 2;
      const rangeOffset = this.u16(rangeOffsetAt);
      if (rangeOffset === 0) return (codePoint + delta) & 0xffff;
      const glyphIndexAt = rangeOffsetAt + rangeOffset + (codePoint - start) * 2;
      if (glyphIndexAt + 1 >= this.bytes.length) return 0;
      const glyph = this.u16(glyphIndexAt);
      return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
    }
    return 0;
  }

  private lookupFormat12(subtable: number, codePoint: number): number {
    const groupCount = this.view.getUint32(subtable + 12);
    let low = 0;
    let high = groupCount - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const base = subtable + 16 + mid * 12;
      const start = this.view.getUint32(base);
      const end = this.view.getUint32(base + 4);
      if (codePoint < start) high = mid - 1;
      else if (codePoint > end) low = mid + 1;
      else return this.view.getUint32(base + 8) + (codePoint - start);
    }
    return 0;
  }

  private loca(glyphId: number): { start: number; end: number } {
    if (glyphId >= this.numGlyphs) return { start: 0, end: 0 };
    const start = this.longLoca
      ? this.view.getUint32(this.locaOffset + glyphId * 4)
      : this.u16(this.locaOffset + glyphId * 2) * 2;
    const end = this.longLoca
      ? this.view.getUint32(this.locaOffset + (glyphId + 1) * 4)
      : this.u16(this.locaOffset + (glyphId + 1) * 2) * 2;
    return { start, end };
  }

  private readGlyph(glyphId: number, depth: number): GlyphContour[] {
    if (depth > 8) throw new UnsupportedFontFeatureError('composite glyph nesting is deeper than 8 levels');
    const { start, end } = this.loca(glyphId);
    if (end <= start) return []; // empty glyph, e.g. space
    const base = this.glyfOffset + start;
    const numberOfContours = this.s16(base);
    if (numberOfContours < 0) return this.readComposite(base, depth);
    return this.readSimple(base, numberOfContours);
  }

  private readSimple(base: number, numberOfContours: number): GlyphContour[] {
    const endPoints: number[] = [];
    let cursor = base + 10;
    for (let i = 0; i < numberOfContours; i++) {
      endPoints.push(this.u16(cursor));
      cursor += 2;
    }
    const instructionLength = this.u16(cursor);
    cursor += 2 + instructionLength;

    const pointCount = numberOfContours === 0 ? 0 : (endPoints[endPoints.length - 1] ?? -1) + 1;
    if (pointCount === 0) return [];

    const flags: number[] = [];
    while (flags.length < pointCount) {
      const flag = this.u8(cursor++);
      flags.push(flag);
      if (flag & 0x08) {
        let repeat = this.u8(cursor++);
        while (repeat-- > 0) flags.push(flag);
      }
    }

    const xs: number[] = [];
    let x = 0;
    for (let i = 0; i < pointCount; i++) {
      const flag = flags[i];
      if (flag & 0x02) {
        const delta = this.u8(cursor++);
        x += flag & 0x10 ? delta : -delta;
      } else if (!(flag & 0x10)) {
        x += this.s16(cursor);
        cursor += 2;
      }
      xs.push(x);
    }

    const ys: number[] = [];
    let y = 0;
    for (let i = 0; i < pointCount; i++) {
      const flag = flags[i];
      if (flag & 0x04) {
        const delta = this.u8(cursor++);
        y += flag & 0x20 ? delta : -delta;
      } else if (!(flag & 0x20)) {
        y += this.s16(cursor);
        cursor += 2;
      }
      ys.push(y);
    }

    const contours: GlyphPoint[][] = [];
    let startIndex = 0;
    for (const endIndex of endPoints) {
      const contour: GlyphPoint[] = [];
      for (let i = startIndex; i <= endIndex; i++) {
        contour.push({ x: xs[i], y: ys[i], onCurve: (flags[i] & 0x01) !== 0 });
      }
      if (contour.length > 0) contours.push(contour);
      startIndex = endIndex + 1;
    }
    return contours;
  }

  private readComposite(base: number, depth: number): GlyphContour[] {
    const contours: GlyphContour[] = [];
    let cursor = base + 10;
    let more = true;
    while (more) {
      const flags = this.u16(cursor);
      const glyphIndex = this.u16(cursor + 2);
      cursor += 4;

      let arg1: number;
      let arg2: number;
      if (flags & COMPOSITE_ARG_WORDS) {
        arg1 = flags & COMPOSITE_ARGS_ARE_XY ? this.s16(cursor) : this.u16(cursor);
        arg2 = flags & COMPOSITE_ARGS_ARE_XY ? this.s16(cursor + 2) : this.u16(cursor + 2);
        cursor += 4;
      } else {
        arg1 = flags & COMPOSITE_ARGS_ARE_XY ? this.view.getInt8(cursor) : this.u8(cursor);
        arg2 = flags & COMPOSITE_ARGS_ARE_XY ? this.view.getInt8(cursor + 1) : this.u8(cursor + 1);
        cursor += 2;
      }

      let a = 1;
      let b = 0;
      let c = 0;
      let d = 1;
      if (flags & COMPOSITE_HAVE_SCALE) {
        a = d = this.f2dot14(cursor);
        cursor += 2;
      } else if (flags & COMPOSITE_HAVE_XY_SCALE) {
        a = this.f2dot14(cursor);
        d = this.f2dot14(cursor + 2);
        cursor += 4;
      } else if (flags & COMPOSITE_HAVE_2X2) {
        a = this.f2dot14(cursor);
        b = this.f2dot14(cursor + 2);
        c = this.f2dot14(cursor + 4);
        d = this.f2dot14(cursor + 6);
        cursor += 8;
      }

      if (!(flags & COMPOSITE_ARGS_ARE_XY)) {
        // Point matching (align component point arg1 to point arg2) is not used
        // by the vendored fonts; failing loudly beats drawing a misplaced mark.
        throw new UnsupportedFontFeatureError(
          `composite glyph uses point matching, which this reader does not implement (glyph ${glyphIndex})`,
        );
      }

      const component = this.readGlyph(glyphIndex, depth + 1);
      for (const contour of component) {
        contours.push(
          contour.map((point) => ({
            x: a * point.x + c * point.y + arg1,
            y: b * point.x + d * point.y + arg2,
            onCurve: point.onCurve,
          })),
        );
      }
      more = (flags & COMPOSITE_MORE) !== 0;
    }
    return contours;
  }
}
