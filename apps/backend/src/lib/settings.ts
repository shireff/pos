import {
  SETTING_DEFINITIONS,
  findSettingDefinition,
  resolveSetting,
  type ResolvedSetting,
  type SettingDefinition,
  type SettingLayerValue,
  type SettingScope,
  type SettingValue as SettingValueType,
} from '@packages/domain-settings';
import { getMongoDb } from './cloud-db';
import {
  InvalidSettingValueError,
  SettingNotGrantedError,
  UnknownSettingError,
} from './errors';

/* eslint-disable @typescript-eslint/no-explicit-any */
interface SettingRow {
  _id: string;
  key: string;
  scope: SettingScope;
  company_id: string;
  branch_id: string | null;
  value: SettingValueType;
  updated_at: Date;
  updated_by: string;
  [key: string]: any;
}

/**
 * The storage half of the settings system.
 *
 * The rules — which settings exist, how deep each may be overridden, and what a
 * gated setting resolves to while the platform has not allowed it — belong to
 * `@packages/domain-settings` and are used from there, not re-implemented here.
 * This module only reads the layers out of `setting_values` and writes them
 * back, so a tenant route and the master panel cannot disagree about the
 * precedence.
 *
 * A gated setting is off for everyone until the platform allows it for that
 * tenant. The platform row is then a *permission*, never the value: allowing a
 * feature does not switch it on for every client.
 */
export class SettingsService {
  /** Every declared setting resolved for this company (and branch). */
  public async resolveAll(companyId: string, branchId: string | null): Promise<ResolvedSetting[]> {
    const rows = await this.load(companyId, branchId);
    return SETTING_DEFINITIONS.map((definition) =>
      resolveSetting(definition, this.layersFor(rows, definition.key, branchId)),
    );
  }

  public async resolveOne(
    companyId: string,
    branchId: string | null,
    key: string,
  ): Promise<ResolvedSetting> {
    const definition = this.definitionOrThrow(key);
    const rows = await this.load(companyId, branchId);
    return resolveSetting(definition, this.layersFor(rows, definition.key, branchId));
  }

  /** The value alone, for code that only needs to know whether it is on. */
  public async isEnabled(companyId: string, branchId: string | null, key: string): Promise<boolean> {
    return (await this.resolveOne(companyId, branchId, key)).value === true;
  }

  /** Whether the platform has allowed a gated feature for this client. */
  public async isGranted(companyId: string, key: string): Promise<boolean> {
    const definition = this.definitionOrThrow(key);
    if (!definition.platformGate) return true;
    const rows = await this.load(companyId, null);
    return rows.some((row) => row.key === key && row.scope === 'platform' && row.value === true);
  }

  /**
   * A tenant write: the owner (company layer) or a branch.
   *
   * Refused with SETTING_NOT_GRANTED_BY_PLATFORM when the setting is gated and
   * the platform has not allowed it — the value is valid, the grant is missing,
   * and storing it anyway would leave a control that appears to work.
   */
  public async setTenant(input: {
    companyId: string;
    branchId: string | null;
    key: string;
    value: unknown;
    actorId: string;
  }): Promise<ResolvedSetting> {
    const definition = this.definitionOrThrow(input.key);
    this.assertValid(definition, input.value);

    if (definition.platformGate && !(await this.isGranted(input.companyId, definition.key))) {
      throw new SettingNotGrantedError(definition.key);
    }

    const scope: SettingScope =
      input.branchId && definition.overridableTo === 'branch' ? 'branch' : 'company';

    await this.upsert({
      key: definition.key,
      scope,
      companyId: input.companyId,
      branchId: scope === 'branch' ? input.branchId : null,
      value: input.value as SettingValueType,
      updatedBy: input.actorId,
    });

    return this.resolveOne(input.companyId, input.branchId, definition.key);
  }

  /**
   * A platform write from the master panel.
   *
   * For a gated setting this grants or revokes the feature for this one client;
   * for the others it sets the value the platform wants. Either way it is the
   * highest layer and only this route writes it.
   */
  public async setPlatform(input: {
    companyId: string;
    key: string;
    value: unknown;
    adminId: string;
  }): Promise<ResolvedSetting> {
    const definition = this.definitionOrThrow(input.key);
    this.assertValid(definition, input.value);

    await this.upsert({
      key: definition.key,
      scope: 'platform',
      companyId: input.companyId,
      branchId: null,
      value: input.value as SettingValueType,
      updatedBy: input.adminId,
    });

    return this.resolveOne(input.companyId, null, definition.key);
  }

  private definitionOrThrow(key: string): SettingDefinition {
    const definition = findSettingDefinition(key);
    if (!definition) throw new UnknownSettingError(key);
    return definition;
  }

  private assertValid(definition: SettingDefinition, value: unknown): void {
    const expected = definition.type;
    const ok =
      (expected === 'boolean' && typeof value === 'boolean') ||
      (expected === 'string' && typeof value === 'string') ||
      (expected === 'number' && typeof value === 'number' && Number.isFinite(value));
    if (!ok) {
      throw new InvalidSettingValueError(`${definition.key} must be a ${expected}`);
    }
  }

  /** The layers for one key, in the order the resolver expects. */
  private layersFor(
    rows: readonly SettingRow[],
    key: string,
    branchId: string | null,
  ): SettingLayerValue[] {
    const layers: SettingLayerValue[] = [];
    const platform = rows.find((row) => row.key === key && row.scope === 'platform');
    if (platform) layers.push({ scope: 'platform', value: platform.value });

    const company = rows.find((row) => row.key === key && row.scope === 'company');
    if (company) layers.push({ scope: 'company', value: company.value });

    if (branchId) {
      const branch = rows.find(
        (row) => row.key === key && row.scope === 'branch' && row.branch_id === branchId,
      );
      if (branch) layers.push({ scope: 'branch', value: branch.value });
    }
    return layers;
  }

  private async load(companyId: string, branchId: string | null): Promise<SettingRow[]> {
    const db = await getMongoDb();
    return db
      .collection<SettingRow>('setting_values')
      .find(
        branchId
          ? {
              company_id: companyId,
              $or: [
                { scope: { $in: ['platform', 'company'] } },
                { scope: 'branch', branch_id: branchId },
              ],
            }
          : { company_id: companyId, scope: { $in: ['platform', 'company'] } },
      )
      .toArray();
  }

  private async upsert(input: {
    key: string;
    scope: SettingScope;
    companyId: string;
    branchId: string | null;
    value: SettingValueType;
    updatedBy: string;
  }): Promise<void> {
    const db = await getMongoDb();
    const id = `${input.companyId}:${input.scope}:${input.branchId ?? '-'}:${input.key}`;
    await db.collection<SettingRow>('setting_values').updateOne(
      { _id: id },
      {
        $set: {
          key: input.key,
          scope: input.scope,
          company_id: input.companyId,
          branch_id: input.branchId,
          value: input.value,
          updated_at: new Date(),
          updated_by: input.updatedBy,
        },
      },
      { upsert: true },
    );
  }
}

export const settingsService = new SettingsService();
