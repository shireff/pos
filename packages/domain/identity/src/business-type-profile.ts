import type { BusinessType } from './aggregates';

/**
 * What makes one trade different from another.
 *
 * A business type that exists only as a string is worse than no type at all: a
 * restaurant would be provisioned exactly like a grocery and could not open a
 * table, and nothing would say so. This is the one place that answers, per trade,
 * what the shop needs to be able to do — so a new type cannot be added to the enum
 * without saying what its shop does.
 */
export interface BusinessTypeProfile {
  /** The shop's own name for what it sells, used in the first-run screens. */
  readonly label: { ar: string; en: string };
  /** Stock is counted in fractions of a unit: kilograms, litres, metres. */
  readonly sellsByWeight: boolean;
  /** Every unit is followed from receipt to sale by a batch with an expiry date. */
  readonly tracksBatches: boolean;
  /** Every unit carries a serial number and a warranty. */
  readonly tracksSerials: boolean;
  /** One item, several sellable forms: size and colour. */
  readonly hasVariants: boolean;
  /** Sales happen at a table, on a ticket that stays open until the table leaves. */
  readonly hasTables: boolean;
  /** The shop sells work rather than stock; a line may move no stock at all. */
  readonly sellsServices: boolean;
  /** Customers buy on account, and the shop refuses past their limit. */
  readonly sellsOnCredit: boolean;
  /** Fuel is sold by a pump meter, reconciled at the end of every shift. */
  readonly hasFuelMeters: boolean;
  /** An order moves through named stages before it is collected. */
  readonly hasOrderStages: boolean;
}

const PROFILE: Record<BusinessType, BusinessTypeProfile> = {
  grocery: {
    label: { ar: 'بقالة', en: 'Grocery' },
    sellsByWeight: true,
    tracksBatches: false,
    tracksSerials: false,
    hasVariants: false,
    hasTables: false,
    sellsServices: false,
    sellsOnCredit: false,
    hasFuelMeters: false,
    hasOrderStages: false,
  },
  pharmacy: {
    label: { ar: 'صيدلية', en: 'Pharmacy' },
    sellsByWeight: false,
    tracksBatches: true,
    tracksSerials: false,
    hasVariants: false,
    hasTables: false,
    sellsServices: false,
    sellsOnCredit: false,
    hasFuelMeters: false,
    hasOrderStages: false,
  },
  mobile: {
    label: { ar: 'موبايلات', en: 'Mobile phones' },
    sellsByWeight: false,
    tracksBatches: false,
    tracksSerials: true,
    hasVariants: true,
    hasTables: false,
    sellsServices: false,
    sellsOnCredit: false,
    hasFuelMeters: false,
    hasOrderStages: false,
  },
  electronics: {
    label: { ar: 'إلكترونيات', en: 'Electronics' },
    sellsByWeight: false,
    tracksBatches: false,
    tracksSerials: true,
    hasVariants: true,
    hasTables: false,
    sellsServices: false,
    sellsOnCredit: false,
    hasFuelMeters: false,
    hasOrderStages: false,
  },
  clothing: {
    label: { ar: 'ملابس', en: 'Clothing' },
    sellsByWeight: false,
    tracksBatches: false,
    tracksSerials: false,
    hasVariants: true,
    hasTables: false,
    sellsServices: false,
    sellsOnCredit: false,
    hasFuelMeters: false,
    hasOrderStages: false,
  },
  cosmetics: {
    label: { ar: 'عطور ومستحضرات تجميل', en: 'Perfumes and cosmetics' },
    sellsByWeight: false,
    tracksBatches: true,
    tracksSerials: false,
    hasVariants: true,
    hasTables: false,
    sellsServices: false,
    sellsOnCredit: false,
    hasFuelMeters: false,
    hasOrderStages: false,
  },
  gifts: {
    label: { ar: 'هدايا', en: 'Gifts' },
    sellsByWeight: false,
    tracksBatches: false,
    tracksSerials: false,
    hasVariants: false,
    hasTables: false,
    sellsServices: false,
    sellsOnCredit: false,
    hasFuelMeters: false,
    hasOrderStages: false,
  },
  stationery: {
    label: { ar: 'مكتبة وأدوات مكتبية', en: 'Stationery' },
    sellsByWeight: false,
    tracksBatches: false,
    tracksSerials: false,
    hasVariants: false,
    hasTables: false,
    sellsServices: false,
    sellsOnCredit: false,
    hasFuelMeters: false,
    hasOrderStages: false,
  },
  hardware: {
    label: { ar: 'أدوات صحية ومواد بناء', en: 'Hardware' },
    sellsByWeight: true,
    tracksBatches: false,
    tracksSerials: false,
    hasVariants: true,
    hasTables: false,
    sellsServices: false,
    sellsOnCredit: false,
    hasFuelMeters: false,
    hasOrderStages: false,
  },
  bakery: {
    label: { ar: 'مخبز', en: 'Bakery' },
    sellsByWeight: true,
    tracksBatches: false,
    tracksSerials: false,
    hasVariants: false,
    hasTables: false,
    sellsServices: false,
    sellsOnCredit: false,
    hasFuelMeters: false,
    hasOrderStages: false,
  },
  bookstore: {
    label: { ar: 'مكتبة كتب', en: 'Bookstore' },
    sellsByWeight: false,
    tracksBatches: false,
    tracksSerials: false,
    hasVariants: false,
    hasTables: false,
    sellsServices: false,
    sellsOnCredit: false,
    hasFuelMeters: false,
    hasOrderStages: false,
  },
  restaurant: {
    label: { ar: 'مطعم أو كافيه', en: 'Restaurant or cafe' },
    sellsByWeight: false,
    tracksBatches: false,
    tracksSerials: false,
    hasVariants: false,
    hasTables: true,
    sellsServices: false,
    sellsOnCredit: false,
    hasFuelMeters: false,
    hasOrderStages: false,
  },
  wholesale: {
    label: { ar: 'تجارة جملة وتوزيع', en: 'Wholesale and distribution' },
    sellsByWeight: false,
    tracksBatches: false,
    tracksSerials: false,
    hasVariants: false,
    hasTables: false,
    sellsServices: false,
    sellsOnCredit: true,
    hasFuelMeters: false,
    hasOrderStages: false,
  },
  butcher: {
    label: { ar: 'جزارة', en: 'Butcher' },
    sellsByWeight: true,
    tracksBatches: true,
    tracksSerials: false,
    hasVariants: false,
    hasTables: false,
    sellsServices: false,
    sellsOnCredit: false,
    hasFuelMeters: false,
    hasOrderStages: false,
  },
  fuel: {
    label: { ar: 'محطة وقود', en: 'Fuel station' },
    sellsByWeight: true,
    tracksBatches: false,
    tracksSerials: false,
    hasVariants: false,
    hasTables: false,
    sellsServices: false,
    sellsOnCredit: false,
    hasFuelMeters: true,
    hasOrderStages: false,
  },
  laundry: {
    label: { ar: 'مغسلة', en: 'Laundry' },
    sellsByWeight: false,
    tracksBatches: false,
    tracksSerials: false,
    hasVariants: false,
    hasTables: false,
    sellsServices: true,
    sellsOnCredit: false,
    hasFuelMeters: false,
    hasOrderStages: true,
  },
  workshop: {
    label: { ar: 'ورشة صيانة وخدمات', en: 'Workshop and services' },
    sellsByWeight: false,
    tracksBatches: false,
    tracksSerials: false,
    hasVariants: false,
    hasTables: false,
    sellsServices: true,
    sellsOnCredit: false,
    hasFuelMeters: false,
    hasOrderStages: true,
  },
};

