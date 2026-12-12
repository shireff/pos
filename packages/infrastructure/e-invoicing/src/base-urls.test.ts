/**
 * Where each environment's calls go.
 *
 * The sandbox row is the one worth a test: the host printed in ZATCA's Developer
 * Portal Manual does not resolve, and the host that does answer is not the one a
 * reader of that PDF would type. A wrong base URL is not a visible failure — it
 * is a DNS error, or a routing fault from the gateway that looks like a rejected
 * request — so the values are asserted rather than trusted.
 */
import { describe, expect, it } from 'vitest';
import { ZATCA_BASE_URLS } from './zatca-client';

describe('ZATCA base URLs', () => {
  it('points the sandbox at the host that answers, not the one the manual prints', () => {
    expect(ZATCA_BASE_URLS.sandbox).toBe('https://gw-fatoora.zatca.gov.sa/e-invoicing/developer-portal');
    expect(ZATCA_BASE_URLS.sandbox).not.toContain('gw-api-gov.gazt.gov.sa');
  });

  it('keeps simulation and production on their own paths under the same host', () => {
    expect(ZATCA_BASE_URLS.simulation).toBe('https://gw-fatoora.zatca.gov.sa/e-invoicing/simulation');
    expect(ZATCA_BASE_URLS.production).toBe('https://gw-fatoora.zatca.gov.sa/e-invoicing/core');
  });

  it('gives every environment its own base, so no two can be confused', () => {
    expect(new Set(Object.values(ZATCA_BASE_URLS)).size).toBe(3);
  });
});
