/**
 * Synthetic but realistic retail data for the Phase 19 benchmarks.
 *
 * Everything is produced from a seeded PRNG so a run is reproducible: the same
 * seed yields the same catalog, the same baskets and the same order history.
 */

/** Mulberry32 — small, fast, deterministic PRNG. */
export function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface CatalogEntry {
  productId: string;
  variantId: string;
  barcode: string;
  name: string;
  /** Integer piasters, matching the storage rule for money in this codebase. */
  unitPricePiasters: number;
  costPiasters: number;
}

/** Product families a small Egyptian grocery or convenience store actually sells. */
const PRODUCT_FAMILIES: readonly string[] = [
  'Bottled water 600ml',
  'Bottled water 1.5L',
  'Sparkling water 1L',
  'UHT milk 1L',
  'Yogurt 170g',
  'White cheese 500g',
  'Black tea 100 bags',
  'Instant coffee 200g',
  'Sugar 1kg',
  'Rice 1kg',
  'Pasta 400g',
  'Sunflower oil 1L',
  'Tomato paste 400g',
  'Tuna 140g',
  'Biscuits 90g',
  'Chocolate bar 40g',
  'Chips 60g',
  'Shampoo 400ml',
  'Soap bar 120g',
  'Toothpaste 100ml',
  'Laundry detergent 1kg',
  'AA batteries 4-pack',
  'Notebook A5',
  'Ballpoint pen',
];

/**
 * Builds a 13-digit EAN barcode with a valid check digit, so barcode lookups in
 * the harness exercise the same shape of key a scanner produces.
 */
function ean13(sequence: number): string {
  const body = `200${String(sequence).padStart(9, '0')}`;
  let sum = 0;
  for (let index = 0; index < body.length; index += 1) {
    const digit = Number(body[index]);
    sum += index % 2 === 0 ? digit : digit * 3;
  }
  const checkDigit = (10 - (sum % 10)) % 10;
  return `${body}${checkDigit}`;
}

export function buildCatalog(size: number, random: () => number): CatalogEntry[] {
  if (!Number.isInteger(size) || size <= 0) {
    throw new Error(`catalog size must be a positive integer, received ${size}`);
  }
  const catalog: CatalogEntry[] = [];
  for (let index = 0; index < size; index += 1) {
    const family = PRODUCT_FAMILIES[index % PRODUCT_FAMILIES.length];
    const sequence = index + 1;
    const pricePiasters = 500 + Math.floor(random() * 200) * 100; // 5.00 - 205.00 EGP
    const marginPiasters = Math.round(pricePiasters * (0.12 + random() * 0.1));
    catalog.push({
      productId: `prod-${String(sequence).padStart(6, '0')}`,
      variantId: `variant-${String(sequence).padStart(6, '0')}`,
      barcode: ean13(sequence),
      name: `${family} #${sequence}`,
      unitPricePiasters: pricePiasters,
      costPiasters: pricePiasters - marginPiasters,
    });
  }
  return catalog;
}

export interface BasketLine {
  productId: string;
  variantId: string;
  quantity: number;
  unitPricePiasters: number;
}

/** Smallest and largest number of lines a till basket is allowed to contain. */
export const BASKET_MIN_LINES = 1;
export const BASKET_MAX_LINES = 8;

/**
 * One customer basket: 1-8 distinct products, each with a 1-3 unit quantity,
 * weighted towards the short baskets a grocery till actually sees.
 */
export function buildBasket(catalog: readonly CatalogEntry[], random: () => number): BasketLine[] {
  if (catalog.length === 0) {
    throw new Error('buildBasket() needs a non-empty catalog');
  }
  const roll = random();
  const lineCount =
    roll < 0.25 ? 1 : roll < 0.55 ? 2 : roll < 0.75 ? 3 : roll < 0.88 ? 4 : 5 + Math.floor(random() * 4);
  const lineTotal = Math.min(lineCount, Math.min(BASKET_MAX_LINES, catalog.length));

  const lines: BasketLine[] = [];
  const used = new Set<string>();
  while (lines.length < lineTotal) {
    const entry = catalog[Math.floor(random() * catalog.length)];
    if (used.has(entry.productId)) continue;
    used.add(entry.productId);
    const quantityRoll = random();
    const quantity = quantityRoll < 0.7 ? 1 : quantityRoll < 0.93 ? 2 : 3;
    lines.push({
      productId: entry.productId,
      variantId: entry.variantId,
      quantity,
      unitPricePiasters: entry.unitPricePiasters,
    });
  }
  return lines;
}
