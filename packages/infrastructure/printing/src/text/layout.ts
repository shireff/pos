/**
 * Text layout: shaped, bidi-resolved, measured and positioned glyphs
 * (Printing.md §2).
 *
 * This is the one place a string becomes geometry. The ESC/POS raster renderer
 * and the PDF renderer both consume `LayoutResult`, which is why the two outputs
 * cannot disagree about where a letter sits — they draw the same glyph ids at
 * the same coordinates.
 */
import { bidiClassOf, baseLevelFor, computeLevels, mirrorCodePoint, reorderVisual, type BaseDirection } from './bidi';
import { shapeArabic } from './arabic-shape';

/** The subset of font behaviour layout needs. Lets tests use a stub font. */
export interface LayoutFont {
  readonly metrics: {
    readonly unitsPerEm: number;
    readonly ascender: number;
    readonly descender: number;
  };
  glyphIdForCodePoint(codePoint: number): number;
  hasCodePoint(codePoint: number): boolean;
  advanceWidth(glyphId: number): number;
}

/** A glyph placed in the line, in pixels from the line's left edge. */
export interface PositionedGlyph {
  readonly glyphId: number;
  /** Left edge of the glyph box. */
  readonly x: number;
  /** Baseline offset from the top of the line box. */
  readonly baseline: number;
  /** Advance in pixels; a combining mark has 0. */
  readonly advance: number;
  /** The code point that produced this glyph, for diagnostics and ToUnicode. */
  readonly codePoint: number;
  /** Resolved bidi level; odd means right-to-left. */
  readonly level: number;
}

/** One laid-out line. */
export interface LayoutLine {
  readonly glyphs: readonly PositionedGlyph[];
  /** Advance width of the line in pixels, excluding alignment offset. */
  readonly width: number;
  /** The line's text in logical order, for PDF ActualText and for tests. */
  readonly text: string;
}

/** Result of laying out a block of text. */
export interface LayoutResult {
  readonly lines: readonly LayoutLine[];
  /** Distance between baselines, in pixels. */
  readonly lineHeight: number;
  /** Baseline distance from the top of the line box, in pixels. */
  readonly baseline: number;
  /** Code points the font could not draw, in logical order. Never dropped silently. */
  readonly missingCodePoints: readonly number[];
}

/** Horizontal placement of each line inside the available width. */
export type TextAlign = 'start' | 'end' | 'center';

export interface LayoutOptions {
  readonly font: LayoutFont;
  /** Font size in pixels (or points, for PDF). */
  readonly size: number;
  /** Available width in the same unit as `size`. Infinity disables wrapping. */
  readonly maxWidth?: number;
  readonly direction?: BaseDirection;
  readonly align?: TextAlign;
  /** Multiplier on the font's natural line height. */
  readonly lineHeightFactor?: number;
}

/** Natural line height of a font at a size, from its own ascender/descender. */
export function naturalLineHeight(font: LayoutFont, size: number, factor = 1): number {
  const { unitsPerEm, ascender, descender } = font.metrics;
  const em = size / unitsPerEm;
  return Math.ceil((ascender - descender) * em * factor);
}

/**
 * Lays out a paragraph: shapes each line, resolves bidi, positions glyphs.
 *
 * Wrapping is greedy on spaces, measured against the shaped width of the
 * candidate line rather than an estimate, so a line never overflows the paper
 * because a joined Arabic word turned out wider than its isolated letters.
 */
export function layoutText(text: string, options: LayoutOptions): LayoutResult {
  const { font, size } = options;
  const direction = options.direction ?? 'ltr';
  const align = options.align ?? 'start';
  const baseLevel = baseLevelFor(direction);
  const maxWidth = options.maxWidth ?? Number.POSITIVE_INFINITY;
  const lineHeight = naturalLineHeight(font, size, options.lineHeightFactor ?? 1.2);
  const em = size / font.metrics.unitsPerEm;
  const baseline = Math.round(font.metrics.ascender * em);

  const missing: number[] = [];
  const measure = (value: string): number => measureLogical(value, font, em, baseLevel, missing);
  const lines = wrapText(text, maxWidth, measure);

  const laidOut: LayoutLine[] = lines.map((lineText) => {
    const glyphs = positionLine(lineText, font, em, baseLevel, align, maxWidth, baseline, missing);
    const width = glyphs.reduce((sum, glyph) => sum + glyph.advance, 0);
    return { glyphs, width, text: lineText };
  });

  return { lines: laidOut, lineHeight, baseline, missingCodePoints: missing };
}

