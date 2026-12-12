/**
 * WebUSB transport for a USB thermal printer (Printing.md §3.1).
 *
 * USB is the connection a small shop's receipt printer almost always has, and it
 * is the one WebUSB can reach: a USB printer exposes bulk endpoints the page can
 * write to, with no OS driver in the way. This is why WebUSB is the preferred
 * browser transport and Web Serial is the fallback — a USB-only printer appears
 * as a serial port to Web Serial only when it presents a CDC interface, which
 * most thermal printers do not.
 *
 * The types below are declared locally rather than added to the DOM lib: WebUSB
 * is not part of the standard TypeScript DOM types, and declaring it globally
 * would collide with whatever a future lib version ships.
 */
import {
  TRANSPORT_CHUNK_BYTES,
  TransportCancelledError,
  TransportError,
  type ThermalTransport,
} from './types';

interface UsbEndpoint {
  readonly endpointNumber: number;
  readonly direction: 'in' | 'out';
  readonly type: 'bulk' | 'interrupt' | 'isochronous';
}

interface UsbAlternate {
  readonly alternateSetting: number;
  readonly interfaceClass: number;
  readonly endpoints: readonly UsbEndpoint[];
}

interface UsbInterface {
  readonly interfaceNumber: number;
  readonly alternates: readonly UsbAlternate[];
}

interface UsbConfiguration {
  readonly configurationValue: number;
  readonly interfaces: readonly UsbInterface[];
}

interface UsbDevice {
  readonly opened: boolean;
  readonly configuration: UsbConfiguration | null;
  readonly vendorId: number;
  readonly productId: number;
  readonly productName?: string;
  readonly manufacturerName?: string;
  open(): Promise<void>;
  close(): Promise<void>;
  selectConfiguration(value: number): Promise<void>;
  claimInterface(interfaceNumber: number): Promise<void>;
  releaseInterface(interfaceNumber: number): Promise<void>;
  selectAlternateInterface(interfaceNumber: number, alternateSetting: number): Promise<void>;
  transferOut(endpointNumber: number, data: Uint8Array): Promise<{ status: string; bytesWritten?: number }>;
}

interface UsbManager {
  requestDevice(options: {
    filters: Array<{ classCode?: number; vendorId?: number; productId?: number }>;
  }): Promise<UsbDevice>;
  getDevices(): Promise<UsbDevice[]>;
}

/** USB interface class for printers. */
const USB_CLASS_PRINTER = 7;

/** Reads `navigator.usb` without assuming it exists. */
export function usbManager(): UsbManager | null {
  if (typeof navigator === 'undefined') return null;
  const scope = navigator as unknown as { usb?: UsbManager };
  return scope.usb ?? null;
}

/** Finds the bulk OUT endpoint a printer listens on. */
function findOutEndpoint(device: UsbDevice): { interfaceNumber: number; alternateSetting: number; endpointNumber: number } | null {
  const configuration = device.configuration;
  if (!configuration) return null;

  // Prefer an interface that declares itself a printer, then fall back to any
  // interface with a bulk OUT endpoint: some cheap printers report class 0xFF
  // (vendor specific) and only the endpoints identify them.
  const interfaces = [...configuration.interfaces];
  const ordered = [
    ...interfaces.filter((iface) => iface.alternates.some((alt) => alt.interfaceClass === USB_CLASS_PRINTER)),
    ...interfaces.filter((iface) => !iface.alternates.some((alt) => alt.interfaceClass === USB_CLASS_PRINTER)),
  ];

  for (const iface of ordered) {
    const alternates = [...iface.alternates].sort((a, b) => {
      const aPrinter = a.interfaceClass === USB_CLASS_PRINTER ? 0 : 1;
      const bPrinter = b.interfaceClass === USB_CLASS_PRINTER ? 0 : 1;
      return aPrinter - bPrinter || a.alternateSetting - b.alternateSetting;
    });
    for (const alternate of alternates) {
      const endpoint = alternate.endpoints.find((candidate) => candidate.direction === 'out' && candidate.type === 'bulk');
      if (endpoint) {
        return {
          interfaceNumber: iface.interfaceNumber,
          alternateSetting: alternate.alternateSetting,
          endpointNumber: endpoint.endpointNumber,
        };
      }
    }
  }
  return null;
}

/** A connected WebUSB printer. */
class WebUsbTransport implements ThermalTransport {
  public readonly kind = 'webusb' as const;
  private closed = false;

  public constructor(
    private readonly device: UsbDevice,
    private readonly endpoint: { interfaceNumber: number; endpointNumber: number },
    public readonly label: string,
  ) {}

  public async send(bytes: Uint8Array): Promise<void> {
    for (let offset = 0; offset < bytes.length; offset += TRANSPORT_CHUNK_BYTES) {
      const chunk = bytes.subarray(offset, Math.min(offset + TRANSPORT_CHUNK_BYTES, bytes.length));
      const result = await this.device.transferOut(this.endpoint.endpointNumber, chunk);
      if (result.status !== 'ok') {
        throw new TransportError(`the printer rejected data (transfer status "${result.status}")`);
      }
    }
  }

  public async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    try {
      await this.device.releaseInterface(this.endpoint.interfaceNumber);
    } catch {
      // Releasing can fail on an unplugged device; the close below still matters.
    }
    try {
      await this.device.close();
    } catch {
      // Already gone.
    }
  }
}

/**
 * Asks the operator to pick a USB printer and opens it.
 *
 * Must be called from a user gesture: the browser shows its own device picker.
 * Returns null when the operator dismisses it, so the caller can fall back
 * without treating a cancelled picker as an error.
 */
export async function requestWebUsbPrinter(): Promise<ThermalTransport | null> {
  const usb = usbManager();
  if (!usb) throw new TransportError('WebUSB is not available in this app');

  let device: UsbDevice;
  try {
    device = await usb.requestDevice({ filters: [{ classCode: USB_CLASS_PRINTER }, {}] });
  } catch (cause) {
    // A dismissed picker rejects with NotFoundError; that is a cancel, not a fault.
    if (cause instanceof Error && cause.name === 'NotFoundError') return null;
    throw new TransportCancelledError(`the printer picker closed without a device: ${(cause as Error).message}`);
  }

  try {
    await device.open();
    if (device.configuration === null) {
      await device.selectConfiguration(1);
    }
    const endpoint = findOutEndpoint(device);
    if (!endpoint) {
      await device.close();
      throw new TransportError('the selected device has no bulk OUT endpoint, so it is not a printer');
    }
    await device.claimInterface(endpoint.interfaceNumber);
    await device.selectAlternateInterface(endpoint.interfaceNumber, 0);
    const label = device.productName ?? `USB printer ${device.vendorId.toString(16)}:${device.productId.toString(16)}`;
    return new WebUsbTransport(device, endpoint, label);
  } catch (cause) {
    if (cause instanceof TransportError) throw cause;
    throw new TransportError(`the printer could not be opened: ${(cause as Error).message}`, { cause });
  }
}
