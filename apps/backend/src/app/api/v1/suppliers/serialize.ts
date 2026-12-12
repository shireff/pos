import type { Supplier } from '@packages/domain-purchasing';

/**
 * The supplier as a client reads it.
 *
 * The aggregate keeps its state in private fields with getters, and JSON
 * serialization of a class instance copies the fields, not the getters: the
 * response used to arrive as `_name`, `_phone`, `_isActive`, which no screen
 * reads. Every screen therefore rendered a supplier with no name. This is the one
 * place the wire shape is decided, so the list, the profile and the write
 * responses cannot drift apart.
 */
export interface SupplierResponse {
  id: string;
  companyId: string;
  name: { ar: string; en?: string };
  phone: string;
  email: string | null;
  address: string | null;
  taxId: string | null;
  paymentTermsDays: number;
  currency: string;
  isActive: boolean;
  /** The company's cash supplier: never editable, never deletable. */
  isCash: boolean;
  /** Kept because a purchase names it; not offered for a new purchase. */
  isArchived: boolean;
  archivedAt: string | null;
  /** Whether the supplier can be chosen for a new purchase. */
  isSelectable: boolean;
  contacts: Array<{ name: string; phone: string; email: string | null; role: string | null }>;
  createdAt: string;
  updatedAt: string;
}

export function serializeSupplier(supplier: Supplier): SupplierResponse {
  return {
    id: supplier.id,
    companyId: supplier.companyId,
    name: supplier.name,
    phone: supplier.phone,
    email: supplier.email,
    address: supplier.address,
    taxId: supplier.taxId,
    paymentTermsDays: supplier.paymentTermsDays,
    currency: supplier.currency,
    isActive: supplier.isActive,
    isCash: supplier.isCash,
    isArchived: supplier.isArchived,
    archivedAt: supplier.archivedAt,
    isSelectable: supplier.isSelectable,
    contacts: supplier.contacts.map((contact) => ({
      name: contact.name,
      phone: contact.phone,
      email: contact.email,
      role: contact.role,
    })),
    createdAt: supplier.createdAt,
    updatedAt: supplier.updatedAt,
  };
}
