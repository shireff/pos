/**
 * Capability detection tests (Printing.md §3.1).
 *
 * The decision these pin down is which print path a runtime gets. Getting it
 * wrong in either direction is a real failure: claiming thermal on a webview
 * that cannot reach a device leaves the cashier with a button that does nothing,
 * and claiming nothing on a machine that could print forces the PDF route on
 * every sale.
 */
import { describe, expect, it } from 'vitest';
import { detectPrintCapabilities } from './capabilities';

describe('detectPrintCapabilities', () => {
  it('prefers WebUSB when both browser transports exist', () => {
    const caps = detectPrintCapabilities({ hasUsb: true, hasSerial: true, secureContext: true });
    expect(caps.thermal).toBe('webusb');
    expect(caps.webusb).toBe(true);
    expect(caps.webSerial).toBe(true);
    expect(caps.pdfFallback).toBe(true);
  });

  it('falls back to Web Serial when only that exists', () => {
    const caps = detectPrintCapabilities({ hasSerial: true, secureContext: true });
    expect(caps.thermal).toBe('web-serial');
  });

  it('reports no thermal path on a webview without either API', () => {
    const caps = detectPrintCapabilities({ isTauri: true, secureContext: true });
    expect(caps.platform).toBe('tauri');
    expect(caps.thermal).toBeNull();
    expect(caps.reason).toMatch(/desktop print bridge|PDF fallback/);
  });

  it('treats an insecure context as unable to reach a printer', () => {
    const caps = detectPrintCapabilities({ hasUsb: true, hasSerial: true, secureContext: false });
    expect(caps.thermal).toBeNull();
    expect(caps.reason).toMatch(/secure context/);
  });

  it('names the platform it is running on', () => {
    expect(detectPrintCapabilities({ isCapacitor: true, secureContext: true }).platform).toBe('capacitor');
    expect(detectPrintCapabilities({ secureContext: true }).platform).toBe('web');
  });

  it('always offers the PDF fallback with a reason', () => {
    for (const environment of [
      {},
      { secureContext: true },
      { hasUsb: true },
      { isTauri: true },
      { isCapacitor: true },
    ]) {
      const caps = detectPrintCapabilities(environment);
      expect(caps.pdfFallback).toBe(true);
      expect(caps.reason.length).toBeGreaterThan(10);
    }
  });
});
