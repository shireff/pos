/**
 * The vendored print font (Printing.md §2.1).
 *
 * The desktop install is offline, so no print path may fetch a font at runtime:
 * a receipt that needs the network to draw Arabic is a receipt that fails in the
 * shop. Both weights ship inside the package, under the SIL Open Font License,
 * which permits embedding and redistribution — which matters because the same
 * file is embedded into every generated PDF.
 *
 * Amiri was chosen because it carries the Arabic Presentation Forms-B block as
 * real drawn glyphs (so joined letterforms come from the font, not from a
 * synthesised approximation), covers Latin and both digit sets, and is small
 * enough to embed whole (~150 KB) instead of shipping a subsetter.
 */
import { TrueTypeFont } from '../text/ttf';

/** Weight keys the renderers can ask for. */
export type FontWeightKey = 'regular' | 'bold';

/** Family name used in HTML `font-family` and in the PDF font descriptor. */
export const PRINT_FONT_FAMILY = 'Amiri';

/** Licence of the vendored font; see fonts/OFL.txt next to the programs. */
export const PRINT_FONT_LICENSE = 'SIL Open Font License 1.1';

/** File name of each weight, relative to this module. */
const FONT_FILES: Readonly<Record<FontWeightKey, string>> = {
  regular: './Amiri-Regular.ttf',
  bold: './Amiri-Bold.ttf',
};

/** Resolvable URL of a weight. Bundlers rewrite this to an emitted asset URL. */
export function fontFileUrl(weight: FontWeightKey): URL {
  return new URL(FONT_FILES[weight], import.meta.url);
}

/** Raised when the font program cannot be loaded or is not a usable TrueType. */
export class FontLoadError extends Error {
  public constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'FontLoadError';
  }
}

/**
 * Loads a font weight as raw bytes in a browser-like runtime (web, Tauri
 * webview, Capacitor). Node callers use `loadFontBytesNode` from
 * `fonts/load-node.ts` so this module stays free of Node built-ins.
 */
export async function loadFontBytes(weight: FontWeightKey = 'regular'): Promise<Uint8Array> {
  const url = fontFileUrl(weight);
  let response: Response;
  try {
    response = await fetch(url);
  } catch (cause) {
    throw new FontLoadError(`could not fetch the print font "${PRINT_FONT_FAMILY}" (${weight})`, { cause });
  }
  if (!response.ok) {
    throw new FontLoadError(
      `could not fetch the print font "${PRINT_FONT_FAMILY}" (${weight}): HTTP ${response.status}`,
    );
  }
  return new Uint8Array(await response.arrayBuffer());
}

/** Parses raw font bytes into a usable font, with a clear error when invalid. */
export function parsePrintFont(bytes: Uint8Array): TrueTypeFont {
  try {
    return TrueTypeFont.parse(bytes);
  } catch (cause) {
    throw new FontLoadError(`the print font "${PRINT_FONT_FAMILY}" could not be parsed`, { cause });
  }
}

/** Loads and parses a weight in one step (browser-like runtimes). */
export async function loadPrintFont(weight: FontWeightKey = 'regular'): Promise<TrueTypeFont> {
  return parsePrintFont(await loadFontBytes(weight));
}
