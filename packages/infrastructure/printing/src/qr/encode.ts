/**
 * QR matrix encoding (Printing.md §5.2).
 *
 * A thin, typed wrapper over the vendored encoder. The three renderers ask it for
 * a module grid and draw the grid their own way — bitmap on thermal paper, vector
 * rectangles in a PDF, an inline SVG in HTML — so the payload is encoded once and
 * cannot differ between outputs.
 *
 * Error correction is level M, the level QR implementations commonly use for
 * printed codes: it tolerates the smudging and partial scanning a paper receipt
 * gets, without inflating the grid the way level H does on an 80mm head.
 */
import qrcode, { type QrCodeInstance } from './vendor/qrcode-generator-1.4.4.js';

/** A square grid of modules; `true` is a dark module. */
export interface QrMatrix {
  /** Modules per side. */
  readonly moduleCount: number;
  /** Whether the module at (row, column) is dark. */
  isDark(row: number, column: number): boolean;
}

/** Error correction level. M is the printed-code default. */
export type QrErrorCorrection = 'L' | 'M' | 'Q' | 'H';

/** Raised when the text cannot be encoded. */
export class QrEncodeError extends Error {
  public constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'QrEncodeError';
  }
}

/**
 * Encodes text into a QR module grid.
 *
 * Type number 0 lets the encoder pick the smallest version that fits, which is
 * what keeps a receipt's code small enough to print at a readable module size.
 */
export function encodeQrMatrix(text: string, errorCorrection: QrErrorCorrection = 'M'): QrMatrix {
  if (text.length === 0) throw new QrEncodeError('cannot encode an empty string as a QR code');
  let code: QrCodeInstance;
  try {
    // The vendored encoder takes (typeNumber, errorCorrectionLevel); 0 means
    // "choose the version automatically".
    code = qrcode(0, errorCorrection);
    // Byte mode: the ZATCA payload is Base64, so it is ASCII, and byte mode keeps
    // the encoder from second-guessing the content.
    code.addData(text, 'Byte');
    code.make();
  } catch (cause) {
    throw new QrEncodeError(`the QR payload could not be encoded: ${(cause as Error).message}`, { cause });
  }
  const moduleCount = code.getModuleCount();
  return { moduleCount, isDark: (row: number, column: number) => code.isDark(row, column) };
}
