/**
 * Reads a declared setting for a tenant and branch (docs/Configuration_System.md).
 *
 * The resolution itself is the domain's: resolveSetting in @packages/domain-settings
 * decides what a platform gate, a company value and a branch override mean, and
 * this adapter only fetches the stored layers for one key. Re-implementing the
 * order here would be a second answer to the same question, and the two would
 * drift.
 *
 * One query, keyed on the key and on the scope ids that can apply, so a tenant can
 * never read another tenant's row: the company id comes from the caller, which
 * takes it from the verified token.
 */
import { findSettingDefinition, resolveSetting, type SettingLayerValue } from '@packages/domain-settings';
import type { SettingReader } from '@packages/application-catalog';
import { getMongoDb } from './cloud-db';

export class MongoSettingReader implements SettingReader {
  public async readSetting(
    key: string,
    companyId: string,
    branchId?: string | null,
  ): Promise<{ value: string | number | boolean; source: string }> {
    const definition = findSettingDefinition(key);
    if (!definition) throw new Error(`"${key}" is not a declared setting`);

    const db = await getMongoDb();
    const scopeIds = branchId ? [companyId, branchId] : [companyId];
    const rows = await db.collection<any>('settings').find({ key, scope_id: { $in: scopeIds } }).toArray();

    const layers: SettingLayerValue[] = rows.map((row) => ({ scope: row.scope, value: row.value }));

    // A stored value the definition does not accept is ignored rather than used:
    // a typo written straight into the collection must not steer the till.
    const accepted = layers.filter((layer) =>
      definition.values === undefined || typeof layer.value !== 'string'
        ? true
        : definition.values.includes(layer.value),
    );

    const resolved = resolveSetting(definition, accepted);
    return { value: resolved.value, source: resolved.source };
  }
}
