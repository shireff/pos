import { Supplier, SupplierNotFoundError } from '@packages/domain-purchasing';
import { SupplierRepository } from '../../ports';

export interface RestoreSupplierInput {
  supplierId: string;
  companyId: string;
}

/**
 * Puts an archived supplier back in the list the shop picks from.
 *
 * Archiving is what "delete" did to a supplier a purchase names, so the shop
 * needs a way back: the vendor it stopped buying from last year is the vendor it
 * buys from again, and re-entering it would create a second record for one
 * supplier while the old purchases still point at the first.
 */
export class RestoreSupplierCommand {
  constructor(private readonly repo: SupplierRepository) {}

  async execute(input: RestoreSupplierInput): Promise<Supplier> {
    const supplier = await this.repo.findById(input.supplierId, input.companyId);
    if (!supplier) throw new SupplierNotFoundError(input.supplierId);

    supplier.restore();
    await this.repo.save(supplier);
    return supplier;
  }
}
