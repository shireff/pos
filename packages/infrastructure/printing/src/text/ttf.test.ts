/**
 * Font reader tests (Printing.md §2.1).
 *
 * These pin the two things the renderers depend on: the vendored font covers
 * every glyph the shaper can ask for, and every glyph in it parses into real
 * geometry. A font swap that breaks either fails here instead of printing blank
 * letters in a shop.
 */
import { describe, expect, it, beforeAll } from 'vitest';
import { TrueTypeFont } from './ttf';
import { loadFontBytesNode } from '../fonts/load-node';
import { shapedCodePoints } from './arabic-shape';

describe('TrueTypeFont', () => {
  let regular: TrueTypeFont;
  let bold: TrueTypeFont;

  beforeAll(async () => {
    regular = TrueTypeFont.parse(await loadFontBytesNode('regular'));
    bold = TrueTypeFont.parse(await loadFontBytesNode('bold'));
  });

  it('reads the font metrics the PDF descriptor needs', () => {
    expect(regular.metrics.unitsPerEm).toBe(1000);
    expect(regular.numGlyphs).toBeGreaterThan(1000);
    expect(regular.metrics.ascender).toBeGreaterThan(0);
    expect(regular.metrics.descender).toBeLessThan(0);
    expect(regular.metrics.capHeight).toBeGreaterThan(0);
    expect(regular.metrics.bbox.xMax).toBeGreaterThan(regular.metrics.bbox.xMin);
  });

  it('is licensed for embedding (fsType permits installable embedding)', () => {
    // The same font program is embedded in every generated PDF, so a font whose
    // fsType forbade embedding would make the PDF path a licence violation.
    expect(regular.metrics.embeddingFlags & 0x000f).toBe(0);
    expect(bold.metrics.embeddingFlags & 0x000f).toBe(0);
  });

  it('covers every code point the shaper can emit', () => {
    const missing = shapedCodePoints().filter((codePoint) => !regular.hasCodePoint(codePoint));
    expect(missing.map((cp) => `U+${cp.toString(16).toUpperCase()}`)).toEqual([]);
  });

  it('covers Latin, both digit sets, and the currency and punctuation a receipt uses', () => {
    for (const cp of [0x41, 0x5a, 0x61, 0x7a, 0x30, 0x39, 0x0660, 0x0669, 0x066b, 0x2e, 0x2c, 0x2d, 0x28, 0x29, 0xd7]) {
      expect(regular.hasCodePoint(cp), `U+${cp.toString(16)}`).toBe(true);
    }
  });

  it('parses every glyph in the font into geometry without throwing', () => {
    const failures: string[] = [];
    for (let gid = 0; gid < regular.numGlyphs; gid++) {
      try {
        const contours = regular.contours(gid);
        // Every point must be a finite number: a mis-read coordinate would
        // otherwise reach the rasteriser and print as a stray mark.
        for (const contour of contours) {
          for (const point of contour) {
            if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
              failures.push(`glyph ${gid} has a non-finite point`);
            }
          }
        }
      } catch (error) {
        failures.push(`glyph ${gid}: ${(error as Error).message}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it('maps the four contextual forms of a letter to four different glyphs', () => {
    // Seen: isolated FE B1, final FE B2, initial FE B3, medial FE B4.
    const glyphIds = [0xfeb1, 0xfeb2, 0xfeb3, 0xfeb4].map((cp) => regular.glyphIdForCodePoint(cp));
    expect(new Set(glyphIds).size).toBe(4);
    for (const gid of glyphIds) expect(regular.contours(gid).length).toBeGreaterThan(0);
  });

  it('reports a missing code point as glyph 0 instead of inventing one', () => {
    expect(regular.glyphIdForCodePoint(0x4e2d)).toBe(0); // 中 is outside this font
    expect(regular.hasCodePoint(0x4e2d)).toBe(false);
  });

  it('gives bold and regular the same repertoire so a weight switch cannot lose text', () => {
    const missingInBold = shapedCodePoints().filter((cp) => !bold.hasCodePoint(cp));
    expect(missingInBold).toEqual([]);
  });
});
