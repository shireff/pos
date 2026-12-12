import { describe, expect, it } from 'vitest';
import { canSubmitPin } from './pin';

/**
 * The desktop's PIN unlock.
 *
 * The sign-in form used to carry a PIN field that never submitted anything: it
 * looked like a way in and was decoration. The unlock now lives where the phone
 * has it, on a signed-in session, and it only sends a value that could be a PIN,
 * because a failed attempt is counted against the user by the route.
 */
describe('when a PIN may be sent', () => {
  it('accepts four to six digits', () => {
    expect(canSubmitPin('1234')).toBe(true);
    expect(canSubmitPin('123456')).toBe(true);
  });

  it('refuses a keystroke that could not be a PIN, so it is not counted as an attempt', () => {
    expect(canSubmitPin('')).toBe(false);
    expect(canSubmitPin('123')).toBe(false);
    expect(canSubmitPin('1234567')).toBe(false);
    expect(canSubmitPin('12a4')).toBe(false);
  });
});