/** Width of a string once shaped and bidi-reordered, in layout units. */
export function measureLogical(
  text: string,
  font: LayoutFont,
  em: number,
  baseLevel: 0 | 1,
  missing?: number[],
): number {
  let width = 0;
  for (const gid of visualGlyphIds(text, font, baseLevel, missing)) {
    width += font.advanceWidth(gid) * em;
  }
  return width;
}

/**
 * Glyph ids for a string in visual (paper) order.
 *
 * Clusters are shaped first, then given bidi levels from their base character,
 * then reordered as whole clusters so a combining mark can never separate from
 * its letter.
 */
export function visualGlyphIds(
  text: string,
  font: LayoutFont,
  baseLevel: 0 | 1,
  missing?: number[],
): number[] {
  const clusters = shapeArabic(text);
  if (clusters.length === 0) return [];
  const classes = clusters.map((cluster) => bidiClassOf(cluster.codePoints[0]));
  const levels = computeLevels(classes, baseLevel);
  const order = reorderVisual(levels);

  const glyphs: number[] = [];
  for (const index of order) {
    const cluster = clusters[index];
    const level = levels[index];
    for (let position = 0; position < cluster.codePoints.length; position++) {
      let codePoint = cluster.codePoints[position];
      // Mirroring applies to the base character of an RTL cluster, never to a
      // combining mark.
      if (position === 0 && level % 2 === 1) codePoint = mirrorCodePoint(codePoint);
      if (!font.hasCodePoint(codePoint)) missing?.push(codePoint);
      glyphs.push(font.glyphIdForCodePoint(codePoint));
    }
  }
  return glyphs;
}

/** Splits logical text into wrapped lines using a width function. */
function wrapText(text: string, maxWidth: number, measure: (value: string) => number): string[] {
  const paragraphs = text.split('\n');
  const out: string[] = [];

  for (const paragraph of paragraphs) {
    if (paragraph === '') {
      out.push('');
      continue;
    }
    if (!Number.isFinite(maxWidth)) {
      out.push(paragraph);
      continue;
    }
    // Words keep their trailing space so joining them reproduces the original
    // spacing, and a single word wider than the paper is broken by character
    // rather than overflowing.
    const words = paragraph.split(/(?<=\s)/);
    let current = '';
    for (const word of words) {
      const candidate = current + word;
      if (current !== '' && measure(candidate.trimEnd()) > maxWidth) {
        out.push(current.trimEnd());
        current = word.trimStart();
      } else {
        current = candidate;
      }
      while (current !== '' && measure(current.trimEnd()) > maxWidth) {
        let cut = current.length - 1;
        while (cut > 1 && measure(current.slice(0, cut)) > maxWidth) cut--;
        out.push(current.slice(0, cut));
        current = current.slice(cut);
      }
    }
    out.push(current.trimEnd());
  }
  return out.length === 0 ? [''] : out;
}

/** Places one line's glyphs left to right, applying alignment. */
function positionLine(
  text: string,
  font: LayoutFont,
  em: number,
  baseLevel: 0 | 1,
  align: TextAlign,
  maxWidth: number,
  baseline: number,
  missing: number[],
): PositionedGlyph[] {
  const clusters = shapeArabic(text);
  if (clusters.length === 0) return [];
  const classes = clusters.map((cluster) => bidiClassOf(cluster.codePoints[0]));
  const levels = computeLevels(classes, baseLevel);
  const order = reorderVisual(levels);

  const entries: Array<{ codePoint: number; glyphId: number; advance: number; level: number }> = [];
  for (const index of order) {
    const cluster = clusters[index];
    const level = levels[index];
    for (let position = 0; position < cluster.codePoints.length; position++) {
      let codePoint = cluster.codePoints[position];
      if (position === 0 && level % 2 === 1) codePoint = mirrorCodePoint(codePoint);
      if (!font.hasCodePoint(codePoint)) missing.push(codePoint);
      const glyphId = font.glyphIdForCodePoint(codePoint);
      entries.push({ codePoint, glyphId, advance: font.advanceWidth(glyphId) * em, level });
    }
  }

  const totalWidth = entries.reduce((sum, entry) => sum + entry.advance, 0);
  let cursor = 0;
  if (Number.isFinite(maxWidth)) {
    if (align === 'end') cursor = maxWidth - totalWidth;
    else if (align === 'center') cursor = (maxWidth - totalWidth) / 2;
  }

  return entries.map((entry) => {
    const glyph: PositionedGlyph = {
      glyphId: entry.glyphId,
      x: cursor,
      baseline,
      advance: entry.advance,
      codePoint: entry.codePoint,
      level: entry.level,
    };
    cursor += entry.advance;
    return glyph;
  });
}
