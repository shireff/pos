/**
 * In-memory print settings store (Printing.md §4).
 *
 * The shape the master panel edits is `BranchPrintSettings` from the domain. This
 * adapter exists so the panel, the POS and the tests can run against the same
 * interface before the persistence lane adds the MongoDB implementation; it is
 * deliberately not the production store.
 */
import type { BranchPrintSettings, DocumentKind, PrintSettingsPatch } from '@packages/domain-printing';
import { validatePrintSettingsPatch } from '@packages/domain-printing';
import type { PrintSettingsRepository } from '@packages/application-printing';

/** A settings store that keeps records in memory, for tests and previews. */
export class InMemoryPrintSettingsRepository implements PrintSettingsRepository {
  private readonly byBranch = new Map<string, BranchPrintSettings>();

  public constructor(private readonly companyBranches: Readonly<Record<string, string[]>> = {}) {}

  public async find(branchId: string): Promise<BranchPrintSettings | null> {
    return this.byBranch.get(branchId) ?? null;
  }

  public async findAll(companyId: string): Promise<BranchPrintSettings[]> {
    const branchIds = this.companyBranches[companyId] ?? [];
    return branchIds.map((branchId) => this.byBranch.get(branchId) ?? { branchId, defaults: {}, byDocument: {} });
  }

  public async save(settings: BranchPrintSettings): Promise<void> {
    this.byBranch.set(settings.branchId, settings);
  }

  public async patch(
    branchId: string,
    documentKind: DocumentKind | null,
    patch: PrintSettingsPatch,
  ): Promise<BranchPrintSettings> {
    // Validate before storing: a width outside the head's range prints garbage
    // rather than raising an error, so it must not reach storage.
    const problems = validatePrintSettingsPatch(patch);
    if (problems.length > 0) throw new Error(`invalid print settings: ${problems.join('; ')}`);

    const existing = this.byBranch.get(branchId) ?? { branchId, defaults: {}, byDocument: {} };
    const next: BranchPrintSettings =
      documentKind === null
        ? { ...existing, defaults: { ...existing.defaults, ...patch }, updatedAt: new Date().toISOString() }
        : {
            ...existing,
            byDocument: {
              ...existing.byDocument,
              [documentKind]: { ...(existing.byDocument[documentKind] ?? {}), ...patch },
            },
            updatedAt: new Date().toISOString(),
          };
    this.byBranch.set(branchId, next);
    return next;
  }
}
