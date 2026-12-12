/**
 * Halalas and the two-decimal strings ZATCA expects.
 *
 * Money in this system is an integer number of minor units and never a float
 * (Printing.md §1.1). ZATCA's UBL wants a decimal with exactly two fraction
 * digits, so the conversion happens once, here, with integer arithmetic.
 */

/** Formats halalas as `115.00`, the form every ZATCA amount element takes. */
export function formatHalalas(halalas: number): string {
  if (!Number.isFinite(halalas)) throw new Error(`formatHalalas: ${halalas} is not a finite amount`);
  const value = Math.trunc(halalas);
  const negative = value < 0;
  const absolute = Math.abs(value);
  const whole = Math.floor(absolute / 100);
  const cents = absolute % 100;
  return `${negative ? '-' : ''}${whole}.${String(cents).padStart(2, '0')}`;
}

/** Parses a two-decimal amount back to halalas. Used when reading a stored XML. */
export function parseHalalas(text: string): number {
  const trimmed = text.trim();
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(trimmed);
  if (!match) throw new Error(`parseHalalas: "${text}" is not a two-decimal amount`);
  const sign = match[1] === '-' ? -1 : 1;
  const whole = Number(match[2]);
  const fraction = Number((match[3] ?? '').padEnd(2, '0') || '0');
  return sign * (whole * 100 + fraction);
}

/** Rounds halalas to the nearest halala, for a rate applied to an amount. */
export function vatFor(baseHalalas: number, ratePercent: number): number {
  return Math.round((baseHalalas * ratePercent) / 100);
}
