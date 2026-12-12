/**
 * The facts about a shop that decide what its documents are.
 *
 * Both come from the tenant's own settings, written by the master when the
 * client is onboarded — never inferred from an address, a currency or whether an
 * integration happens to be configured. A shop's tax status is a fact about the
 * business the shop registered with the authority.
 */
import { getMongoDb } from '@packages/infrastructure-mongodb';
import type { TaxMarket } from '@packages/domain-tax';
import { settingsService } from './settings';

/**
 * The market whose tax rules apply: the country the shop is taxed in.
 *
 * `tenant.market` is the setting the master sets. A tenant that predates the
 * setting falls back to the country recorded on the company when it was
 * provisioned, and then to the product's default regime, Egypt (BR-TAX-002).
 */
export async function resolveCompanyMarket(companyId: string): Promise<TaxMarket> {
  const setting = await settingsService.resolveOne(companyId, null, 'tenant.market');
  const value = typeof setting.value === 'string' ? setting.value.trim().toUpperCase() : '';
  if (value === 'SA' || value === 'EG') return value;

  const db = await getMongoDb();
  const company = await db
    .collection<{ country_code?: string }>('companies')
    .findOne({ _id: companyId as unknown as never }, { projection: { country_code: 1 } });
  return company?.country_code === 'SA' ? 'SA' : 'EG';
}

/**
 * Whether the shop is registered for VAT, which is what makes its documents tax
 * invoices at all.
 *
 * A shop that is not registered cannot issue a standard tax invoice: there is no
 * registration number for the document to carry, and the paper would claim a
 * status the shop does not have.
 */
export async function resolveShopVatRegistered(companyId: string): Promise<boolean> {
  return settingsService.isEnabled(companyId, null, 'tax.vatRegistered');
}
