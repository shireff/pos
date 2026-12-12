/**
 * The market whose tax rules apply to a tenant's documents.
 *
 * Read from the company record, where it was written when the tenant was
 * provisioned. It is deliberately not inferred from whether an integration is
 * switched on: a Saudi shop that has not configured ZATCA yet is still a Saudi
 * shop, and judging it by Egypt's rule would demand the wrong identifiers from
 * its customers.
 *
 * A company written before the field existed has no country; those follow the
 * product's default regime, Egypt (BR-TAX-002), and the migration that added the
 * field backfills the ones that were already issuing Saudi invoices.
 */
import { getMongoDb } from '@packages/infrastructure-mongodb';
import type { TaxMarket } from '@packages/domain-tax';

export async function resolveCompanyMarket(companyId: string): Promise<TaxMarket> {
  const db = await getMongoDb();
  const company = await db
    .collection<{ country_code?: string }>('companies')
    .findOne({ _id: companyId as unknown as never }, { projection: { country_code: 1 } });
  return company?.country_code === 'SA' ? 'SA' : 'EG';
}
