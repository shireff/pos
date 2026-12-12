/**
 * Bidi tests (Printing.md §2.3).
 *
 * Every assertion is about paper order: given logical text and a paragraph
 * direction, which character lands leftmost. A printer draws left to right, so
 * this ordering is the whole of right-to-left support outside the browser.
 */
import { describe, expect, it } from 'vitest';
import { bidiClassOf, computeLevels, reorderVisual, mirrorCodePoint, baseLevelFor } from './bidi';

/** Characters in the order they land on paper, left to right. */
function visual(text: string, direction: 'rtl' | 'ltr' = 'rtl'): string {
  const codePoints = [...text].map((ch) => ch.codePointAt(0) ?? 0);
  const classes = codePoints.map((cp) => bidiClassOf(cp));
  const levels = computeLevels(classes, baseLevelFor(direction));
  return reorderVisual(levels)
    .map((index) => String.fromCodePoint(codePoints[index]))
    .join('');
}

describe('bidiClassOf', () => {
  it('classifies the character groups a receipt contains', () => {
    expect(bidiClassOf(0x0628)).toBe('AL'); // ب
    expect(bidiClassOf(0xfeb3)).toBe('AL'); // ﺳ initial form, as shaping emits
    expect(bidiClassOf(0x41)).toBe('L'); // A
    expect(bidiClassOf(0x31)).toBe('EN'); // 1
    expect(bidiClassOf(0x0661)).toBe('AN'); // ١
    expect(bidiClassOf(0x20)).toBe('WS');
    expect(bidiClassOf(0x064e)).toBe('NSM'); // fatha
  });
});

describe('computeLevels', () => {
  it('gives Arabic an odd level and Latin an even one in an RTL paragraph', () => {
    const classes = [...'بA'].map((ch) => bidiClassOf(ch.codePointAt(0) ?? 0));
    expect(computeLevels(classes, 1)).toEqual([1, 2]);
  });

  it('gives everything the paragraph level in an LTR paragraph', () => {
    const classes = [...'AB'].map((ch) => bidiClassOf(ch.codePointAt(0) ?? 0));
    expect(computeLevels(classes, 0)).toEqual([0, 0]);
  });

  it('keeps a number as one run so its separators are not reordered', () => {
    const text = '12,345.67';
    const classes = [...text].map((ch) => bidiClassOf(ch.codePointAt(0) ?? 0));
    const levels = computeLevels(classes, 1);
    expect(new Set(levels).size).toBe(1);
  });
});

describe('reorderVisual', () => {
  it('lays Arabic words out right to left', () => {
    // Two Arabic words: the first word typed is the rightmost on paper.
    expect(visual('اب ج')).toBe('ج با');
  });

  it('keeps a Latin run internally left to right inside an RTL line', () => {
    // "سعر 15 EGP": EGP is rightmost as the last thing typed? No — the Latin run
    // keeps its own order while the runs themselves are ordered right to left.
    expect(visual('سعر 15 EGP')).toBe('EGP 15 رعس');
  });

  it('keeps a number readable when it sits inside Arabic text', () => {
    const out = visual('الكمية 12');
    // The digits must not be reversed; only the run position moves.
    expect(out).toContain('12');
    expect(out.indexOf('12')).toBe(0);
  });

  it('leaves a pure LTR line alone', () => {
    expect(visual('12,345.67 EGP', 'ltr')).toBe('12,345.67 EGP');
  });

  it('returns the identity order for a single run', () => {
    expect(visual('١٢٣')).toBe('١٢٣');
  });
});

describe('mirrorCodePoint', () => {
  it('swaps brackets so a parenthesis opens on the right in Arabic', () => {
    expect(mirrorCodePoint(0x28)).toBe(0x29);
    expect(mirrorCodePoint(0x29)).toBe(0x28);
    expect(mirrorCodePoint(0x5b)).toBe(0x5d);
  });

  it('leaves characters without a mirror alone', () => {
    expect(mirrorCodePoint(0x41)).toBe(0x41);
    expect(mirrorCodePoint(0x0628)).toBe(0x0628);
  });
});
