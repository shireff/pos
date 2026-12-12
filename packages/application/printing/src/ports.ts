/**
 * Printing ports (Printing.md §4).
 *
 * The application layer owns the interface for reading and writing a branch's
 * print settings; the infrastructure layer owns the storage. The master panel
 * binds to `BranchPrintSettings`, which the domain defines, so the panel, the
 * printer and the persistence lane all agree on one shape.
 */
import type { BranchPrintSettings, PrintSettingsPatch, DocumentKind } from '@packages/domain-printing';

/** Storage for per-branch print settings. */
export interface PrintSettingsRepository {
  /** Reads a branch's settings, or null when the branch has never customised them. */
  find(branchId: string): Promise<BranchPrintSettings | null>;
  /** Reads every branch's settings, for the master panel's list view. */
  findAll(companyId: string): Promise<BranchPrintSettings[]>;
  /** Replaces a branch's settings. Callers validate the patch first. */
  save(settings: BranchPrintSettings): Promise<void>;
  /** Applies a validated patch to one document type and persists the result. */
  patch(branchId: string, documentKind: DocumentKind | null, patch: PrintSettingsPatch): Promise<BranchPrintSettings>;
}

/** One line of the print job log, kept so a failed print is auditable. */
export interface PrintJobRecord {
  readonly id: string;
  readonly documentId: string;
  readonly branchId: string;
  readonly documentKind: DocumentKind;
  /** Which path actually delivered the document. */
  readonly delivered: 'thermal' | 'pdf-download' | 'browser-print';
  /** Why the preferred path was not used, when it was not. */
  readonly fallbackReason?: string;
  readonly createdAt: string;
}

/** Storage for the print job log. */
export interface PrintJobLogRepository {
  append(record: PrintJobRecord): Promise<void>;
  findRecent(branchId: string, limit: number): Promise<PrintJobRecord[]>;
}
