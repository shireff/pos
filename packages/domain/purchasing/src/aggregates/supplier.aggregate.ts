import { Identifier } from '@packages/shared-kernel';
import { SupplierContact } from '../value-objects/supplier-contact.vo';
import { SupplierArchivedError, SupplierIsSystemError } from '../errors';

/**
 * The name the cash supplier is provisioned with.
 *
 * It is fixed in the product rather than left to the shop: the cash supplier is
 * not a vendor the shop knows, it is the "nobody in particular" every purchase
 * starts with, and two tenants reading it differently would make support and
 * reports harder to read than the record is worth.
 */
export const CASH_SUPPLIER_NAME = { ar: 'مورد نقدي', en: 'Cash Supplier' } as const;

export interface SupplierProps {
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
  /**
   * The company's cash supplier. One per company, created with the tenant, never
   * edited and never removed.
   */
  isCash: boolean;
  /**
   * Removed from the shop's list but kept, because a purchase already names it.
   * An archived supplier is never printed as a choice and never deleted.
   */
  isArchived: boolean;
  archivedAt: string | null;
  contacts: SupplierContact[];
  createdAt: string;
  updatedAt: string;
}

export class Supplier {
  public readonly id: string;
  public readonly companyId: string;
  public readonly createdAt: string;
  private _name: { ar: string; en?: string };
  private _phone: string;
  private _email: string | null;
  private _address: string | null;
  private _taxId: string | null;
  private _paymentTermsDays: number;
  private _currency: string;
  private _isActive: boolean;
  private _isCash: boolean;
  private _isArchived: boolean;
  private _archivedAt: string | null;
  private _contacts: SupplierContact[];
  private _updatedAt: string;

  private constructor(props: SupplierProps) {
    this.id = props.id;
    this.companyId = props.companyId;
    this._name = props.name;
    this._phone = props.phone;
    this._email = props.email;
    this._address = props.address;
    this._taxId = props.taxId;
    this._paymentTermsDays = props.paymentTermsDays;
    this._currency = props.currency;
    this._isActive = props.isActive;
    this._isCash = props.isCash;
    this._isArchived = props.isArchived;
    this._archivedAt = props.archivedAt;
    this._contacts = props.contacts;
    this.createdAt = props.createdAt;
    this._updatedAt = props.updatedAt;
  }

  public static create(props: {
    companyId: string;
    name: { ar: string; en?: string };
    phone: string;
    email?: string | null;
    address?: string | null;
    taxId?: string | null;
    paymentTermsDays?: number;
    currency?: string;
    contacts?: SupplierContact[];
  }): Supplier {
    const now = new Date().toISOString();
    return new Supplier({
      id: Identifier.generate(),
      companyId: props.companyId,
      name: props.name,
      phone: props.phone,
      email: props.email ?? null,
      address: props.address ?? null,
      taxId: props.taxId ?? null,
      paymentTermsDays: props.paymentTermsDays ?? 0,
      currency: props.currency ?? 'EGP',
      isActive: true,
      isCash: false,
      isArchived: false,
      archivedAt: null,
      contacts: props.contacts ?? [],
      createdAt: now,
      updatedAt: now,
    });
  }

  /**
   * The supplier a company is provisioned with, so a purchase always has someone
   * to name.
   *
   * It has no phone and no tax id because it is not a vendor: a shop does not
   * know who sold it the cash purchase. Those fields stay empty rather than
   * being filled with a placeholder the shop would have to learn to ignore.
   */
  public static createCash(props: { companyId: string; currency?: string }): Supplier {
    const now = new Date().toISOString();
    return new Supplier({
      id: Identifier.generate(),
      companyId: props.companyId,
      name: { ...CASH_SUPPLIER_NAME },
      phone: '',
      email: null,
      address: null,
      taxId: null,
      paymentTermsDays: 0,
      currency: props.currency ?? 'EGP',
      isActive: true,
      isCash: true,
      isArchived: false,
      archivedAt: null,
      contacts: [],
      createdAt: now,
      updatedAt: now,
    });
  }

