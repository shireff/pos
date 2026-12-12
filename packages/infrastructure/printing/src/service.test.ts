/**
 * Print service tests (Printing.md §3).
 *
 * The contract under test is that a document always leaves the service by some
 * path, and that any path other than the preferred one carries a reason. A silent
 * fallback is the failure mode that matters: the cashier believes the receipt
 * printed, and the customer leaves without one.
 */
import { describe, expect, it, beforeAll } from 'vitest';
import { buildReceiptDocument, resolvePrintSettings, type PrintDocument } from '@packages/domain-printing';
import { PrintService } from './service';
import { loadFontBytesNode } from './fonts/load-node';
import type { ThermalTransport } from './transport/types';

const company = { companyName: 'متجر الشرق', branchName: 'فرع القاهرة' };

function receipt(): PrintDocument {
  return buildReceiptDocument(
    {
      orderId: 'ORD-1',
      lines: [{ name: 'حليب طازج', qty: 1, unitPricePiasters: 1500, lineTotalPiasters: 1500 }],
      subtotalPiasters: 1500,
      grandTotalPiasters: 1500,
      createdAt: '2026-12-12T10:30:00+02:00',
    },
    { company, locale: 'ar', numerals: 'arabic-indic', currencyCode: 'ج.م', timeZone: 'Africa/Cairo' },
  );
}

/** A transport that records what it was sent. */
function recordingTransport(): ThermalTransport & { sent: Uint8Array[] } {
  const sent: Uint8Array[] = [];
  return {
    kind: 'webusb',
    label: 'Test printer',
    sent,
    async send(bytes: Uint8Array) {
      sent.push(bytes);
    },
    async close() {},
  };
}

describe('PrintService', () => {
  let service: PrintService;
  const settings = resolvePrintSettings('receipt-80mm');
  const saved: Array<{ bytes: Uint8Array; fileName: string }> = [];

  beforeAll(() => {
    saved.length = 0;
  });

  const makeService = (overrides: Partial<ConstructorParameters<typeof PrintService>[0]> = {}): PrintService =>
    new PrintService({
      loadFontBytes: loadFontBytesNode,
      savePdf: (bytes, fileName) => {
        saved.push({ bytes, fileName });
        return fileName;
      },
      environment: { hasUsb: true, secureContext: true },
      ...overrides,
    });

  it('sends ESC/POS bytes when a thermal printer is reachable', async () => {
    const transport = recordingTransport();
    service = makeService({ requestThermal: async () => transport });
    const outcome = await service.print(receipt(), settings);

    expect(outcome.delivered).toBe('thermal');
    expect(outcome.transport).toBe('webusb');
    expect(outcome.printerLabel).toBe('Test printer');
    expect(outcome.fallbackReason).toBeUndefined();
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0].length).toBe(outcome.byteLength);
    // The bytes really are a raster job: initialise, then GS v 0.
    expect(Array.from(transport.sent[0].slice(0, 2))).toEqual([0x1b, 0x40]);
    expect(Array.from(transport.sent[0].slice(2, 5))).toEqual([0x1d, 0x76, 0x30]);
  });

  it('falls back to a PDF with the reason when the printer fails', async () => {
    service = makeService({
      requestThermal: async () => ({
        kind: 'webusb',
        label: 'Broken printer',
        async send() {
          throw new Error('paper out');
        },
        async close() {},
      }),
    });
    const outcome = await service.print(receipt(), settings);

    expect(outcome.delivered).toBe('pdf-download');
    expect(outcome.fallbackReason).toContain('paper out');
    expect(outcome.fileName).toMatch(/^receipt-ORD-1.*\.pdf$/);
    expect(saved.at(-1)?.bytes.slice(0, 5)).toEqual(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]));
  });

  it('reports a dismissed printer picker as a fallback with a reason', async () => {
    service = makeService({ requestThermal: async () => null });
    const outcome = await service.print(receipt(), settings);
    expect(outcome.delivered).toBe('pdf-download');
    expect(outcome.fallbackReason).toMatch(/no printer was selected/);
  });

  it('uses the PDF path and explains itself when the runtime cannot reach a printer', async () => {
    service = makeService({ environment: { isTauri: true, secureContext: true } });
    const outcome = await service.print(receipt(), settings);
    expect(outcome.delivered).toBe('pdf-download');
    expect(outcome.fallbackReason).toBeDefined();
    expect(outcome.fallbackReason?.length).toBeGreaterThan(20);
  });

  it('honours an explicit PDF preference without trying a printer', async () => {
    let asked = false;
    service = makeService({
      requestThermal: async () => {
        asked = true;
        return null;
      },
    });
    const outcome = await service.print(receipt(), settings, { preference: 'pdf' });
    expect(asked).toBe(false);
    expect(outcome.delivered).toBe('pdf-download');
    expect(outcome.fallbackReason).toMatch(/requested/);
  });

  it('prints A4 through the browser path when one is configured', async () => {
    let printedHtml = '';
    service = makeService({
      printHtml: async (html) => {
        printedHtml = html;
      },
    });
    const outcome = await service.printThroughBrowser(receipt(), settings);
    expect(outcome.delivered).toBe('browser-print');
    expect(printedHtml).toContain('dir="rtl"');
  });

  it('falls back to PDF when the browser print path throws', async () => {
    service = makeService({
      printHtml: async () => {
        throw new Error('print dialog unavailable');
      },
    });
    const outcome = await service.printThroughBrowser(receipt(), settings);
    expect(outcome.delivered).toBe('pdf-download');
    expect(outcome.fallbackReason).toContain('print dialog unavailable');
  });

  it('reports what the runtime can do', () => {
    service = makeService();
    const capabilities = service.capabilities();
    expect(capabilities.webusb).toBe(true);
    expect(capabilities.thermal).toBe('webusb');
  });

  it('refuses to invent a delivery path when no PDF sink exists', async () => {
    service = new PrintService({ loadFontBytes: loadFontBytesNode, environment: {} });
    await expect(service.print(receipt(), settings)).rejects.toThrow(/no PDF sink/);
  });
});
