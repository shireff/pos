import type { Product } from '@packages/domain-catalog';

/**
 * A product as the API returns it, including its variants.
 *
 * Variants are not optional detail: a price, a SKU and a barcode all live on the
 * variant, not on the product. Without them the till had nothing to charge for a
 * scanned code, so it added the product at zero and the sale was wrong. The
 * fields are the ones the shells already read.
 */
export function serializeProduct(product: Product) {
  return {
    id: product.id,
    companyId: product.companyId,
    categoryId: product.categoryId,
    name: product.name,
    description: product.description,
    imageUrl: product.imageUrl,
    baseUnitId: product.baseUnitId,
    productType: product.productType,
    isBundle: product.isBundle,
    isSerialized: product.isSerialized,
    requiresBatchTracking: product.requiresBatchTracking,
    isDeleted: product.isDeleted,
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
    variants: product.variants
      .filter((variant) => !variant.isDeleted)
      .map((variant) => ({
        id: variant.id,
        sku: variant.sku,
        barcode: variant.barcode,
        pricePiasters: variant.pricePiasters,
        costPiasters: variant.costPiasters,
        attributesJson: variant.attributesJson,
      })),
  };
}
