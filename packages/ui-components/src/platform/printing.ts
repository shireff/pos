import type {
  BranchPrintSettings,
  DocumentKind,
  PrintDocument,
  PrintSettings,
} from '@packages/domain-printing';
import type { PrintOutcome } from '@packages/infrastructure-printing';

/**
 * The print service a screen sees.
 *
 * The service itself (font loading, WebUSB/Web Serial transport, PDF fallback)
 * is built in @packages/infrastructure-printing and composed by each shell in
 * its own lib/printing composition root. A screen chooses *which document* to
 * print, never *how*, so it asks the platform for the service instead of
 * importing a shell module.
 */
export interface PrintPort {
  print(
    document: PrintDocument,
    settings: PrintSettings,
    options?: { preference?: 'pdf' },
  ): Promise<PrintOutcome>;
  settingsFor(branch: BranchPrintSettings | null, kind: DocumentKind): PrintSettings;
}

let port: PrintPort | null = null;

/** Called once by each shell's bootstrap with its composed service. */
export function configurePrintService(next: PrintPort): void {
  port = next;
}

export function getPrintService(): PrintPort {
  if (!port) {
    throw new Error('print service is not configured for this shell');
  }
  return port;
}
