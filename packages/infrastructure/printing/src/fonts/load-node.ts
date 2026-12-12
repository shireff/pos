/**
 * Node-side font loading (tests, the backend report PDF, and the sample
 * generator). Kept out of the package index so a browser bundle never sees a
 * Node built-in import.
 */
import { readFile } from 'node:fs/promises';
import { fontFileUrl, parsePrintFont, type FontWeightKey } from './index';
import type { TrueTypeFont } from '../text/ttf';

/** Reads a vendored weight from disk and parses it. */
export async function loadFontBytesNode(weight: FontWeightKey = 'regular'): Promise<Uint8Array> {
  const url = fontFileUrl(weight);
  if (url.protocol !== 'file:') {
    throw new Error(`loadFontBytesNode: expected a file: URL, got ${url.protocol}`);
  }
  return new Uint8Array(await readFile(url));
}

/** Reads and parses a vendored weight from disk. */
export async function loadPrintFontNode(weight: FontWeightKey = 'regular'): Promise<TrueTypeFont> {
  return parsePrintFont(await loadFontBytesNode(weight));
}
