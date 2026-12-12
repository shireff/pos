/**
 * Web Serial transport for a serial thermal printer (Printing.md §3.1).
 *
 * This is the fallback for printers that present a serial port: a real COM/tty
 * device, a Bluetooth SPP printer paired as a serial port, or a USB printer that
 * exposes a CDC interface. It cannot reach a plain USB printer-class device, which
 * is why WebUSB is tried first.
 *
 * The line rate matters: a thermal printer opened at the wrong baud rate accepts
 * the bytes and prints nothing, so the rate comes from the branch's print
 * settings rather than a hard-coded guess.
 */
import {
  TRANSPORT_CHUNK_BYTES,
  TransportCancelledError,
  TransportError,
  type ThermalTransport,
} from './types';

interface SerialPortLike {
  readonly readable: unknown;
  readonly writable: unknown;
  open(options: { baudRate: number; dataBits?: number; stopBits?: number; parity?: string; flowControl?: string }): Promise<void>;
  close(): Promise<void>;
  getInfo?(): { usbVendorId?: number; usbProductId?: number };
}

interface SerialManager {
  requestPort(options?: { filters?: Array<{ usbVendorId?: number; usbProductId?: number }> }): Promise<SerialPortLike>;
  getPorts(): Promise<SerialPortLike[]>;
}

/** Reads `navigator.serial` without assuming it exists. */
export function serialManager(): SerialManager | null {
  if (typeof navigator === 'undefined') return null;
  const scope = navigator as unknown as { serial?: SerialManager };
  return scope.serial ?? null;
}

/** A connected Web Serial printer. */
class WebSerialTransport implements ThermalTransport {
  public readonly kind = 'web-serial' as const;

  public constructor(
    private readonly port: SerialPortLike,
    public readonly label: string,
  ) {}

  public async send(bytes: Uint8Array): Promise<void> {
    const writable = this.port.writable as { getWriter(): { write(chunk: Uint8Array): Promise<void>; releaseLock(): void } } | null;
    if (!writable) throw new TransportError('the serial port is not writable');
    const writer = writable.getWriter();
    try {
      for (let offset = 0; offset < bytes.length; offset += TRANSPORT_CHUNK_BYTES) {
        await writer.write(bytes.subarray(offset, Math.min(offset + TRANSPORT_CHUNK_BYTES, bytes.length)));
      }
    } finally {
      writer.releaseLock();
    }
  }

  public async close(): Promise<void> {
    try {
      await this.port.close();
    } catch {
      // Already closed or unplugged.
    }
  }
}

/**
 * Asks the operator to pick a serial port and opens it at the configured rate.
 *
 * Returns null when the picker is dismissed so the caller can fall back to the
 * PDF path without reporting a fault.
 */
export async function requestWebSerialPrinter(baudRate: number): Promise<ThermalTransport | null> {
  const serial = serialManager();
  if (!serial) throw new TransportError('Web Serial is not available in this app');

  let port: SerialPortLike;
  try {
    port = await serial.requestPort();
  } catch (cause) {
    if (cause instanceof Error && cause.name === 'NotFoundError') return null;
    throw new TransportCancelledError(`the port picker closed without a device: ${(cause as Error).message}`);
  }

  try {
    await port.open({ baudRate, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none' });
    const info = port.getInfo?.();
    const label =
      info?.usbVendorId !== undefined
        ? `Serial printer ${info.usbVendorId.toString(16)}:${(info.usbProductId ?? 0).toString(16)}`
        : 'Serial printer';
    return new WebSerialTransport(port, label);
  } catch (cause) {
    throw new TransportError(
      `the serial printer could not be opened at ${baudRate} baud: ${(cause as Error).message}`,
      { cause },
    );
  }
}
