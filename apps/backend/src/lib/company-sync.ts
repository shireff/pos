/**
 * Publishing a change to the tenant's own row, so it reaches the shop's machine.
 *
 * The company document is the tenant's row: its settings, and — since the print
 * lane — the layout the shop prints with. The master panel writes it on the
 * server; a till reads its own copy of it. The two only agree if the write is
 * replicated, and replication is one call: `publishCompanyUpdate`.
 *
 * This module is that call plus the small decisions around it:
 *
 *  - **What counts as a change.** `changedCompanyFields` diffs the row before and
 *    after a write, so a caller publishes the fields it actually touched instead
 *    of the whole document. That keeps an event honest (a name change does not
 *    look like a layout change), and it means two people editing different
 *    settings of one client cannot overwrite each other's field.
 *  - **Nothing to say, nothing sent.** An empty field set publishes nothing: a
 *    sync event that changes nothing is a wake-up for every device for no reason.
 *
 * The field set is a list, not a type per setting. The next setting the platform
 * adds is a new entry in `COMPANY_SETTING_FIELDS` (or a field name passed by the
 * caller that owns it), and it replicates with no change here, no new event and no
 * new transport — the engine merges it per field like every other.
 *
 * `companies` is Class B: the field-level HLC merge in the sync classification's
 * default, which is what a settings row wants — a platform admin changing the
 * layout and an owner changing the shop's name are different fields and both
 * survive. It is deliberately not added to the classification table's HLC column
 * list: that list drives migration 005, which re-applies the *units* validator to
 * every collection on it, so adding a collection there would rewrite this
 * document's schema. The merge state travels in the event payload, which is where
 * the client reads it from.
 */
import { CompanyUpdated } from '@packages/domain-sync';
import { getDomainEventPublisher } from './domain-events';
import { getMongoDb } from './cloud-db';

/**
 * The settings fields of the company document: what the platform or the owner may
 * set on the tenant itself.
 *
 * `print_template` is not here because it has its own writer (the print lane's
 * store) and its own revision rule; it is published by that writer through the
 * same call.
 */
export const COMPANY_SETTING_FIELDS = [
  'name',
  'business_type',
  'default_currency',
  'default_language',
  'timezone',
  'eta_enabled',
  // Which payment methods the shop may offer. The platform sets it per client and
  // the till reads it from its own copy of this row, so it replicates with the
  // currency and the language.
  'enabled_tender_types',
] as const;

export type CompanySettingField = (typeof COMPANY_SETTING_FIELDS)[number];

/** A company document as either end holds it; only the read fields are needed. */
export type CompanyDocument = Readonly<Record<string, unknown>> | null | undefined;

function sameValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  // Dates and nested objects arrive from Mongo as instances, so compare what a
  // client would actually receive.
  try {
    return JSON.stringify(left) === JSON.stringify(right);
  } catch {
    return false;
  }
}

/**
 * The fields that differ between two reads of the row, with their new values.
 *
 * Pass `fields` to watch a specific set (a writer that owns one field passes that
 * one); the default is the settings fields.
 */
export function changedCompanyFields(
  before: CompanyDocument,
  after: CompanyDocument,
  fields: readonly string[] = COMPANY_SETTING_FIELDS,
): Record<string, unknown> {
  const changed: Record<string, unknown> = {};
  for (const field of fields) {
    const next = after?.[field];
    if (!sameValue(before?.[field], next)) changed[field] = next ?? null;
  }
  return changed;
}

export interface CompanyUpdateInput {
  readonly companyId: string;
  /** The changed fields, with their new values. Empty means nothing is published. */
  readonly fields: Readonly<Record<string, unknown>>;
  /** Who made the change, when the caller knows. */
  readonly changedByUserId?: string | null;
}

/**
 * Publishes one company-document change: to the sync outbox, which is what the
 * shop's machine receives, and to the in-process bus.
 *
 * Returns false when there was nothing to publish. A rejection is surfaced to the
 * caller rather than swallowed: a dropped event is a shop left on a stale row, and
 * the caller is the only one who can still tell the person who made the change.
 */
export async function publishCompanyUpdate(input: CompanyUpdateInput): Promise<boolean> {
  const fields = Object.entries(input.fields ?? {}).filter(([, value]) => value !== undefined);
  if (fields.length === 0) return false;

  const publisher = await getDomainEventPublisher();
  await publisher.publish(
    [
      new CompanyUpdated({
        companyId: input.companyId,
        fields: Object.fromEntries(fields),
        changedByUserId: input.changedByUserId ?? null,
      }),
    ],
    input.companyId,
  );
  return true;
}

/** The tenant row, typed with the string `_id` the product uses on both ends. */
type CompanyRow = Record<string, unknown> & { _id: string };

/**
 * Publishes the tenant's row as it stands, so a device that holds no row at all
 * can create one.
 *
 * A change event carries only the fields that changed, which is right for a device
 * that already has the row and useless to one that does not: `companies` requires
 * a name, a currency, a language and a timezone, so a print layout alone cannot
 * become a valid row. A snapshot is the other case — the current truth, sent
 * deliberately — and it is what a newly provisioned client syncs to first.
 *
 * It is not sent on every change: a snapshot stamped fresh would outrank an edit
 * another device made meanwhile, and a rename someone made offline must not lose
 * to a layout save.
 */
export async function publishCompanySnapshot(companyId: string): Promise<boolean> {
  const db = await getMongoDb();
  const row = await db.collection<CompanyRow>('companies').findOne({ _id: companyId });
  if (!row) return false;

  const fields: Record<string, unknown> = {};
  for (const field of COMPANY_SETTING_FIELDS) {
    if (row[field] !== undefined) fields[field] = row[field];
  }
  if (row.print_template !== undefined) fields.print_template = row.print_template;

  return publishCompanyUpdate({ companyId, fields });
}
