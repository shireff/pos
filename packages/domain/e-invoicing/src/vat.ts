/**
 * Saudi VAT registration numbers.
 *
 * A ZATCA VAT number is 15 digits: it starts with 3, the eleventh digit says
 * whether the taxpayer is part of a VAT group, and it ends with 3. A number that
 * fails the shape is refused here rather than at Fatoora, where the failure
 * would arrive as a rejected invoice after a sale has already happened.
 */
import { ZATCA_LIMITS } from './types';

const VAT_PATTERN = /^3\d{9}[0-9]\d{3}3$/;

/** True when `value` has the shape of a Saudi VAT registration number. */
export function isValidVatNumber(value: string): boolean {
  return VAT_PATTERN.test(value) && value.length === ZATCA_LIMITS.vatNumberLength;
}

/** Why a VAT number was refused, or null when it is valid. */
export function vatNumberProblem(value: string): string | null {
  if (!/^\d+$/.test(value)) return 'The VAT number must contain digits only.';
  if (value.length !== ZATCA_LIMITS.vatNumberLength) {
    return `The VAT number must be ${ZATCA_LIMITS.vatNumberLength} digits.`;
  }
  if (!value.startsWith('3')) return 'A Saudi VAT number starts with 3.';
  if (!value.endsWith('3')) return 'A Saudi VAT number ends with 3.';
  return null;
}

/** Throws unless `value` is a well-formed VAT number. */
export function assertValidVatNumber(value: string): void {
  const problem = vatNumberProblem(value);
  if (problem) throw new Error(problem);
}
