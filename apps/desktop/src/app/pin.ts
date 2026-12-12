/**
 * A PIN is worth sending only when it could be one: four to six digits.
 *
 * The route refuses anything else, and a till that sends a two-digit PIN spends a
 * failed attempt from the lockout counter on a keystroke that was never a guess.
 */
export function canSubmitPin(digits: string): boolean {
  return /^[0-9]{4,6}$/.test(digits);
}
