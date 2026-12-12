/**
 * Arabic shaping: turns logical-order Arabic into the contextual letterforms a
 * renderer can draw (Printing.md §2.2).
 *
 * Arabic letters change shape with their neighbours, and a font that only maps
 * base letters relies on a shaping engine to substitute the joined forms. The
 * vendored font carries the Unicode Arabic Presentation Forms-B block, where
 * every letter's isolated/initial/medial/final shapes are real, drawn glyphs. So
 * shaping here is contextual *selection* of the font's own forms — not a
 * faked approximation drawn from the base shapes — and a test asserts the font
 * covers every code point this module can emit.
 *
 * Lam-alef is handled as the required ligature (لا), because its two components
 * never print separately.
 */

/** Unicode joining behaviour of a letter, as far as shaping needs it. */
type JoiningType =
  /** Non-joining (e.g. hamza). */
  | 'U'
  /** Right-joining: connects to the preceding letter only. */
  | 'R'
  /** Dual-joining: connects both ways. */
  | 'D';

/**
 * Joining type per code point, from the Unicode ArabicShaping property for the
 * letters the vendored font covers.
 */
const JOINING_TYPE: Readonly<Record<number, JoiningType>> = {
  0x0621: 'U', // ء
  0x0622: 'R', // آ
  0x0623: 'R', // أ
  0x0624: 'R', // ؤ
  0x0625: 'R', // إ
  0x0626: 'D', // ئ
  0x0627: 'R', // ا
  0x0628: 'D', // ب
  0x0629: 'R', // ة
  0x062a: 'D', // ت
  0x062b: 'D', // ث
  0x062c: 'D', // ج
  0x062d: 'D', // ح
  0x062e: 'D', // خ
  0x062f: 'R', // د
  0x0630: 'R', // ذ
  0x0631: 'R', // ر
  0x0632: 'R', // ز
  0x0633: 'D', // س
  0x0634: 'D', // ش
  0x0635: 'D', // ص
  0x0636: 'D', // ض
  0x0637: 'D', // ط
  0x0638: 'D', // ظ
  0x0639: 'D', // ع
  0x063a: 'D', // غ
  0x0640: 'D', // ـ tatweel
  0x0641: 'D', // ف
  0x0642: 'D', // ق
  0x0643: 'D', // ك
  0x0644: 'D', // ل
  0x0645: 'D', // م
  0x0646: 'D', // ن
  0x0647: 'D', // ه
  0x0648: 'R', // و
  0x0649: 'R', // ى
  0x064a: 'D', // ي
  0x066e: 'D', // ٮ
  0x066f: 'D', // ٯ
  0x0671: 'R', // ٱ
  0x067e: 'D', // پ
  0x0686: 'D', // چ
  0x0698: 'R', // ژ
  0x06a9: 'D', // ک
  0x06af: 'D', // گ
  0x06cc: 'D', // ی
};

/** Combining marks: transparent for joining, and drawn on their base glyph. */
const COMBINING_MARKS = new Set<number>([
  0x0610, 0x0611, 0x0612, 0x0613, 0x0614, 0x0615, 0x061a, 0x064b, 0x064c, 0x064d, 0x064e, 0x064f, 0x0650, 0x0651,
  0x0652, 0x0653, 0x0654, 0x0655, 0x0656, 0x0657, 0x0658, 0x0659, 0x065a, 0x065b, 0x065c, 0x065d, 0x065e, 0x065f,
  0x0670, 0x06d6, 0x06d7, 0x06d8, 0x06d9, 0x06da, 0x06db, 0x06dc, 0x06df, 0x06e0, 0x06e1, 0x06e2, 0x06e3, 0x06e4,
  0x06e7, 0x06e8, 0x06ea, 0x06eb, 0x06ec, 0x06ed,
]);

/**
 * Presentation forms per letter, as [isolated, final, initial, medial]. A `-1`
 * means the letter has no such shape (hamza is isolated-only, alef has no
 * initial/medial form because it never joins forward).
 */