  public static reconstitute(props: SupplierProps): Supplier {
    const s = new Supplier(props);
    s._updatedAt = props.updatedAt;
    return s;
  }

  public get name(): { ar: string; en?: string } {
    return this._name;
  }

  public get phone(): string {
    return this._phone;
  }

  public get email(): string | null {
    return this._email;
  }

  public get address(): string | null {
    return this._address;
  }

  public get taxId(): string | null {
    return this._taxId;
  }

  public get paymentTermsDays(): number {
    return this._paymentTermsDays;
  }

  public get currency(): string {
    return this._currency;
  }

  public get isActive(): boolean {
    return this._isActive;
  }

  /** The company's cash supplier: never edited, never deleted, never archived. */
  public get isCash(): boolean {
    return this._isCash;
  }

  /** Kept because a purchase names it, but no longer offered. */
  public get isArchived(): boolean {
    return this._isArchived;
  }

  public get archivedAt(): string | null {
    return this._archivedAt;
  }

  /** Whether this supplier can still be chosen for a new purchase. */
  public get isSelectable(): boolean {
    return this._isActive && !this._isArchived;
  }

  public get contacts(): readonly SupplierContact[] {
    return this._contacts;
  }

  public get updatedAt(): string {
    return this._updatedAt;
  }

  public update(updates: {
    name?: { ar: string; en?: string };
    phone?: string;
    email?: string | null;
    address?: string | null;
    taxId?: string | null;
    paymentTermsDays?: number;
    currency?: string;
  }): void {
    if (this._isCash) throw new SupplierIsSystemError('edit');
    if (this._isArchived) throw new SupplierArchivedError();
    if (updates.name !== undefined) this._name = updates.name;
    if (updates.phone !== undefined) this._phone = updates.phone;
    if (updates.email !== undefined) this._email = updates.email;
    if (updates.address !== undefined) this._address = updates.address;
    if (updates.taxId !== undefined) this._taxId = updates.taxId;
    if (updates.paymentTermsDays !== undefined) this._paymentTermsDays = updates.paymentTermsDays;
    if (updates.currency !== undefined) this._currency = updates.currency;
    this._updatedAt = new Date().toISOString();
  }

  public replaceContacts(contacts: SupplierContact[]): void {
    if (this._isCash) throw new SupplierIsSystemError('edit');
    if (this._isArchived) throw new SupplierArchivedError();
    this._contacts = contacts;
    this._updatedAt = new Date().toISOString();
  }

  public deactivate(): void {
    if (this._isCash) throw new SupplierIsSystemError('edit');
    if (this._isArchived) throw new SupplierArchivedError();
    this._isActive = false;
    this._updatedAt = new Date().toISOString();
  }

  public activate(): void {
    if (this._isCash) throw new SupplierIsSystemError('edit');
    if (this._isArchived) throw new SupplierArchivedError();
    this._isActive = true;
    this._updatedAt = new Date().toISOString();
  }

  /**
   * Keeps the supplier, stops offering it.
   *
   * This is what "delete" means for a supplier a purchase already names: the
   * purchase keeps reading who it was bought from, and the shop stops seeing the
   * vendor in the list it picks from.
   */
  public archive(): void {
    if (this._isCash) throw new SupplierIsSystemError('delete');
    if (this._isArchived) return;
    const now = new Date().toISOString();
    this._isArchived = true;
    this._isActive = false;
    this._archivedAt = now;
    this._updatedAt = now;
  }

  public restore(): void {
    if (this._isCash) throw new SupplierIsSystemError('edit');
    if (!this._isArchived) return;
    this._isArchived = false;
    this._isActive = true;
    this._archivedAt = null;
    this._updatedAt = new Date().toISOString();
  }
}
