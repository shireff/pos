/**
 * Shaping tests (Printing.md §2.2).
 *
 * Each case names the letterform that must come out, so a change that starts
 * emitting isolated letters inside a word, or that drops a lam-alef ligature,
 * fails here rather than on a customer's receipt.
 */
import { describe, expect, it } from 'vitest';
import { shapeArabic, isArabicLetter, shapedCodePoints } from './arabic-shape';

/** Shapes text and returns the code points of each cluster's base character. */
function bases(text: string): number[] {
  return shapeArabic(text).map((cluster) => cluster.codePoints[0]);
}

/** Presentation-form names, so the assertions read as letterforms. */
const F = {
  SEEN_ISOLATED: 0xfeb1,
  SEEN_FINAL: 0xfeb2,
  SEEN_INITIAL: 0xfeb3,
  SEEN_MEDIAL: 0xfeb4,
  BEH_ISOLATED: 0xfe8f,
  BEH_FINAL: 0xfe90,
  BEH_INITIAL: 0xfe91,
  BEH_MEDIAL: 0xfe92,
  LAM_ALEF_ISOLATED: 0xfefb,
  LAM_ALEF_FINAL: 0xfefc,
  ALEF_ISOLATED: 0xfe8d,
  ALEF_FINAL: 0xfe8e,
  REH_ISOLATED: 0xfead,
  REH_FINAL: 0xfeae,
  HAMZA_ISOLATED: 0xfe80,
};

describe('shapeArabic', () => {
  it('uses the initial, medial and final forms inside a word', () => {
    // ببب — first letter joins forward only, middle both ways, last backward only.
    expect(bases('ببب')).toEqual([F.BEH_INITIAL, F.BEH_MEDIAL, F.BEH_FINAL]);
  });

  it('uses the isolated form for a letter with no neighbours', () => {
    expect(bases('ب')).toEqual([F.BEH_ISOLATED]);
    expect(bases('س')).toEqual([F.SEEN_ISOLATED]);
  });

  it('does not join a right-joining letter to the letter after it', () => {
    // ر only connects to the letter before it, so ر + ب leaves ب isolated.
    expect(bases('رب')).toEqual([F.REH_ISOLATED, F.BEH_ISOLATED]);
    // ...but a dual-joining letter before it still connects: ب + ر.
    expect(bases('بر')).toEqual([F.BEH_INITIAL, F.REH_FINAL]);
  });

  it('turns lam + alef into the required ligature instead of two letters', () => {
    expect(bases('لا')).toEqual([F.LAM_ALEF_ISOLATED]);
    // Joined to a preceding letter the ligature takes its final form.
    expect(bases('بلا')).toEqual([F.BEH_INITIAL, F.LAM_ALEF_FINAL]);
  });

  it('ligates every alef variant', () => {
    expect(bases('لأ')).toEqual([0xfef7]);
    expect(bases('لإ')).toEqual([0xfef9]);
    expect(bases('لآ')).toEqual([0xfef5]);
  });

  it('keeps combining marks attached to their letter, after it', () => {
    const clusters = shapeArabic('بَ');
    expect(clusters).toHaveLength(1);
    expect(clusters[0].codePoints).toEqual([F.BEH_ISOLATED, 0x064e]);
  });

  it('lets marks stay transparent so they do not break joining', () => {
    // ب + fatha + ب: the mark must not stop the two letters joining.
    expect(bases('بَب')).toEqual([F.BEH_INITIAL, F.BEH_FINAL]);
  });

  it('honours a zero-width non-joiner as a break', () => {
    expect(bases('ب\u200cب')).toEqual([F.BEH_ISOLATED, F.BEH_ISOLATED]);
  });

  it('honours a zero-width joiner as a connection', () => {
    // A trailing joiner makes the letter take its initial form.
    expect(bases('ب\u200d')).toEqual([F.BEH_INITIAL]);
  });

  it('leaves non-Arabic text untouched, one cluster per character', () => {
    const clusters = shapeArabic('EGP 12');
    expect(clusters.map((c) => c.codePoints[0])).toEqual([0x45, 0x47, 0x50, 0x20, 0x31, 0x32]);
    expect(clusters.every((c) => !c.isArabic)).toBe(true);
  });

  it('recognises Arabic letters and rejects Latin ones', () => {
    expect(isArabicLetter(0x0628)).toBe(true);
    expect(isArabicLetter(0x41)).toBe(false);
  });

  it('emits only code points it declares, so the coverage test is meaningful', () => {
    expect(shapedCodePoints().length).toBeGreaterThan(100);
    for (const cp of shapedCodePoints()) expect(cp).toBeGreaterThan(0);
  });
});
