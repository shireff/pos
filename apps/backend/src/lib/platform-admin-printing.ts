/**
 * The printing section of the master panel, pending its shape.
 *
 * The print lane owns what a client's print settings are. Until it reports the
 * shape, this module deliberately describes **no fields**: guessing key names
 * here would put invented settings in front of the owner and, worse, invite the
 * console to write them.
 *
 * What is built and working is the shell: the section exists, it is
 * realm-gated like every other admin endpoint, it is reachable at a stable
 * path, and it renders whatever descriptors the print lane publishes. When the
 * lane reports, it fills `PRINT_SETTINGS_FIELDS` (and the store below) and the
 * route and UI follow without further change.
 *
 * Scope note to resolve with the print lane: Configuration_System.md §10
 * scopes printer settings to **Device** ("physical peripherals are attached to
 * a specific machine"), while the panel was asked for per-client printing.
 * A per-client section is therefore most likely a policy or default that
 * devices inherit, not the device's own assignment. That is the lane's call,
 * and it is why nothing is stored yet.
 */
export type PrintSettingFieldType = 'string' | 'boolean' | 'number' | 'enum';

export interface PrintSettingField {
  key: string;
  label: string;
  type: PrintSettingFieldType;
  /** For 'enum': the permitted values, exactly as the print lane names them. */
  values?: readonly string[];
  /** Rendered read-only when the value is owned by the device, not the client. */
  readOnly?: boolean;
}

export const PRINT_SETTINGS_STATUS = 'pending-print-lane' as const;

/** Empty on purpose. Filled from the print lane's reported shape. */
export const PRINT_SETTINGS_FIELDS: readonly PrintSettingField[] = [];

export interface PrintSettingsSection {
  status: typeof PRINT_SETTINGS_STATUS;
  /** Who owns the shape. The console does not invent it. */
  pendingSource: 'print-lane';
  fields: readonly PrintSettingField[];
  values: Record<string, unknown> | null;
}

export function printSettingsSection(): PrintSettingsSection {
  return {
    status: PRINT_SETTINGS_STATUS,
    pendingSource: 'print-lane',
    fields: PRINT_SETTINGS_FIELDS,
    values: null,
  };
}
