/**
 * Subsetter tests (Printing.md §2.5).
 *
 * The contract: the glyph id space is untouched, the glyphs the document uses
 * keep their exact outlines, and the ones it does not use are emptied rather
 * than renumbered. A renumbering subsetter would silently draw the wrong letter,
 * because the PDF addresses glyphs by id.
 */
import { describe, expect, it, beforeAll } from 'vitest';
import { TrueTypeFont } from '../text/ttf';
import { loadFontBytesNode } from '../fonts/load-node';
import { subsetTrueTypeFont } from './subset-font';

describe('subsetTrueTypeFont', () => {
  let font: TrueTypeFont;
  let used: Set<number>;

  beforeAll(async () => {
    font = TrueTypeFont.parse(await loadFontBytesNode('regular'));
    // Resolved after the font loads: a glyph id only exists once the font is parsed.
    used = new Set([0xfea3, 0xfe90, 0xfee1, 0xfe8e].map((cp) => font.glyphIdForCodePoint(cp)));
  });

  it('keeps the glyph id space so Identity-H still addresses the right glyph', () => {
    const subset = TrueTypeFont.parse(subsetTrueTypeFont(font, used));
    expect(subset.numGlyphs).toBe(font.numGlyphs);
    expect(subset.metrics.unitsPerEm).toBe(font.metrics.unitsPerEm);
    expect(subset.advanceWidth([...used][0])).toBe(font.advanceWidth([...used][0]));
  });

  it('gives every used glyph exactly the original outline', () => {
    const subset = TrueTypeFont.parse(subsetTrueTypeFont(font, used));
    for (const glyphId of used) {
      const original = font.contours(glyphId);
      const copied = subset.contours(glyphId);
      expect(copied.length).toBe(original.length);
      for (let index = 0; index < original.length; index++) {
        expect(copied[index].map((p) => [p.x, p.y, p.onCurve])).toEqual(original[index].map((p) => [p.x, p.y, p.onCurve]));
      }
    }
  });

  it('empties the glyphs the document never drew', () => {
    const subset = TrueTypeFont.parse(subsetTrueTypeFont(font, used));
    // Find a glyph with real outlines that is not in the used set.
    let unused = -1;
    for (let glyphId = 1; glyphId < font.numGlyphs; glyphId++) {
      if (!used.has(glyphId) && font.contours(glyphId).length > 0) {
        unused = glyphId;
        break;
      }
    }
    expect(unused).toBeGreaterThan(0);
    expect(subset.contours(unused)).toEqual([]);
  });

  it('keeps the components of a composite glyph', () => {
    // A glyph built from others must keep them, or it prints as a hole.
    let composite = -1;
    for (let glyphId = 1; glyphId < font.numGlyphs; glyphId++) {
      if (font.componentGlyphIds(glyphId).length > 0) {
        composite = glyphId;
        break;
      }
    }
    expect(composite).toBeGreaterThan(0);
    const components = font.componentGlyphIds(composite);
    const subset = TrueTypeFont.parse(subsetTrueTypeFont(font, new Set([composite])));
    for (const component of components) {
      expect(subset.contours(component).length).toBeGreaterThan(0);
    }
  });

  it('is a fraction of the original size', () => {
    const original = font.rawBytes.length;
    const subset = subsetTrueTypeFont(font, used).length;
    expect(subset).toBeLessThan(original * 0.4);
  });
});
