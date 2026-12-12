/**
 * Layout tests (Printing.md §2.4).
 *
 * These assert on produced geometry: which glyph, at which x. That is the level
 * at which "the Arabic is correct" becomes checkable, and it is what both the
 * thermal and PDF renderers draw.
 */
import { describe, expect, it, beforeAll } from 'vitest';
import { layoutText, measureLogical, naturalLineHeight, visualGlyphIds } from './layout';
import { loadPrintFontNode } from '../fonts/load-node';
import type { TrueTypeFont } from './ttf';

describe('layoutText', () => {
  let font: TrueTypeFont;
  const SIZE = 24;

  beforeAll(async () => {
    font = await loadPrintFontNode('regular');
  });

  it('places the first logical word at the right edge of an RTL line', () => {
    const result = layoutText('حليب طازج', { font, size: SIZE, maxWidth: 400, direction: 'rtl', align: 'end' });
    const line = result.lines[0];
    const first = line.glyphs[0];
    const last = line.glyphs[line.glyphs.length - 1];
    // The last glyph drawn (rightmost) must be the final letter of the first
    // logical word — ح of حليب — because Arabic starts at the right.
    expect(last.codePoint).toBe(0xfea3); // ح initial form
    expect(last.x).toBeGreaterThan(first.x);
    expect(line.glyphs[line.glyphs.length - 1].x + line.glyphs[line.glyphs.length - 1].advance).toBeCloseTo(400, 0);
  });

  it('advances left to right without overlap', () => {
    const result = layoutText('فاتورة', { font, size: SIZE, direction: 'rtl' });
    const glyphs = result.lines[0].glyphs;
    for (let i = 1; i < glyphs.length; i++) {
      expect(glyphs[i].x).toBeGreaterThanOrEqual(glyphs[i - 1].x + glyphs[i - 1].advance - 0.001);
    }
  });

  it('wraps to the width of the paper instead of overflowing', () => {
    const text = 'حليب طازج خبز بلدي جبن قديم زيت زيتون';
    const result = layoutText(text, { font, size: SIZE, maxWidth: 200, direction: 'rtl' });
    expect(result.lines.length).toBeGreaterThan(1);
    for (const line of result.lines) expect(line.width).toBeLessThanOrEqual(200);
  });

  it('keeps a word whole rather than breaking it when it fits on its own line', () => {
    const result = layoutText('حليب خبز', { font, size: SIZE, maxWidth: 200, direction: 'rtl' });
    const words = result.lines.map((line) => line.text);
    expect(words.join(' ')).toContain('حليب');
    for (const line of result.lines) {
      expect(line.text.startsWith(' ') || line.text.endsWith(' ')).toBe(false);
    }
  });

  it('reports a code point the font cannot draw instead of dropping it', () => {
    const result = layoutText('حليب 中', { font, size: SIZE, direction: 'rtl' });
    expect(result.missingCodePoints).toContain(0x4e2d);
  });

  it('uses the font ascender and descender for the line box', () => {
    const result = layoutText('حليب', { font, size: SIZE, direction: 'rtl' });
    expect(result.lineHeight).toBe(naturalLineHeight(font, SIZE, 1.2));
    expect(result.baseline).toBe(Math.round((font.metrics.ascender * SIZE) / font.metrics.unitsPerEm));
  });

  it('measures a shaped word by its joined width, not its isolated letters', () => {
    const em = SIZE / font.metrics.unitsPerEm;
    const joined = measureLogical('ببب', font, em, 1);
    const isolated = [0xfe8f, 0xfe8f, 0xfe8f].reduce((sum, cp) => sum + font.advanceWidth(font.glyphIdForCodePoint(cp)) * em, 0);
    expect(joined).toBeGreaterThan(0);
    expect(joined).not.toBeCloseTo(isolated, 5);
  });

  it('returns an empty layout for empty text rather than throwing', () => {
    const result = layoutText('', { font, size: SIZE });
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0].glyphs).toHaveLength(0);
  });
});

describe('visualGlyphIds', () => {
  let font: TrueTypeFont;
  beforeAll(async () => {
    font = await loadPrintFontNode('regular');
  });

  it('returns glyph ids, not code points, in paper order', () => {
    const ids = visualGlyphIds('ب', font, 1);
    expect(ids).toEqual([font.glyphIdForCodePoint(0xfe8f)]);
  });

  it('mirrors a bracket in an RTL run', () => {
    const ids = visualGlyphIds('(ب)', font, 1);
    const open = font.glyphIdForCodePoint(0x28);
    const close = font.glyphIdForCodePoint(0x29);
    // On paper the leftmost character is the logical closing bracket.
    expect(ids[0]).toBe(open);
    expect(ids[ids.length - 1]).toBe(close);
  });
});