/** What a shop of this trade needs. Every type has one; a missing one is a bug. */
export function businessTypeProfile(type: BusinessType): BusinessTypeProfile {
  return PROFILE[type];
}

/** Every type the product supports, in the order the master panel offers them. */
export const BUSINESS_TYPES = Object.keys(PROFILE) as BusinessType[];

/**
 * The permission codes this trade has no use for.
 *
 * A role is created for the client's trade, not for the product's whole catalog: a
 * grocery cashier is never handed batch management for stock that has no batches,
 * and a shop that does not sell on account is not given the credit capability. The
 * codes are withheld from every role of that tenant, which keeps the three roles
 * nested (Owner ⊇ Admin ⊇ Cashier) while making each tenant's roles describe its
 * own shop.
 *
 * Withholding is a provisioning decision, not an enforcement one: the permission
 * matrix still defines what a role may hold, and a capability a trade does grow
 * into later can be granted by the owner through a custom role.
 */
export function tradeWithheldPermissions(type: BusinessType): readonly string[] {
  const profile = businessTypeProfile(type);
  const withheld: string[] = [];

  // Batches and expiry: stock that is not tracked in batches cannot be managed in
  // them, and no till can override an expiry it never had.
  if (!profile.tracksBatches) {
    withheld.push('inventory.batch.manage', 'sales.expired_batch.override');
  }

  // Buying on account: a shop that does not sell on credit has no customer credit
  // to manage and no credit tender to take.
  if (!profile.sellsOnCredit) {
    withheld.push('customers.credit.manage', 'sales.tender.customer_credit');
  }

  // A printed or screen menu belongs to a shop with tables to serve it at.
  if (!profile.hasTables) {
    withheld.push('catalog.menu.publish');
  }

  return withheld;
}
