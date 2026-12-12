/**
 * The platform print path for A4/A5 (Printing.md §2.4).
 *
 * Printing paper from a browser means handing a complete document to the
 * browser's print pipeline, which is where the Arabic shaping, the pagination
 * and the page size live. A hidden iframe is used rather than `window.open`
 * because popup blockers reject a new window opened outside a click, while an
 * iframe print is unaffected.
 */

/** Raised when the platform print path cannot run. */
export class BrowserPrintError extends Error {
  public constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'BrowserPrintError';
  }
}

/**
 * Prints a self-contained HTML document through the platform print dialog.
 *
 * Resolves once the dialog has been opened. The iframe is removed afterwards
 * rather than left in the DOM, so a second print does not accumulate copies.
 */
export function printHtmlViaIframe(html: string, options: { timeoutMs?: number } = {}): Promise<void> {
  if (typeof document === 'undefined') {
    return Promise.reject(new BrowserPrintError('printing HTML needs a browser document'));
  }
  const timeoutMs = options.timeoutMs ?? 15_000;

  return new Promise<void>((resolve, reject) => {
    const frame = document.createElement('iframe');
    // Off-screen but laid out: a display:none iframe does not lay out its
    // content, and the browser prints a blank page.
    frame.setAttribute('aria-hidden', 'true');
    frame.style.position = 'fixed';
    frame.style.right = '0';
    frame.style.bottom = '0';
    frame.style.width = '0';
    frame.style.height = '0';
    frame.style.border = '0';
    frame.style.visibility = 'hidden';

    let settled = false;
    const cleanup = (): void => {
      frame.remove();
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new BrowserPrintError('the print view did not finish loading'));
    }, timeoutMs);

    frame.onload = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        const view = frame.contentWindow;
        if (!view) throw new BrowserPrintError('the print view has no window');
        view.focus();
        view.print();
        // Remove after the dialog has had a chance to read the document.
        setTimeout(cleanup, 1000);
        resolve();
      } catch (cause) {
        cleanup();
        reject(new BrowserPrintError('the platform print dialog could not be opened', { cause }));
      }
    };

    frame.srcdoc = html;
    document.body.appendChild(frame);
  });
}
