/**
 * Print capability detection (Printing.md §3.1).
 *
 * The thermal path from the browser reaches a printer through WebUSB or the Web
 * Serial API. Both are Chromium-only and both require a secure context, which
 * makes what a build can actually reach a property of the runtime rather than of
 * the code:
 *
 *  - Desktop (Tauri) on Windows runs WebView2, which is Chromium, so WebUSB and
 *    Web Serial are present.
 *  - Desktop on macOS and Linux runs WKWebView / WebKitGTK, which implement
 *    neither. Tauri has no equivalent API of its own (the request for one was
 *    closed as "Chromium-only"), so the thermal path there needs the Rust
 *    transport, not the browser one.
 *  - Android (Capacitor) runs the Android WebView. Its WebUSB support is not
 *    something a shop can rely on, so it is treated as unavailable unless the
 *    runtime actually exposes it.
 *  - Any plain browser tab gets whatever that browser has.
 *
 * Detection therefore probes the runtime instead of assuming, and the result
 * always names a working path: when thermal is unavailable the PDF fallback is
 * used and the reason is reported. Nothing here fails silently.
 */

/** What the current runtime can do. */
export interface PrintCapabilities {
  readonly platform: 'tauri' | 'capacitor' | 'web';
  /** WebUSB and Web Serial are only exposed in secure contexts. */
  readonly secureContext: boolean;
  readonly webusb: boolean;
  readonly webSerial: boolean;
  /** The thermal transport to use, or null when none is reachable. */
  readonly thermal: ThermalTransportKind | null;
  /** The PDF-download fallback is always available; it needs no device. */
  readonly pdfFallback: true;
  /** Plain-language explanation, shown to the operator and logged with a job. */
  readonly reason: string;
}

/** The two browser transports that can reach a thermal printer. */
export type ThermalTransportKind = 'webusb' | 'web-serial';

/** The runtime facts detection reads. Injectable so tests can describe a runtime. */
export interface RuntimeEnvironment {
  readonly hasUsb?: boolean;
  readonly hasSerial?: boolean;
  readonly secureContext?: boolean;
  readonly isTauri?: boolean;
  readonly isCapacitor?: boolean;
}

/** Reads the real runtime. Safe to call where there is no `window`. */
export function currentEnvironment(): RuntimeEnvironment {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { hasUsb: false, hasSerial: false, secureContext: false };
  }
  const scope = navigator as unknown as { usb?: unknown; serial?: unknown };
  const globals = window as unknown as Record<string, unknown>;
  return {
    hasUsb: scope.usb !== undefined && scope.usb !== null,
    hasSerial: scope.serial !== undefined && scope.serial !== null,
    // A file:// page in a desktop shell can still be a secure context; the APIs
    // themselves are the authority, so this only explains the reason.
    secureContext: typeof window.isSecureContext === 'boolean' ? window.isSecureContext : false,
    isTauri: '__TAURI__' in globals,
    isCapacitor: 'Capacitor' in globals || 'cordova' in globals,
  };
}

/** Decides which print paths this runtime can use. */
export function detectPrintCapabilities(environment: RuntimeEnvironment = currentEnvironment()): PrintCapabilities {
  const platform: PrintCapabilities['platform'] = environment.isTauri
    ? 'tauri'
    : environment.isCapacitor
      ? 'capacitor'
      : 'web';
  const secureContext = environment.secureContext === true;
  // The APIs exist only in secure contexts, so an insecure page reports neither
  // even if a shim left the object behind.
  const webusb = secureContext && environment.hasUsb === true;
  const webSerial = secureContext && environment.hasSerial === true;
  const thermal: ThermalTransportKind | null = webusb ? 'webusb' : webSerial ? 'web-serial' : null;

  let reason: string;
  if (thermal === 'webusb') {
    reason = 'A USB thermal printer can be driven directly from this app.';
  } else if (thermal === 'web-serial') {
    reason = 'A serial thermal printer can be driven directly from this app; USB printers need WebUSB.';
  } else if (!secureContext) {
    reason = 'This page is not a secure context, so browser printer access is unavailable. Printing uses the PDF fallback.';
  } else if (platform === 'tauri') {
    reason =
      'This desktop build runs on a webview without WebUSB or Web Serial, so a thermal printer is reached through the desktop print bridge instead. Until that is configured, printing uses the PDF fallback.';
  } else if (platform === 'capacitor') {
    reason = 'This device does not expose WebUSB or Web Serial, so printing uses the PDF fallback.';
  } else {
    reason = 'This browser does not support WebUSB or Web Serial, so printing uses the PDF fallback.';
  }

  return { platform, secureContext, webusb, webSerial, thermal, pdfFallback: true, reason };
}
