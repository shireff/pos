/**
 * Thermal printer transports (Printing.md §3.1).
 *
 * A transport moves ESC/POS bytes to a device and nothing else: the renderer
 * produced the bytes, so a transport never inspects or rewrites them. That
 * separation is what lets the same receipt go to a USB printer, a serial printer
 * or a file without any renderer knowing which.
 */

/** A connected thermal printer. */
export interface ThermalTransport {
  readonly kind: 'webusb' | 'web-serial';
  /** Human-readable device name for the settings screen and job logs. */
  readonly label: string;
  /** Sends one job's bytes. Rejects on a device error so the caller can fall back. */
  send(bytes: Uint8Array): Promise<void>;
  /** Releases the device. Safe to call twice. */
  close(): Promise<void>;
}

/** Raised when the operator dismisses the device picker or no device is chosen. */
export class TransportCancelledError extends Error {
  public constructor(message = 'No printer was selected') {
    super(message);
    this.name = 'TransportCancelledError';
  }
}

/** Raised when a chosen device cannot be used for printing. */
export class TransportError extends Error {
  public constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'TransportError';
  }
}

/** Chunk size for device writes. Large jobs are split so a driver buffer cannot overflow. */
export const TRANSPORT_CHUNK_BYTES = 8 * 1024;
