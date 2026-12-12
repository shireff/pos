import { Supplier, SupplierIsSystemError, SupplierNotFoundError } from '@packages/domain-purchasing';
import { SupplierRepository, SupplierUsagePort } from '../../ports';

export interface ArchiveSupplierInput {
  supplierId: string;
  companyId: string;
}

/** What "delete" actually did. */
export type SupplierRemoval = 'deleted' | 'archived';

export interface ArchiveSupplierResult {
  outcome: SupplierRemoval;
  /** The archived supplier, or null when the record was removed outright. */
  supplier: Supplier | null;
}

/**
 * Deletes a supplier, or keeps it when a purchase already names it.
 *
 * A supplier that a purchase, invoice or ledger entry refers to is never
 * destroyed: the purchase would lose the vendor it was bought from, and the
 * ledger would lose the account the money moved against. Those are archived
 * instead, so the shop stops being offered the vendor while every document that
 * names it still reads.
 *
 * The cash supplier is refused before either branch: it is the supplier every
 * purchase falls back to, so removing it would leave the next purchase with
 * nobody to name.
 */
export class ArchiveSupplierCommand {
  constructor(
    private readonly repo: SupplierRepository,
    private readonly usage: SupplierUsagePort,
  ) {}

  async execute(input: ArchiveSupplierInput): Promise<ArchiveSupplierResult> {
    const supplier = await this.repo.findById(input.supplierId, input.companyId);
    if (!supplier) throw new SupplierNotFoundError(input.supplierId);

    if (supplier.isCash) throw new SupplierIsSystemError('delete');

    const usage = await this.usage.usage(supplier.id, input.companyId);
    if (!usage.isUsed) {
      await this.repo.remove(supplier.id, input.companyId);
      return { outcome: 'deleted', supplier: null };
    }

    supplier.archive();
    await this.repo.save(supplier);
    return { outcome: 'archived', supplier };
  }
}
