/**
 * Print settings, resolved per branch and per document type (Printing.md §4).
 *
 * The master panel will expose these fields, so the shape is defined here once
 * and the panel binds to it rather than inventing its own storage. Resolution is
 * layered — system default → branch default → branch per-document override →
 * call-site override — so a branch can print A4 invoices with Latin digits while
 * its 80mm receipts use Arabic-Indic digits without duplicating the whole block.
 */
import type { DocumentKind, NumeralSystem, PrintLocale } from './document';

/**
 * How a document reaches paper.
 *
 * - `auto`       capability detection picks a transport (Printing.md §3).
 * - `webusb`     USB thermal printer through the WebUSB API.
 * - `web-serial` serial/CDC thermal printer through the Web Serial API.
 * - `pdf`        always the PDF-download fallback, printed by the OS.
 */
export type TransportPreference = 'auto' | 'webusb' | 'web-serial' | 'pdf';

/** Fully-resolved settings used by the renderers. */
export interface PrintSettings {
  /**
   * Paper is *not* here: a document's kind decides its paper (receipt-80mm is
   * 80mm, invoice-a5 is A5). Two sources of truth for paper let a branch print an
   * A5 document onto an A4 page with the wrong margins, so the document owns it
   * and the settings own only how it is printed.
   */
  /** Printable width of the thermal head in dots (80mm @ 203dpi = 576). */
  readonly thermalWidthDots: number;
  /** Thermal head resolution; sets how large a point is on paper. */
  readonly thermalDpi: number;
  /** Digit shapes printed on money and dates. */
  readonly numerals: NumeralSystem;
  /** Language of the printed labels. */
  readonly locale: PrintLocale;
  /** Copies per job; the thermal path repeats the raster, the PDF path the page. */
  readonly copies: number;
  /** Page margin in millimetres for A4/A5. */
  readonly marginMm: number;
  /** Extra header lines printed above the document title. */
  readonly headerLines: readonly string[];
  /** Extra footer lines printed below the closing line. */
  readonly footerLines: readonly string[];
  /** Whether the tax registration number is printed in the footer. */
  readonly showTaxRegistration: boolean;
  /** Whether a line's SKU is printed under its name where the paper allows. */
  readonly showSku: boolean;
  /** Transport preference for this document type. */
  readonly transport: TransportPreference;
  /**
   * Rows per `GS v 0` band. Real printers drop bytes on tall raster images, so
   * a receipt is sent as short bands (Printing.md §3).
   */
  readonly rasterBandHeight: number;
  /** Body text scale multiplier (1 = default for the paper). */
  readonly fontScale: number;
  /**
   * Baud rate for a serial/CDC thermal printer. Ignored by the USB path, which
   * needs no line settings. Cheap thermal printers ship at 9600 or 19200; a
   * wrong value produces nothing at all, so it is a setting rather than a guess.
   */
  readonly serialBaudRate: number;
}

/**
 * System defaults. Every branch starts from these; a branch record only stores
 * what it changes, so a product-wide default (a new margin, a different band
 * height) reaches every branch without a data migration.
 */
export const DEFAULT_PRINT_SETTINGS: PrintSettings = {
  thermalWidthDots: 576,
  thermalDpi: 203,
  numerals: 'arabic-indic',
  locale: 'ar',
  copies: 1,
  // Generous by default: crowding is what reads as cheap on paper, and 12mm was
  // visibly tight on A4. A branch can still set its own.
  marginMm: 16,
  headerLines: [],
  footerLines: [],
  showTaxRegistration: true,
  showSku: false,
  transport: 'auto',
  rasterBandHeight: 64,
  fontScale: 1,
  serialBaudRate: 9600,
};

/** A partial override set: only the fields a branch actually changes. */
export type PrintSettingsPatch = Partial<PrintSettings>;

/**
 * Per-branch print settings, keyed by branch and document type. This is the
 * record the master panel edits and the collection the persistence lane stores
 * (Printing.md §4 documents the storage shape).
 */
export interface BranchPrintSettings {
  readonly branchId: string;
  /** Applies to every document type printed at this branch. */
  readonly defaults: PrintSettingsPatch;
  /** Per-document-type overrides, applied on top of `defaults`. */
  readonly byDocument: Partial<Record<DocumentKind, PrintSettingsPatch>>;
  /** ISO instant of the last change, for the panel's "last edited" column. */
  readonly updatedAt?: string;
}

