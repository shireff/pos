/**
 * Bidirectional text resolution (Printing.md §2.3).
 *
 * A thermal printer and a PDF content stream both draw strictly left to right.
 * Neither knows Arabic exists, so the order the runs appear on paper has to be
 * decided before the first glyph is placed. This module implements the parts of
 * the Unicode Bidirectional Algorithm a receipt or invoice actually exercises:
 * paragraph direction (P2/P3), the weak-type rules that keep a number together
 * (W1–W7), neutral resolution (N1/N2), implicit levels (I1/I2) and the
 * reordering rule (L2).
 *
 * Explicit embedding controls (LRE/RLE/PDF/isolates) are treated as invisible
 * and have no effect, and rule N0 bracket pairing is not applied. Both are noted
 * as limitations in Printing.md rather than silently producing wrong order: a
 * document that needs them would be mis-ordered, so the renderers assert the
 * document text contains no such controls.
 */

/** Unicode bidi class, limited to the values this algorithm distinguishes. */
export type BidiClass =
  | 'L'
  | 'R'
  | 'AL'
  | 'EN'
  | 'AN'
  | 'ES'
  | 'ET'
  | 'CS'
  | 'NSM'
  | 'BN'
  | 'B'
  | 'S'
  | 'WS'
  | 'ON';

/** Paragraph direction the document declared. */
export type BaseDirection = 'rtl' | 'ltr';

const EXPLICIT_CONTROLS = new Set<number>([0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069]);

/**
 * Bidi class of a code point. Presentation-form code points classify as `AL`
 * because shaping runs before bidi resolution: by the time text reaches this
 * module an Arabic letter is its joined form (U+FE70–U+FEFC), not its base form.
 */
export function bidiClassOf(codePoint: number): BidiClass {
  if (EXPLICIT_CONTROLS.has(codePoint)) return 'BN';
  // Arabic and Hebrew letters, including the presentation forms shaping emits.
  if (
    (codePoint >= 0x0620 && codePoint <= 0x064a) ||
    (codePoint >= 0x066e && codePoint <= 0x06d3) ||
    (codePoint >= 0x06fa && codePoint <= 0x06ff) ||
    (codePoint >= 0xfb50 && codePoint <= 0xfdfd) ||
    (codePoint >= 0xfe70 && codePoint <= 0xfefc)
  ) {
    return 'AL';
  }
  if (codePoint >= 0x0591 && codePoint <= 0x05f4) return 'R';
  // Arabic combining marks are non-spacing marks, not letters.
  if (
    (codePoint >= 0x0610 && codePoint <= 0x061a) ||
    (codePoint >= 0x064b && codePoint <= 0x065f) ||
    codePoint === 0x0670 ||
    (codePoint >= 0x06d6 && codePoint <= 0x06dc) ||
    (codePoint >= 0x06df && codePoint <= 0x06e4) ||
    (codePoint >= 0x06e7 && codePoint <= 0x06e8) ||
    (codePoint >= 0x06ea && codePoint <= 0x06ed) ||
    (codePoint >= 0x0300 && codePoint <= 0x036f)
  ) {
    return 'NSM';
  }
  // Arabic-Indic digits are Arabic numbers; extended Arabic-Indic digits are
  // European numbers, as the standard specifies.
  if (codePoint >= 0x0660 && codePoint <= 0x0669) return 'AN';
  if (codePoint === 0x066b || codePoint === 0x066c) return 'AN';
  if (codePoint === 0x066a) return 'ET';
  if (codePoint >= 0x06f0 && codePoint <= 0x06f9) return 'EN';

  if (codePoint >= 0x30 && codePoint <= 0x39) return 'EN';
  if (codePoint === 0x2b || codePoint === 0x2d) return 'ES';
  if (codePoint === 0x23 || codePoint === 0x24 || codePoint === 0x25 || (codePoint >= 0xa2 && codePoint <= 0xa5) || codePoint === 0xb0) {
    return 'ET';
  }
  if (codePoint === 0x2c || codePoint === 0x2e || codePoint === 0x2f || codePoint === 0x3a || codePoint === 0xa0) {
    return 'CS';
  }
  if (codePoint === 0x0a || codePoint === 0x0d || codePoint === 0x1c || codePoint === 0x1d || codePoint === 0x1e || codePoint === 0x85) {
    return 'B';
  }
  if (codePoint === 0x09 || codePoint === 0x0b || codePoint === 0x1f) return 'S';
  if (codePoint === 0x20 || codePoint === 0x2028 || codePoint === 0x2029 || codePoint === 0x2000 || codePoint === 0x2002 || codePoint === 0x2003 || codePoint === 0x2009) {
    return 'WS';
  }
  if (codePoint === 0x200c || codePoint === 0x200d) return 'BN';
  // Latin letters and everything else default to left-to-right text, which is
  // correct for the ASCII identifiers a receipt carries (order numbers, SKUs).
  if ((codePoint >= 0x41 && codePoint <= 0x5a) || (codePoint >= 0x61 && codePoint <= 0x7a) || codePoint === 0x5f) return 'L';
  if (codePoint >= 0x00c0 && codePoint <= 0x02b8) return 'L';
  return 'ON';
}

