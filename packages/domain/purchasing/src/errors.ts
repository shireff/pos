/**
 * Supplier errors the API can name.
 *
 * They carry a machine-readable `code` and an HTTP `statusCode` so the backend
 * maps them without inspecting a message, and a `messageKey` so the message the
 * shopkeeper reads is localized at the edge rather than fixed here.
 */

/** A supplier id that names no supplier in this company. */
export class SupplierNotFoundError extends Error {
  public readonly code = 'SUPPLIER_NOT_FOUND';
  public readonly statusCode = 404;
  public readonly messageKey = 'errors.notFound';
  public readonly messageVars: Record<string, string>;

  public constructor(supplierId: string) {
    super(`Supplier not found: ${supplierId}`);
    this.name = 'SupplierNotFoundError';
    this.messageVars = { resource: 'Supplier', id: supplierId };
  }
}

/**
 * A write that targets the company's cash supplier.
 *
 * Every purchase names a supplier, and the cash supplier is the one that exists
 * before the shop has entered any: a sale paid at the counter, goods bought from
 * a market stall. Renaming it would silently change what every past purchase
 * says it was bought from, and deleting it would leave the next purchase with
 * nobody to name. So it is refused here, in the aggregate, where every caller
 * passes, rather than only in the screens that happen to hide the button.
 */
export class SupplierIsSystemError extends Error {
  public readonly code = 'SUPPLIER_IS_SYSTEM';
  public readonly statusCode = 409;
  public readonly messageKey = 'errors.supplierIsSystem';

  public constructor(action: 'edit' | 'delete') {
    super(`The cash supplier cannot be ${action === 'edit' ? 'edited' : 'deleted'}`);
    this.name = 'SupplierIsSystemError';
  }
}

/** A supplier that has been archived cannot be written to until it is restored. */
export class SupplierArchivedError extends Error {
  public readonly code = 'SUPPLIER_ARCHIVED';
  public readonly statusCode = 409;
  public readonly messageKey = 'errors.supplierArchived';

  public constructor() {
    super('This supplier is archived');
    this.name = 'SupplierArchivedError';
  }
}

/**
 * Two suppliers with one phone number.
 *
 * The phone is how a shop tells two vendors with the same trade name apart, and
 * the repository is asked by phone when a purchase is matched to a supplier, so a
 * duplicate makes that lookup answer with whichever row it happens to read first.
 */
export class SupplierPhoneTakenError extends Error {
  public readonly code = 'SUPPLIER_PHONE_TAKEN';
  public readonly statusCode = 409;
  public readonly messageKey = 'errors.supplierPhoneTaken';
  public readonly messageVars: Record<string, string>;

  public constructor(phone: string, archived: boolean) {
    super(`A supplier with phone ${phone} already exists`);
    this.name = 'SupplierPhoneTakenError';
    this.messageVars = { phone, archived: archived ? 'archived' : 'active' };
  }
}