const FORMS: Readonly<Record<number, readonly [number, number, number, number]>> = {
  0x0621: [0xfe80, -1, -1, -1], // ء
  0x0622: [0xfe81, 0xfe82, -1, -1], // آ
  0x0623: [0xfe83, 0xfe84, -1, -1], // أ
  0x0624: [0xfe85, 0xfe86, -1, -1], // ؤ
  0x0625: [0xfe87, 0xfe88, -1, -1], // إ
  0x0626: [0xfe89, 0xfe8a, 0xfe8b, 0xfe8c], // ئ
  0x0627: [0xfe8d, 0xfe8e, -1, -1], // ا
  0x0628: [0xfe8f, 0xfe90, 0xfe91, 0xfe92], // ب
  0x0629: [0xfe93, 0xfe94, -1, -1], // ة
  0x062a: [0xfe95, 0xfe96, 0xfe97, 0xfe98], // ت
  0x062b: [0xfe99, 0xfe9a, 0xfe9b, 0xfe9c], // ث
  0x062c: [0xfe9d, 0xfe9e, 0xfe9f, 0xfea0], // ج
  0x062d: [0xfea1, 0xfea2, 0xfea3, 0xfea4], // ح
  0x062e: [0xfea5, 0xfea6, 0xfea7, 0xfea8], // خ
  0x062f: [0xfea9, 0xfeaa, -1, -1], // د
  0x0630: [0xfeab, 0xfeac, -1, -1], // ذ
  0x0631: [0xfead, 0xfeae, -1, -1], // ر
  0x0632: [0xfeaf, 0xfeb0, -1, -1], // ز
  0x0633: [0xfeb1, 0xfeb2, 0xfeb3, 0xfeb4], // س
  0x0634: [0xfeb5, 0xfeb6, 0xfeb7, 0xfeb8], // ش
  0x0635: [0xfeb9, 0xfeba, 0xfebb, 0xfebc], // ص
  0x0636: [0xfebd, 0xfebe, 0xfebf, 0xfec0], // ض
  0x0637: [0xfec1, 0xfec2, 0xfec3, 0xfec4], // ط
  0x0638: [0xfec5, 0xfec6, 0xfec7, 0xfec8], // ظ
  0x0639: [0xfec9, 0xfeca, 0xfecb, 0xfecc], // ع
  0x063a: [0xfecd, 0xfece, 0xfecf, 0xfed0], // غ
  0x0640: [0x0640, 0x0640, 0x0640, 0x0640], // ـ tatweel joins all ways
  0x0641: [0xfed1, 0xfed2, 0xfed3, 0xfed4], // ف
  0x0642: [0xfed5, 0xfed6, 0xfed7, 0xfed8], // ق
  0x0643: [0xfed9, 0xfeda, 0xfedb, 0xfedc], // ك
  0x0644: [0xfedd, 0xfede, 0xfedf, 0xfee0], // ل
  0x0645: [0xfee1, 0xfee2, 0xfee3, 0xfee4], // م
  0x0646: [0xfee5, 0xfee6, 0xfee7, 0xfee8], // ن
  0x0647: [0xfee9, 0xfeea, 0xfeeb, 0xfeec], // ه
  0x0648: [0xfeed, 0xfeee, -1, -1], // و
  0x0649: [0xfeef, 0xfef0, -1, -1], // ى
  0x064a: [0xfef1, 0xfef2, 0xfef3, 0xfef4], // ي
};

/**
 * Lam + alef ligatures: the alef variant determines the glyph, and the lam's own
 * connection to the preceding letter decides isolated vs final.
 */
const LAM_ALEF: Readonly<Record<number, readonly [number, number]>> = {
  0x0622: [0xfef5, 0xfef6], // لا with آ
  0x0623: [0xfef7, 0xfef8], // لا with أ
  0x0625: [0xfef9, 0xfefa], // لا with إ
  0x0627: [0xfefb, 0xfefc], // لا with ا
};

const LAM = 0x0644;
const ZWJ = 0x200d;
const ZWNJ = 0x200c;

/**
 * One drawable unit: a base glyph plus the combining marks that ride on it.
 * Reordering for RTL reverses clusters, never the marks inside one, so a
 * vowel mark stays on its letter.
 */
export interface ShapedCluster {
  /** Code points in logical order; `[0]` is the shaped base. */
  readonly codePoints: readonly number[];
  /** True when this cluster is an Arabic letter or mark. */
  readonly isArabic: boolean;
}

/** True when the code point is a combining mark that must stay with its base. */
export function isCombiningMark(codePoint: number): boolean {
  return COMBINING_MARKS.has(codePoint);
}

/** True when the code point is an Arabic-script letter this module shapes. */
export function isArabicLetter(codePoint: number): boolean {
  return JOINING_TYPE[codePoint] !== undefined;
}

/** True when a ZWNJ sits between two positions, which breaks their connection. */
function hasZwnjBetween(codePoints: readonly number[], from: number, to: number): boolean {
  for (let i = from + 1; i < to; i++) {
    if (codePoints[i] === ZWNJ) return true;
  }
  return false;
}

/**
 * Shapes a run of Arabic text into clusters, in logical order.
 *
 * Neighbours are found by skipping combining marks, which are transparent to
 * joining, and the zero-width joiner/non-joiner override connection the way the
 * Unicode algorithm requires. Non-Arabic characters pass through untouched as
 * single-code-point clusters.
 */
