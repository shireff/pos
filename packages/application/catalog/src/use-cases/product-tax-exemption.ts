import { findEntry, TAX_MARKETS, type TaxMarket } from '@packages/domain-tax';
import { findSettingDefinition } from '@packages/domain-settings';
import type { Product } from '@packages/domain-catalog';
import type { ProductRepository, SettingReader, TaxExemptionAuditPort } from '../ports';

/**
 * The switch this whole feature hangs off. Declared in the settings registry, so
 * the screen, the API and this use case cannot disagree about its name or its
 * default.
 */
export const TAX_EXEMPTION_SETTING_KEY = 'tax.exemption.enabled';

async function assertExemptionEnabled(
  settings: SettingReader,
  companyId: string,
  branchId: string | null,
): Promise<void> {
  const definition = findSettingDefinition(TAX_EXEMPTION_SETTING_KEY);
  if (!definition) throw new Error('The tax-exemption setting is not declared');

  // The reader resolves the three layers itself, gate included, so this only
  // has to read the answer. Re-resolving here would need the raw layers and
  // would be a second implementation of the gate to keep in step.
  const resolved = await settings.readSetting(TAX_EXEMPTION_SETTING_KEY, companyId, branchId);
  if (definition.type !== 'boolean') throw new Error('The tax-exemption setting must be a boolean');
  if (resolved.value !== true) {
    throw new Error(
      'Tax exemption is not enabled for this business. The platform has to allow it and the owner has to turn it on before a product can be marked exempt.',
    );
  }
}

export interface SetProductTaxExemptionInput {
  companyId: string;
  productId: string;
  /** The tenant's own market. A code from another market is refused, not translated. */
  market: TaxMarket;
  /** Code of the schedule entry the shop chose. */
  entryCode: string;
  actorUserId: string;
  branchId?: string | null;
  /** Defaults to now: the exemption applies to what happens next. */
  effectiveFrom?: string;
}

/**
 * Marks one product exempt under one schedule entry.
 *
 * Three things are checked before anything is written, in this order: the
 * feature is on for this tenant, the entry exists in the tenant's own market,
 * and the product belongs to the tenant. The audit entry is written after the
 * product is saved, and it records the category as well as the actor, because
 * "who exempted it" without "under what" cannot be defended later.
 */
export class SetProductTaxExemptionUseCase {
  constructor(
    private readonly productRepository: ProductRepository,
    private readonly settings: SettingReader,
    private readonly audit: TaxExemptionAuditPort,
  ) {}

  public async execute(input: SetProductTaxExemptionInput): Promise<Product> {
    await assertExemptionEnabled(this.settings, input.companyId, input.branchId ?? null);

    const entry = findEntry(input.market, input.entryCode);
    if (!entry) {
      // A Saudi code in an Egyptian tenant is a mistake, not a translation: the
      // invoice would state a provision that does not govern the shop.
      throw new Error(
        `The exemption entry "${input.entryCode}" is not part of the ${TAX_MARKETS[input.market].nameEn} schedule`,
      );
    }

    const product = await this.productRepository.findById(input.productId, input.companyId);
    if (!product) throw new Error('Product not found');
    if (product.isDeleted) throw new Error('An archived product cannot be marked exempt');

    product.markTaxExempt({
      market: input.market,
      entryCode: entry.code,
      treatment: entry.treatment,
      setByUserId: input.actorUserId,
      effectiveFrom: input.effectiveFrom,
    });
    await this.productRepository.save(product);

    const exemption = product.taxExemption!;
    await this.audit.record({
      companyId: input.companyId,
      productId: product.id,
      action: 'tax_exemption_set',
      actorUserId: input.actorUserId,
      market: exemption.market,
      entryCode: exemption.entryCode,
      treatment: exemption.treatment,
      effectiveFrom: exemption.effectiveFrom,
      at: exemption.setAt,
    });

    return product;
  }
}

export interface ClearProductTaxExemptionInput {
  companyId: string;
  productId: string;
  actorUserId: string;
}

/**
 * Takes the exemption off a product.
 *
 * Only the product's own record changes. Every sale already recorded keeps the
 * treatment and the provision it recorded, because rewriting an issued invoice
 * breaks the shop's own reconciliation.
 */
export class ClearProductTaxExemptionUseCase {
  constructor(
    private readonly productRepository: ProductRepository,
    private readonly audit: TaxExemptionAuditPort,
  ) {}

  public async execute(input: ClearProductTaxExemptionInput): Promise<Product> {
    const product = await this.productRepository.findById(input.productId, input.companyId);
    if (!product) throw new Error('Product not found');

    const previous = product.taxExemption;
    product.clearTaxExemption();
    await this.productRepository.save(product);

    await this.audit.record({
      companyId: input.companyId,
      productId: product.id,
      action: 'tax_exemption_cleared',
      actorUserId: input.actorUserId,
      market: previous?.market ?? null,
      entryCode: previous?.entryCode ?? null,
      treatment: previous?.treatment ?? null,
      effectiveFrom: null,
      at: new Date().toISOString(),
    });

    return product;
  }
}
