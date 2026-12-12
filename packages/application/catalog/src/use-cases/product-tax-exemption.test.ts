import { describe, expect, it, vi } from 'vitest';
import { Product } from '@packages/domain-catalog';
import type { ProductRepository, SettingReader, TaxExemptionAuditPort } from '../ports';
import {
  ClearProductTaxExemptionUseCase,
  SetProductTaxExemptionUseCase,
  TAX_EXEMPTION_SETTING_KEY,
} from './product-tax-exemption';

function makeProduct(): Product {
  return Product.create({
    companyId: 'c1',
    categoryId: null,
    name: 'بوتاجاز 12.5 كجم',
    description: '',
    baseUnitId: null,
    productType: 'simple',
    isBundle: false,
    isSerialized: false,
    requiresBatchTracking: false,
  });
}

function harness(settingsEnabled: boolean, initial?: Product) {
  const product = initial ?? makeProduct();
  const saved: Product[] = [];
  const audits: unknown[] = [];
  const productRepo = {
    findById: async (id: string) => (product.id === id ? product : null),
    save: async (p: Product) => {
      saved.push(p);
    },
  } as unknown as ProductRepository;
  const settings: SettingReader = {
    readSetting: vi.fn(async (key: string) => ({
      value: key === TAX_EXEMPTION_SETTING_KEY ? settingsEnabled : false,
      source: 'company',
    })),
  };
  const audit: TaxExemptionAuditPort = {
    record: async (entry) => {
      audits.push(entry);
    },
  };
  return { product, saved, audits, productRepo, settings, audit };
}

describe('marking a product exempt', () => {
  it('refuses while the switch is off for the tenant', async () => {
    const h = harness(false);
    const useCase = new SetProductTaxExemptionUseCase(h.productRepo, h.settings, h.audit);

    await expect(
      useCase.execute({
        companyId: 'c1',
        productId: h.product.id,
        market: 'EG',
        entryCode: 'eg-exempt-19',
        actorUserId: 'u1',
      }),
    ).rejects.toThrow(/not enabled/i);

    expect(h.product.taxExemption).toBeNull();
    expect(h.saved).toHaveLength(0);
    expect(h.audits).toHaveLength(0);
  });

  it('records the entry, the treatment and the actor when the switch is on', async () => {
    const h = harness(true);
    const useCase = new SetProductTaxExemptionUseCase(h.productRepo, h.settings, h.audit);

    const product = await useCase.execute({
      companyId: 'c1',
      productId: h.product.id,
      market: 'EG',
      entryCode: 'eg-exempt-19',
      actorUserId: 'u1',
      effectiveFrom: '2026-12-12T09:00:00.000Z',
    });

    expect(product.taxExemption).toMatchObject({
      market: 'EG',
      entryCode: 'eg-exempt-19',
      treatment: 'exempt',
      effectiveFrom: '2026-12-12T09:00:00.000Z',
      setByUserId: 'u1',
    });
    expect(h.audits[0]).toMatchObject({
      action: 'tax_exemption_set',
      entryCode: 'eg-exempt-19',
      treatment: 'exempt',
      actorUserId: 'u1',
    });
  });

  it('refuses a Saudi entry in an Egyptian tenant', async () => {
    const h = harness(true);
    const useCase = new SetProductTaxExemptionUseCase(h.productRepo, h.settings, h.audit);

    await expect(
      useCase.execute({
        companyId: 'c1',
        productId: h.product.id,
        market: 'EG',
        entryCode: 'sa-zero-medicines',
        actorUserId: 'u1',
      }),
    ).rejects.toThrow(/not part of the Egypt schedule/);

    expect(h.saved).toHaveLength(0);
  });

  it('keeps the Saudi zero-rated treatment instead of flattening it to exempt', async () => {
    const h = harness(true);
    const useCase = new SetProductTaxExemptionUseCase(h.productRepo, h.settings, h.audit);

    const product = await useCase.execute({
      companyId: 'c1',
      productId: h.product.id,
      market: 'SA',
      entryCode: 'sa-zero-medicines',
      actorUserId: 'u1',
    });

    expect(product.taxExemption?.treatment).toBe('zero_rated');
    expect(h.audits[0]).toMatchObject({ market: 'SA', treatment: 'zero_rated' });
  });

  it('audits the cleared category when the exemption is taken off', async () => {
    const h = harness(true);
    const set = new SetProductTaxExemptionUseCase(h.productRepo, h.settings, h.audit);
    const product = await set.execute({
      companyId: 'c1',
      productId: h.product.id,
      market: 'EG',
      entryCode: 'eg-exempt-19',
      actorUserId: 'u1',
    });

    const clear = new ClearProductTaxExemptionUseCase(h.productRepo, h.audit);
    const cleared = await clear.execute({
      companyId: 'c1',
      productId: product.id,
      actorUserId: 'u2',
    });

    expect(cleared.taxExemption).toBeNull();
    expect(h.audits[1]).toMatchObject({
      action: 'tax_exemption_cleared',
      entryCode: 'eg-exempt-19',
      actorUserId: 'u2',
    });
  });
});

describe('the product record itself', () => {
  it('refuses a half-set exemption', () => {
    const product = makeProduct();
    expect(() =>
      product.markTaxExempt({
        market: 'EG',
        entryCode: '   ',
        treatment: 'exempt',
        setByUserId: 'u1',
      }),
    ).toThrow(/needs a schedule entry/);
  });

  it('refuses an unparseable effective date', () => {
    const product = makeProduct();
    expect(() =>
      product.markTaxExempt({
        market: 'EG',
        entryCode: 'eg-exempt-19',
        treatment: 'exempt',
        setByUserId: 'u1',
        effectiveFrom: 'next tuesday',
      }),
    ).toThrow(/ISO instant/);
  });
});
