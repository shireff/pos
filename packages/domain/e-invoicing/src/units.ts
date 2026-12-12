/**
 * The unit of measure ZATCA reads on an invoice line.
 *
 * UBL carries a UN/ECE Recommendation 20 code on `cbc:InvoicedQuantity`, and
 * ZATCA validates it. Writing PCE on every line says "pieces" to the authority:
 * a weighed line of 1.25 kg becomes 1.25 pieces, which is a false statement on a
 * tax document rather than a formatting detail, and it is exactly the kind of
 * thing an inspector notices because the price per unit no longer makes sense.
 *
 * A line whose quantity is not a whole number and which carries no unit is
 * refused rather than guessed at: there is no default that is true for both a
 * packet of biscuits and a kilo of dates.
 */
import type { ZatcaInvoiceLine } from './types';

/** The codes this product can mean, keyed by the names a shop uses for them. */
export const UNIT_CODES: Readonly<Record<string, string>> = {
  piece: 'PCE',
  pieces: 'PCE',
  pce: 'PCE',
  each: 'PCE',
  unit: 'PCE',
  kg: 'KGM',
  kilogram: 'KGM',
  kilograms: 'KGM',
  kilo: 'KGM',
  kgm: 'KGM',
  g: 'GRM',
  gram: 'GRM',
  grams: 'GRM',
  grm: 'GRM',
  l: 'LTR',
  litre: 'LTR',
  liter: 'LTR',
  litres: 'LTR',
  liters: 'LTR',
  ltr: 'LTR',
  ml: 'MLT',
  millilitre: 'MLT',
  milliliter: 'MLT',
  mlt: 'MLT',
  m: 'MTR',
  metre: 'MTR',
  meter: 'MTR',
  mtr: 'MTR',
  box: 'BX',
  pack: 'PK',
  packet: 'PK',
};

/** The UN/ECE code for a shop's unit name, or null when it is not one we know. */
export function unitCodeFor(unit: string | null | undefined): string | null {
  if (!unit) return null;
  const key = unit.trim().toLowerCase();
  if (key === '') return null;
  // A caller that already holds a code (`KGM`, `PCE`) passes it through.
  if (/^[A-Z]{2,3}$/.test(unit.trim())) return unit.trim();
  return UNIT_CODES[key] ?? null;
}

/**
 * The unit code for one invoice line, or a refusal explaining what is missing.
 *
 * Whole-number quantities default to pieces, which is what a till sells all day
 * and what the previous code assumed everywhere. A decimal quantity has to say
 * what it is measured in.
 */
export function lineUnitCode(line: Pick<ZatcaInvoiceLine, 'id' | 'quantity' | 'unit'>): string {
  const mapped = unitCodeFor(line.unit);
  if (mapped) return mapped;
  if (Number.isInteger(line.quantity)) return 'PCE';
  throw new Error(
    `Line ${line.id} has a quantity of ${line.quantity} and no unit of measure, so the invoice cannot say what was sold. A weighed or measured line needs its unit (kg, g, l, ml, m).`,
  );
}
