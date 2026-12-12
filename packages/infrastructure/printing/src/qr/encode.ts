import { encodeQr, type QrEcc, type QrMatrix as SharedQrMatrix } from '@packages/shared-kernel';

/**
 * The print service's view of a QR symbol.
 *
 * The encoder itself lives in @packages/shared-kernel because two lanes need it
 * and neither owns it: printing draws the symbol on paper, e-invoicing puts the
 * ZATCA payload inside it. This module adapts that one implementation to the
 * shape the renderers here already draw, so there is a single encoder in the
 * product and no second copy to drift.
 */
export interface QrMatrix {
  /** Modules per side. */
  readonly moduleCount: number;
  /** Whether the module at (row, column) is dark. */
  isDark(row: number, column: number): boolean;
}

/** Error correction level. M is the printed-code default. */
export type QrErrorCorrection = QrEcc;

/** Raised when the text cannot be encoded. */
export class QrEncodeError extends Error {
  public constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'QrEncodeError';
  }
}

function adapt(matrix: SharedQrMatrix): QrMatrix {
  return {
    moduleCount: matrix.size,
    isDark: (row: number, column: number): boolean => matrix.modules[row]?.[column] === true,
  };
}

/**
 * Encodes text into a QR module grid.
 *
 * The version is chosen automatically as the smallest that fits, which is what
 * keeps a receipt's code small enough to print at a readable module size.
 */
export function encodeQrMatrix(text: string, errorCorrection: QrErrorCorrection = 'M'): QrMatrix {
  if (text.length === 0) throw new QrEncodeError('cannot encode an empty string as a QR code');
  try {
    return adapt(encodeQr(text, { ecc: errorCorrection }));
  } catch (error) {
    throw new QrEncodeError((error as Error).message, { cause: error });
  }
}
