import type { ReceiptPrinter, CashDrawer, Scale, BarcodeScanner } from '@packages/application-sales';

/**
 * The hardware contract a screen sees, whichever shell it runs in.
 *
 * The concrete adapters already exist in @packages/infrastructure-hardware
 * (Tauri ESC/POS, Capacitor USB-serial, simulated). What was missing was one
 * interface both composition roots could implement, so a screen asks the
 * platform for "the receipt printer" instead of importing its own shell's
 * module. Nothing here is new hardware code: it is the same port types the
 * adapters already satisfy.
 */
export type ShellRuntime = 'desktop' | 'android' | 'web';

export type ScannerKind = 'hid-wedge' | 'camera' | 'usb-serial' | 'simulated';

export interface HardwareCapabilities {
  printer: boolean;
  cashDrawer: boolean;
  scale: boolean;
  scanners: ScannerKind[];
}

export interface HardwareAdapter {
  readonly runtime: ShellRuntime;
  readonly capabilities: HardwareCapabilities;
  getReceiptPrinter(): ReceiptPrinter;
  getCashDrawer(): CashDrawer;
  getScale(): Scale;
  /**
   * A scanner bound to the platform's input path: an HID wedge needs the
   * focused input element, a camera needs nothing, a USB-serial reader needs
   * its own transport.
   */
  createBarcodeScanner(input?: HTMLInputElement): BarcodeScanner;
}

/**
 * The adapters throw `PrinterNotAvailableError` when a till has no printer.
 * The shared package must not import the adapter package (it pulls the Tauri
 * and Capacitor clients in with it), so the check is on the error's name, which
 * the class sets in its constructor.
 */
export function isPrinterNotAvailableError(error: unknown): boolean {
  return error instanceof Error && error.name === 'PrinterNotAvailableError';
}