export function shapeArabic(text: string): ShapedCluster[] {
  const codePoints: number[] = [];
  for (const ch of text) codePoints.push(ch.codePointAt(0) ?? 0);

  /** Next non-mark index at or after `from`, or -1. Shaping controls are skipped. */
  const nextBase = (from: number): number => {
    for (let i = from; i < codePoints.length; i++) {
      const cp = codePoints[i];
      if (cp === ZWJ || cp === ZWNJ) continue;
      if (!COMBINING_MARKS.has(cp)) return i;
    }
    return -1;
  };
  /** Previous non-mark index at or before `from`, or -1. */
  const prevBase = (from: number): number => {
    for (let i = from; i >= 0; i--) {
      const cp = codePoints[i];
      if (cp === ZWJ || cp === ZWNJ) continue;
      if (!COMBINING_MARKS.has(cp)) return i;
    }
    return -1;
  };
  const typeAt = (index: number): JoiningType | undefined => {
    if (index < 0) return undefined;
    const cp = codePoints[index];
    return cp === ZWJ ? 'D' : JOINING_TYPE[cp];
  };
  /** Next index that is not a combining mark; may be a ZWJ/ZWNJ control. */
  const nextControl = (from: number): number => {
    for (let i = from; i < codePoints.length; i++) if (!COMBINING_MARKS.has(codePoints[i])) return i;
    return -1;
  };
  /** Previous index that is not a combining mark; may be a ZWJ/ZWNJ control. */
  const prevControl = (from: number): number => {
    for (let i = from; i >= 0; i--) if (!COMBINING_MARKS.has(codePoints[i])) return i;
    return -1;
  };
  /** Marks that follow position `index` and belong to it. */
  const marksAfter = (index: number): number[] => {
    const marks: number[] = [];
    for (let i = index + 1; i < codePoints.length && COMBINING_MARKS.has(codePoints[i]); i++) marks.push(codePoints[i]);
    return marks;
  };

  const clusters: ShapedCluster[] = [];
  let index = 0;

  while (index < codePoints.length) {
    const cp = codePoints[index];

    // A mark with no base to attach to still has to be drawn; keep it as its own
    // cluster rather than dropping it silently.
    if (COMBINING_MARKS.has(cp)) {
      clusters.push({ codePoints: [cp], isArabic: true });
      index += 1;
      continue;
    }
    // ZWJ / ZWNJ are shaping controls with no glyph of their own.
    if (cp === ZWJ || cp === ZWNJ) {
      index += 1;
      continue;
    }

    const joining = JOINING_TYPE[cp];
    if (joining === undefined) {
      clusters.push({ codePoints: [cp], isArabic: false });
      index += 1;
      continue;
    }

    const beforeIndex = prevBase(index - 1);
    const afterIndex = nextBase(index + 1);
    const beforeControl = prevControl(index - 1);
    const afterControl = nextControl(index + 1);
    const afterType = typeAt(afterIndex);
    // A zero-width joiner next to the letter forces it to connect even when no
    // letter follows; a zero-width non-joiner forces it to stay apart.
    const joinsBefore =
      beforeControl >= 0 && codePoints[beforeControl] === ZWJ
        ? true
        : typeAt(beforeIndex) === 'D' && !hasZwnjBetween(codePoints, beforeIndex, index);
    const joinsAfter =
      afterControl >= 0 && codePoints[afterControl] === ZWJ
        ? true
        : (afterType === 'D' || afterType === 'R') && !hasZwnjBetween(codePoints, index, afterIndex);

    // Lam followed by an alef variant becomes one ligature glyph.
    if (cp === LAM && afterIndex >= 0 && LAM_ALEF[codePoints[afterIndex]] !== undefined) {
      const [isolated, final] = LAM_ALEF[codePoints[afterIndex]];
      const marks = marksAfter(afterIndex);
      clusters.push({ codePoints: [joinsBefore ? final : isolated, ...marks], isArabic: true });
      index = afterIndex + 1 + marks.length;
      continue;
    }

    const forms = FORMS[cp];
    let shaped = cp;
    if (forms) {
      const [isolated, final, initial, medial] = forms;
      if (joinsBefore && joinsAfter && medial !== -1) shaped = medial;
      else if (joinsBefore && joinsAfter && initial !== -1) shaped = initial;
      else if (joinsBefore && final !== -1) shaped = final;
      else if (!joinsBefore && joinsAfter && initial !== -1) shaped = initial;
      else shaped = isolated;
    }

    const marks = marksAfter(index);
    clusters.push({ codePoints: [shaped, ...marks], isArabic: true });
    index += 1 + marks.length;
  }

  return clusters;
}

/** Every code point this module can emit as a shaped glyph, for font-coverage tests. */
export function shapedCodePoints(): number[] {
  const out = new Set<number>();
  for (const forms of Object.values(FORMS)) {
    for (const form of forms) if (form !== -1) out.add(form);
  }
  for (const pair of Object.values(LAM_ALEF)) {
    out.add(pair[0]);
    out.add(pair[1]);
  }
  for (const mark of COMBINING_MARKS) out.add(mark);
  return [...out].sort((a, b) => a - b);
}