/** True when the code point is an explicit directional embedding control. */
export function isExplicitDirectionalControl(codePoint: number): boolean {
  return EXPLICIT_CONTROLS.has(codePoint);
}

const isStrong = (type: BidiClass): boolean => type === 'L' || type === 'R' || type === 'AL';
const isNeutralOrIsolate = (type: BidiClass): boolean =>
  type === 'B' || type === 'S' || type === 'WS' || type === 'ON' || type === 'BN';

/**
 * Resolves embedding levels for a sequence of bidi classes.
 *
 * `baseLevel` is 1 for an RTL document and 0 for an LTR one, which is the
 * paragraph direction the document declared rather than one guessed from the
 * first strong character (rule P2/P3 are satisfied by that declaration).
 */
export function computeLevels(classes: readonly BidiClass[], baseLevel: 0 | 1): number[] {
  const types: BidiClass[] = [...classes];
  const length = types.length;

  // W1: a non-spacing mark takes the type of the character before it; at the
  // start of the paragraph it becomes the paragraph direction's strong type.
  for (let i = 0; i < length; i++) {
    if (types[i] !== 'NSM') continue;
    if (i === 0) {
      types[i] = baseLevel === 1 ? 'R' : 'L';
    } else {
      types[i] = types[i - 1];
    }
  }

  // W2 / W3: European numbers after an Arabic letter are Arabic numbers, and
  // Arabic letters resolve to right-to-left.
  let lastStrong: BidiClass | null = null;
  for (let i = 0; i < length; i++) {
    const type = types[i];
    if (isStrong(type)) lastStrong = type;
    else if (type === 'EN' && lastStrong === 'AL') types[i] = 'AN';
  }
  for (let i = 0; i < length; i++) {
    if (types[i] === 'AL') types[i] = 'R';
  }

  // W4: a single separator between two numbers of the same kind joins them.
  for (let i = 1; i < length - 1; i++) {
    const type = types[i];
    if (type === 'ES' && types[i - 1] === 'EN' && types[i + 1] === 'EN') types[i] = 'EN';
    else if (type === 'CS' && types[i - 1] === 'EN' && types[i + 1] === 'EN') types[i] = 'EN';
    else if (type === 'CS' && types[i - 1] === 'AN' && types[i + 1] === 'AN') types[i] = 'AN';
  }

  // W5: a run of terminators adjacent to a European number becomes that number.
  for (let i = 0; i < length; i++) {
    if (types[i] !== 'ET') continue;
    let end = i;
    while (end + 1 < length && types[end + 1] === 'ET') end++;
    const before = i > 0 ? types[i - 1] : null;
    const after = end + 1 < length ? types[end + 1] : null;
    if (before === 'EN' || after === 'EN') {
      for (let j = i; j <= end; j++) types[j] = 'EN';
    }
    i = end;
  }

  // W6: separators and terminators with no number to attach to are neutral.
  for (let i = 0; i < length; i++) {
    if (types[i] === 'ES' || types[i] === 'ET' || types[i] === 'CS') types[i] = 'ON';
  }

  // W7: a European number whose preceding strong type is left-to-right is
  // left-to-right too, which is what keeps "Order #A12" in one LTR run.
  lastStrong = null;
  for (let i = 0; i < length; i++) {
    const type = types[i];
    if (isStrong(type)) lastStrong = type;
    else if (type === 'EN' && lastStrong === 'L') types[i] = 'L';
  }

  // N1 / N2: neutrals take the direction of their surrounding strong text, and
  // fall back to the embedding direction when the two sides disagree.
  for (let i = 0; i < length; i++) {
    if (!isNeutralOrIsolate(types[i])) continue;
    let end = i;
    while (end + 1 < length && isNeutralOrIsolate(types[end + 1])) end++;
    const beforeRaw = i > 0 ? types[i - 1] : null;
    const afterRaw = end + 1 < length ? types[end + 1] : null;
    // Numbers count as right-to-left for this rule.
    const before = beforeRaw === 'EN' || beforeRaw === 'AN' ? 'R' : beforeRaw;
    const after = afterRaw === 'EN' || afterRaw === 'AN' ? 'R' : afterRaw;
    const resolved: BidiClass =
      before !== null && before === after ? before : baseLevel === 1 ? 'R' : 'L';
    for (let j = i; j <= end; j++) types[j] = resolved;
    i = end;
  }

  // I1 / I2: implicit levels from the resolved types.
  const levels: number[] = new Array(length).fill(baseLevel);
  for (let i = 0; i < length; i++) {
    const type = types[i];
    if (baseLevel === 0) {
      if (type === 'R') levels[i] = 1;
      else if (type === 'AN' || type === 'EN') levels[i] = 2;
    } else {
      if (type === 'L' || type === 'EN' || type === 'AN') levels[i] = 2;
    }
  }
  return levels;
}

