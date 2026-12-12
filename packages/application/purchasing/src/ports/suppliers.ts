import { Supplier, SupplierLedgerEntry, SupplierPriceHistory } from '@packages/domain-purchasing';

export interface SupplierFilter {
  search?: string;
  isActive?: boolean;
  /** Include suppliers that were archived because a purchase names them. */
  includeArchived?: boolean;
  limit?: number;
  offset?: number;
}

export interface SupplierRepository {
  findById(id: string, companyId: string): Promise<Supplier | null>;
  findByCompany(companyId: string, filter?: SupplierFilter): Promise<Supplier[]>;
  findByPhone(phone: string, companyId: string): Promise<Supplier | null>;
  /** The company's cash supplier, if the tenant has been provisioned. */
  findCash(companyId: string): Promise<Supplier | null>;
  save(supplier: Supplier): Promise<void>;
  /**
   * Removes a supplier that nothing refers to.
   *
   * Only the archive decision (ArchiveSupplierCommand) calls this, and only
   * after the usage port has said no purchase names the supplier: a purchase
   * that lost its supplier would print a blank where the vendor goes.
   */
  remove(id: string, companyId: string): Promise<void>;
}

/**
 * What a supplier is named by.
 *
 * Deleting a supplier is only safe when nothing points at it. That question
 * belongs to the data, not to the aggregate: the supplier does not know which
 * purchases exist, and loading them to ask would put the purchasing module's
 * whole history in memory to answer one yes/no.
 */
export interface SupplierUsage {
  /** Purchase orders, invoices and ledger entries that name this supplier. */
  readonly documents: number;
  /** True when anything in the company refers to this supplier. */
  readonly isUsed: boolean;
}

export interface SupplierUsagePort {
  usage(supplierId: string, companyId: string): Promise<SupplierUsage>;
}

export interface SupplierLedgerEntryRepository {
  findBySupplier(
    supplierId: string,
    companyId: string,
    limit: number,
    offset: number,
  ): Promise<SupplierLedgerEntry[]>;
  append(entry: SupplierLedgerEntry): Promise<void>;
  countBySupplier(supplierId: string, companyId: string): Promise<number>;
}

export interface SupplierPriceHistoryRepository {
  findBySupplier(
    supplierId: string,
    companyId: string,
    productId?: string,
    limit?: number,
    offset?: number,
  ): Promise<SupplierPriceHistory[]>;
  save(entry: SupplierPriceHistory): Promise<void>;
}