/** The settings a document type prints with, after every layer is applied. */
export function resolvePrintSettings(
  documentKind: DocumentKind,
  branch?: BranchPrintSettings,
  override?: PrintSettingsPatch,
): PrintSettings {
  return {
    ...DEFAULT_PRINT_SETTINGS,
    ...(branch?.defaults ?? {}),
    ...(branch?.byDocument?.[documentKind] ?? {}),
    ...(override ?? {}),
  };
}

/** Bounds the panel may not write outside of. */
export interface PrintSettingsLimits {
  readonly minThermalWidthDots: number;
  readonly maxThermalWidthDots: number;
  readonly minBandHeight: number;
  readonly maxBandHeight: number;
  readonly minMarginMm: number;
  readonly maxMarginMm: number;
  readonly maxCopies: number;
  readonly minFontScale: number;
  readonly maxFontScale: number;
}

export const PRINT_SETTINGS_LIMITS: PrintSettingsLimits = {
  minThermalWidthDots: 384, // 58mm head
  maxThermalWidthDots: 832, // 112mm head
  minBandHeight: 16,
  maxBandHeight: 256,
  minMarginMm: 0,
  maxMarginMm: 40,
  maxCopies: 5,
  minFontScale: 0.75,
  maxFontScale: 2,
};

/**
 * Validates a patch before it is saved. Returns the problems found, empty when
 * the patch is acceptable. Values outside the physical range of the hardware are
 * rejected here rather than at print time, where a wrong width produces a
 * garbled receipt instead of an error.
 */
export function validatePrintSettingsPatch(patch: PrintSettingsPatch): string[] {
  const problems: string[] = [];
  const limits = PRINT_SETTINGS_LIMITS;
  const inRange = (value: number, min: number, max: number): boolean => value >= min && value <= max;

  if (
    patch.thermalWidthDots !== undefined &&
    !inRange(patch.thermalWidthDots, limits.minThermalWidthDots, limits.maxThermalWidthDots)
  ) {
    problems.push(
      `thermalWidthDots must be between ${limits.minThermalWidthDots} and ${limits.maxThermalWidthDots} (got ${patch.thermalWidthDots})`,
    );
  }
  if (
    patch.rasterBandHeight !== undefined &&
    !inRange(patch.rasterBandHeight, limits.minBandHeight, limits.maxBandHeight)
  ) {
    problems.push(
      `rasterBandHeight must be between ${limits.minBandHeight} and ${limits.maxBandHeight} (got ${patch.rasterBandHeight})`,
    );
  }
  if (patch.marginMm !== undefined && !inRange(patch.marginMm, limits.minMarginMm, limits.maxMarginMm)) {
    problems.push(`marginMm must be between ${limits.minMarginMm} and ${limits.maxMarginMm} (got ${patch.marginMm})`);
  }
  if (patch.copies !== undefined && (!Number.isInteger(patch.copies) || !inRange(patch.copies, 1, limits.maxCopies))) {
    problems.push(`copies must be a whole number from 1 to ${limits.maxCopies} (got ${patch.copies})`);
  }
  if (patch.fontScale !== undefined && !inRange(patch.fontScale, limits.minFontScale, limits.maxFontScale)) {
    problems.push(`fontScale must be between ${limits.minFontScale} and ${limits.maxFontScale} (got ${patch.fontScale})`);
  }
  if (
    patch.serialBaudRate !== undefined &&
    (!Number.isInteger(patch.serialBaudRate) || patch.serialBaudRate < 1200 || patch.serialBaudRate > 921600)
  ) {
    problems.push(`serialBaudRate must be a whole number from 1200 to 921600 (got ${patch.serialBaudRate})`);
  }
  if (
    patch.thermalDpi !== undefined &&
    (!Number.isInteger(patch.thermalDpi) || patch.thermalDpi < 100 || patch.thermalDpi > 600)
  ) {
    problems.push(`thermalDpi must be a whole number from 100 to 600 (got ${patch.thermalDpi})`);
  }
  return problems;
}
