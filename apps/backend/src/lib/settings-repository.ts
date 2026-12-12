/**
 * The settings store, behind the three layers the resolver knows about.
 *
 * One collection, `settings`, keyed by (scope, scope_id, key): the platform's
 * grant for a tenant, the tenant's own value, and a branch override live side by
 * side instead of in three tables that have to be kept in step. The gate is
 * applied by `resolveSetting`, so a route cannot read a tenant value that the
 * platform has not allowed.
 */
import {
  findSettingDefinition,
  resolveSetting,
  type SettingLayerValue,
  type SettingScope,
  type SettingValue,
} from '@packages/domain-settings';
import { getMongoDb } from '@packages/infrastructure-mongodb';

export interface ResolvedSettingView {
  key: string;
  value: SettingValue;
  source: SettingScope | 'default';
  blockedByPlatform: boolean;
  /** True when the platform has granted the feature to this tenant. */
  platformGranted: boolean;
}

export class MongoSettingsRepository {
  /** The three layers stored for one tenant, as the resolver wants them. */
  async layersFor(key: string, companyId: string, branchId?: string | null): Promise<SettingLayerValue[]> {
    const db = await getMongoDb();
    const rows = await db
      .collection<any>('settings')
      .find({
        key,
        $or: [
          { scope: 'platform', scope_id: companyId },
          { scope: 'company', scope_id: companyId },
          ...(branchId ? [{ scope: 'branch', scope_id: branchId }] : []),
        ],
      })
      .toArray();
    return rows.map((row) => ({ scope: row.scope as SettingScope, value: row.value as SettingValue }));
  }

  async read(
    key: string,
    companyId: string,
    branchId?: string | null,
  ): Promise<ResolvedSettingView> {
    const definition = findSettingDefinition(key);
    if (!definition) throw new Error(`Unknown setting: ${key}`);
    const layers = await this.layersFor(key, companyId, branchId ?? null);
    const resolved = resolveSetting(definition, layers);
    return {
      key,
      value: resolved.value,
      source: resolved.source,
      blockedByPlatform: resolved.blockedByPlatform,
      platformGranted:
        !definition.platformGate ||
        layers.some((layer) => layer.scope === 'platform' && layer.value === true),
    };
  }

  /** What the catalog use case needs: the resolved answer only. */
  async readSetting(key: string, companyId: string, branchId?: string | null) {
    const resolved = await this.read(key, companyId, branchId ?? null);
    return { value: resolved.value, source: resolved.source };
  }

  async write(input: {
    scope: SettingScope;
    scopeId: string;
    key: string;
    value: SettingValue;
    actorUserId?: string | null;
    actorPlatformAdminId?: string | null;
  }): Promise<void> {
    const definition = findSettingDefinition(input.key);
    if (!definition) throw new Error(`Unknown setting: ${input.key}`);
    if (definition.type === 'boolean' && typeof input.value !== 'boolean')
      throw new Error('This setting is a switch and takes true or false');
    if (input.scope === 'branch' && definition.overridableTo !== 'branch')
      throw new Error('This setting cannot be overridden per branch');

    const db = await getMongoDb();
    await db.collection<any>('settings').updateOne(
      { scope: input.scope, scope_id: input.scopeId, key: input.key },
      {
        $set: {
          value: input.value,
          updated_at: new Date(),
          ...(input.actorUserId ? { updated_by_user_id: input.actorUserId } : {}),
          ...(input.actorPlatformAdminId
            ? { updated_by_platform_admin_id: input.actorPlatformAdminId }
            : {}),
        },
        $setOnInsert: {
          _id: `${input.scope}:${input.scopeId}:${input.key}`,
        },
      },
      { upsert: true },
    );
  }
}
