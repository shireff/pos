import {
  CLIENT_TENDER_TYPES_CHANGED_ACTION,
  PlatformAdminAction,
} from '@packages/domain-platform-admin';
import {
  enabledTendersFrom,
  normalizeTenderTypes,
  type TenderType,
} from '@packages/domain-sales';
import { getMongoDb } from '../../../../../../lib/cloud-db';
import { publishCompanyUpdate } from '../../../../../../lib/company-sync';
import { platformAdminActionRepository } from '../../../../../../lib/platform-admin-audit';

/**
 * Which payment methods a client may offer, and the write that changes it.
 *
 * The list lives on the company document, not on the licence: it is the shop's
 * own catalogue, and the till reads it from the copy of that row it keeps. So the
 * write is the company update path — one field, published as one sync event, the
 * same way the currency and the language reach a machine.
 *
 * A method here is only a method. Nothing in this file validates a payment,
 * calls a provider or asks for a transaction: a cashier picking one records how
 * the sale was paid and nothing more, which is what the owner asked for.
 */
export class InvalidTenderTypesError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'InvalidTenderTypesError';
  }
}

export class CompanyNotFoundError extends Error {
  public constructor(companyId: string) {
    super(`No company ${companyId}`);
    this.name = 'CompanyNotFoundError';
  }
}

interface CompanyRow {
  _id: string;
  enabled_tender_types?: unknown;
}

/** The methods a client may offer today, with the default applied. */
export async function readEnabledTenderTypes(companyId: string): Promise<TenderType[]> {
  const db = await getMongoDb();
  const row = await db.collection<CompanyRow>('companies').findOne({ _id: companyId });
  if (!row) throw new CompanyNotFoundError(companyId);
  return enabledTendersFrom(row);
}

export interface SetEnabledTenderTypesInput {
  readonly companyId: string;
  readonly adminId: string;
  readonly tenderTypes: unknown;
  readonly reason: string;
}

export interface SetEnabledTenderTypesResult {
  readonly tenderTypes: TenderType[];
  readonly before: TenderType[];
  readonly changed: boolean;
}

/**
 * Saves the list, publishes it to the client's machine, and records who did it.
 *
 * A request that changes nothing writes nothing: no sync event for every device
 * to apply, and no audit row that says an admin did something when they did not.
 * A list that cannot be stored as it stands — an unknown method, or none at all —
 * is refused before anything is written, because a shop with no payment method
 * cannot take money and would have no way back except this panel.
 */
export async function setEnabledTenderTypes(
  input: SetEnabledTenderTypesInput,
): Promise<SetEnabledTenderTypesResult> {
  const next = normalizeTenderTypes(input.tenderTypes);
  if (!next) {
    throw new InvalidTenderTypesError(
      'Choose at least one payment method, and only methods this till can record',
    );
  }

  const before = await readEnabledTenderTypes(input.companyId);
  const sameSet = before.length === next.length && before.every((tender, i) => tender === next[i]);
  if (sameSet) return { tenderTypes: next, before, changed: false };

  const db = await getMongoDb();
  await db
    .collection<CompanyRow>('companies')
    .updateOne(
      { _id: input.companyId },
      { $set: { enabled_tender_types: next, updated_at: new Date() } },
    );

  await publishCompanyUpdate({
    companyId: input.companyId,
    fields: { enabled_tender_types: next },
    changedByUserId: input.adminId,
  });

  await platformAdminActionRepository.record(
    PlatformAdminAction.record({
      platformAdminId: input.adminId,
      targetCompanyId: input.companyId,
      actionCode: CLIENT_TENDER_TYPES_CHANGED_ACTION,
      reason: input.reason,
      beforeJson: JSON.stringify(before),
      afterJson: JSON.stringify(next),
    }),
  );

  return { tenderTypes: next, before, changed: true };
}
