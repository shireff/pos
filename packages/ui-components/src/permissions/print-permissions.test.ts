/**
 * Who may print what (Printing.md §4, Security.md permission matrix).
 *
 * A printed document leaves the shop. The server refuses a print whose token
 * lacks the code, and the screen must not offer the button: the two are one
 * decision seen from two sides, and either one alone is a defect. These assert
 * the decision itself, both directions, and the fail-closed rule that keeps a
 * register from showing the print button while the list is still loading.
 */
import { describe, expect, it } from 'vitest';
import { ALL_PERMISSION_CODES } from '@packages/shared-kernel';
import { canPrint, canWithCodes, PRINT_CODES, type PrintedDocument } from './session-permissions';

// The real decision function, so the fixture cannot disagree with the hook about
// what a code list means, the Owner wildcard included.
const ready = (codes: readonly string[]) => ({
  status: 'ready' as const,
  can: (code: string) => canWithCodes('ready', codes, code),
});

const DOCUMENTS: PrintedDocument[] = ['receipt', 'invoice', 'reprint', 'quotation', 'return', 'report'];

describe('print permissions', () => {
  it('has a code for every printed document, and every code is a declared permission', () => {
    const declared = new Set<string>(ALL_PERMISSION_CODES);
    for (const document of DOCUMENTS) {
      expect(declared.has(PRINT_CODES[document])).toBe(true);
    }
    // One document, one code: two codes for one act is two things to keep in step.
    expect(new Set(Object.values(PRINT_CODES)).size).toBe(DOCUMENTS.length);
  });

  it('allows the document whose code the session holds', () => {
    const session = ready(['printing.receipt.print', 'printing.return.print']);
    expect(canPrint(session, 'receipt')).toBe(true);
    expect(canPrint(session, 'return')).toBe(true);
  });

  it('refuses every other document when the session holds one code', () => {
    const session = ready(['printing.receipt.print']);
    expect(canPrint(session, 'invoice')).toBe(false);
    expect(canPrint(session, 'reprint')).toBe(false);
    expect(canPrint(session, 'quotation')).toBe(false);
    expect(canPrint(session, 'return')).toBe(false);
    expect(canPrint(session, 'report')).toBe(false);
  });

  it('treats a reprint as its own authority, not a second invoice print', () => {
    // A second copy of an issued tax invoice is the act an auditor asks about.
    const issuer = ready(['printing.invoice.print']);
    expect(canPrint(issuer, 'invoice')).toBe(true);
    expect(canPrint(issuer, 'reprint')).toBe(false);
  });

  it('honours the Owner wildcard, as the server does', () => {
    expect(canPrint(ready(['*']), 'quotation')).toBe(true);
  });

  it('refuses every print when the shop has printing switched off', () => {
    // The gate is the platform grant and the owner's switch together. A shop
    // without it prints nothing, whatever the role holds.
    const owner = ready(['*']);
    for (const document of DOCUMENTS) {
      expect(canPrint(owner, document, false)).toBe(false);
    }
  });

  it('prints when the shop has printing on and the role holds the code', () => {
    expect(canPrint(ready(['printing.receipt.print']), 'receipt', true)).toBe(true);
    expect(canPrint(ready(['printing.receipt.print']), 'return', true)).toBe(false);
  });

  it('falls back to the role when the profile does not say, as an offline local row does', () => {
    // A till with no network reads the shop's own row, which predates the gate.
    // Refusing there would stop the receipt it printed yesterday.
    expect(canPrint(ready(['printing.receipt.print']), 'receipt', undefined)).toBe(true);
    expect(canPrint(ready([]), 'receipt', undefined)).toBe(false);
  });

  it('fails closed while the list is loading or failed', () => {
    const loading = { status: 'loading' as const, can: () => true };
    const failed = { status: 'failed' as const, can: () => true };
    for (const document of DOCUMENTS) {
      expect(canPrint(loading, document)).toBe(false);
      expect(canPrint(failed, document)).toBe(false);
    }
  });
});
