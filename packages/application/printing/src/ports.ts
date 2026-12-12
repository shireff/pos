/**
 * Printing ports (Printing.md §4).
 *
 * The application layer owns the interface for reading and writing a branch's
 * print settings; the infrastructure layer owns the storage. The master panel
 * binds to `BranchPrintSettings`, which the domain defines, so the panel, the
 * printer and the persistence lane all agree on one shape.
 */
import type { BranchPrintSettings, PrintSettingsPatch, DocumentKind, TenantFiscalIdentity } from '@packages/domain-printing';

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

/**
 * Resolves the tenant facts the fiscal QR is built from.
 *
 * The QR carries the seller's licensed name and VAT number, so those come from
 * tenant settings through this port — never from a screen argument. A screen that
 * could supply them could print a code naming the wrong seller, and the printed
 * code is what an inspector reads.
 */
export interface TenantFiscalIdentityResolver {
  /** Returns the tenant's fiscal identity, or null when the tenant is unknown. */
  resolve(companyId: string): Promise<TenantFiscalIdentity | null>;
}

/** Storage for the print job log. */
export interface PrintJobLogRepository {
  append(record: PrintJobRecord): Promise<void>;
  findRecent(branchId: string, limit: number): Promise<PrintJobRecord[]>;
}
