import { describe, expect, it } from 'vitest';
import { canWithCodes } from './session-permissions';

/**
 * The register's permission read is the only thing standing between a cashier
 * and the buttons the server will refuse, so the failure directions matter more
 * than the happy path: every test below that is not the first one asserts that
 * an unknown permission reads as "no".
 */
describe('session permissions', () => {
  it('allows a code the session actually carries', () => {
    expect(canWithCodes('ready', ['sales.create', 'sales.tender.cash'], 'sales.tender.cash')).toBe(true);
  });

  it('refuses a code the session does not carry', () => {
    expect(canWithCodes('ready', ['sales.create'], 'sales.refund.approve')).toBe(false);
  });

  it('refuses everything while the list is still loading', () => {
    expect(canWithCodes('loading', [], 'sales.create')).toBe(false);
    expect(canWithCodes('loading', ['sales.create'], 'sales.create')).toBe(false);
  });

  it('refuses everything when the list could not be read', () => {
    expect(canWithCodes('failed', [], 'sales.create')).toBe(false);
    expect(canWithCodes('failed', ['sales.create'], 'sales.create')).toBe(false);
  });

  it('refuses a code that is only a prefix or a superstring of a held one', () => {
    const codes = ['sales.tender.cash'];
    expect(canWithCodes('ready', codes, 'sales.tender')).toBe(false);
    expect(canWithCodes('ready', codes, 'sales.tender.cash_extra')).toBe(false);
    expect(canWithCodes('ready', codes, '')).toBe(false);
  });

  it('honours the wildcard the server honours, so an Owner is not left with an empty register', () => {
    // rbac.ts hands an Owner the single code '*', and every API guard treats it
    // as any code. The screen has to agree, or the Owner sees no buttons.
    expect(canWithCodes('ready', ['*'], 'sales.refund.approve')).toBe(true);
    expect(canWithCodes('loading', ['*'], 'sales.refund.approve')).toBe(false);
    expect(canWithCodes('failed', ['*'], 'sales.refund.approve')).toBe(false);
  });
});
