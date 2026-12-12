/** The reference design's colours and measures, in one place for every renderer. */
export const PRINT_THEME = {
  /** Bars, the grand total, section accents. */
  strong: '#0B6A9C',
  /** Body text and headings. */
  navy: '#123A55',
  /** Light fills: table head, chips, the closing box. */
  tint: '#E8F1F7',
  /** Captions and the footer line. */
  grey: '#6B7A85',
  /** Rules between bands and under pairs. */
  hairline: '#D7E0E4',
  /** Rules between item rows. */
  faint: '#EDF1F3',
} as const;

/** A colour as the PDF content stream wants it: `r g b` from 0 to 1. */
export function pdfRgb(hex: string): string {
  const value = hex.replace('#', '');
  const channel = (offset: number): number => Number.parseInt(value.slice(offset, offset + 2), 16) / 255;
  const round = (part: number): string => Number(part.toFixed(3)).toString();
  return `${round(channel(0))} ${round(channel(2))} ${round(channel(4))}`;
}
