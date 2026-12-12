import { SupplierIsSystemError, SupplierNotFoundError } from '@packages/domain-purchasing';
import { SupplierRepository, SupplierUsagePort } from '../../ports';
import { ArchiveSupplierCommand } from './archive-supplier.command';

export interface BulkArchiveSuppliersInput {
  companyId: string;
  supplierIds: string[];
}

export interface BulkArchiveSuppliersResult {
  supplierId: string;
  outcome: 'deleted' | 'archived' | 'refused' | 'not_found';
  /** The refusal code, when there is one. */
  code?: string;
}

/**
 * Deleting several suppliers at once, one at a time, with the same rules.
 *
 * The cash supplier is refused here rather than filtered out silently: a caller
 * that sent it in a list has made a mistake, and a bulk operation that quietly
 * skips one of its targets is how a shop ends up believing it removed something
 * it did not. Every other id is handled exactly as a single delete would handle
 * it, so a bulk request cannot reach a rule a single request cannot.
 */
export class BulkArchiveSuppliersCommand {
  constructor(
    private readonly repo: SupplierRepository,
    private readonly usage: SupplierUsagePort,
  ) {}

  async execute(input: BulkArchiveSuppliersInput): Promise<BulkArchiveSuppliersResult[]> {
    const single = new ArchiveSupplierCommand(this.repo, this.usage);
    const results: BulkArchiveSuppliersResult[] = [];

    for (const supplierId of [...new Set(input.supplierIds)]) {
      try {
        const result = await single.execute({ supplierId, companyId: input.companyId });
        results.push({ supplierId, outcome: result.outcome });
      } catch (error) {
        if (error instanceof SupplierIsSystemError) {
          results.push({ supplierId, outcome: 'refused', code: error.code });
        } else if (error instanceof SupplierNotFoundError) {
          results.push({ supplierId, outcome: 'not_found', code: error.code });
        } else {
          throw error;
        }
      }
    }

    return results;
  }
}