/**
 * Rule L2: the order in which resolved items are laid out on paper.
 *
 * Returns indices into the input, left to right on paper. Reversal happens from
 * the highest level down to the lowest odd level, which is what makes a number
 * inside Arabic stay readable left-to-right while its neighbours mirror.
 */
export function reorderVisual(levels: readonly number[]): number[] {
  const order = levels.map((_, index) => index);
  if (levels.length === 0) return order;
  const highest = Math.max(...levels);
  const oddLevels = levels.filter((level) => level % 2 === 1);
  if (oddLevels.length === 0) return order;
  const lowestOdd = Math.min(...oddLevels);

  for (let level = highest; level >= lowestOdd; level--) {
    let start = -1;
    for (let i = 0; i <= order.length; i++) {
      const atLevel = i < order.length && levels[order[i]] >= level;
      if (atLevel && start === -1) start = i;
      else if (!atLevel && start !== -1) {
        reverseRange(order, start, i - 1);
        start = -1;
      }
    }
  }
  return order;
}

function reverseRange(order: number[], start: number, end: number): void {
  while (start < end) {
    const tmp = order[start];
    order[start] = order[end];
    order[end] = tmp;
    start++;
    end--;
  }
}

/** Base level for a document direction. */
export function baseLevelFor(direction: BaseDirection): 0 | 1 {
  return direction === 'rtl' ? 1 : 0;
}

/**
 * Pairs of characters that mirror in right-to-left text. A left parenthesis in
 * an Arabic line must open on the right, which means drawing the right
 * parenthesis glyph.
 */
const MIRRORED: Readonly<Record<number, number>> = {
  0x28: 0x29,
  0x29: 0x28,
  0x5b: 0x5d,
  0x5d: 0x5b,
  0x7b: 0x7d,
  0x7d: 0x7b,
  0x3c: 0x3e,
  0x3e: 0x3c,
  0xab: 0xbb,
  0xbb: 0xab,
};

/** Returns the mirrored code point when the character has one, else the input. */
export function mirrorCodePoint(codePoint: number): number {
  return MIRRORED[codePoint] ?? codePoint;
}
