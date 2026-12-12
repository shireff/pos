/**
 * A product's variants travel with it in the API response.
 *
 * A price, a SKU and a barcode belong to the variant. The list used to return the
 * product alone, so a scanned code resolved to a product with no price and the
 * till added it at zero. The POS reads `variants` from this response, so this
 * test is the contract between the two.
 */
import { describe, expect, it } from 'vitest';
import { Product } from '@packages/domain-catalog';
import { serializeProduct } from './serialize';

function productWithVariant(): Product {
  const product = Product.create({
    companyId: 'company-1',
    categoryId: null,
    name: 'Espresso Beans',
    description: 'dark roast',
    imageUrl: null,
    baseUnitId: null,
    productType: 'simple',
    isBundle: false,
    isSerialized: false,
    requiresBatchTracking: false,
  });
  product.addVariant({
    sku: 'BEAN-500',
    barcode: '6221031234567',
    attributesJson: { weight: '500g' },
    pricePiasters: 4500,
    costPiasters: 3000,
  });
  return product;
}

describe('serializeProduct', () => {
  it('returns the variant with its barcode, SKU and price', () => {
    const serialized = serializeProduct(productWithVariant());

    expect(serialized.id).toBeTruthy();
    expect(serialized.variants).toHaveLength(1);
    expect(serialized.variants[0]).toMatchObject({
      sku: 'BEAN-500',
      barcode: '6221031234567',
      pricePiasters: 4500,
    });
  });

  it('leaves archived variants out', () => {
    const product = productWithVariant();
    product.variants[0].archive();

    expect(serializeProduct(product).variants).toEqual([]);
  });
});
