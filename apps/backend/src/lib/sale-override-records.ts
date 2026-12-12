import { Identifier } from '@packages/shared-kernel';
import { getMongoDb } from './cloud-db';

/* eslint-disable @typescript-eslint/no-explicit-any */
interface OverrideRow {
  _id: string;
  company_id: string;
  branch_id: string | null;
  order_id: string | null;
  line_id: string | null;
  cashier_user_id: string;
  kind: 'price' | 'quantity';
  original_value: number;
  new_value: number;
  reason: string | null;
  device_id: string | null;
  occurred_at: Date;
  [key: string]: any;
}

export interface SaleOverrideRecord {
  id: string;
  companyId: string;
  branchId: string | null;
  orderId: string | null;
  lineId: string | null;
  cashierUserId: string;
  kind: 'price' | 'quantity';
  originalValue: number;
  newValue: number;
  reason: string | null;
  deviceId: string | null;
  occurredAt: string;
}

/**
 * The record of every price or quantity override a cashier made.
 *
 * Append-only, like the other audit collections in this codebase: a row may be
 * added and never rewritten or removed. That is what makes the override option
 * safe to switch on — when a day's takings do not match, this is the list of
 * who changed what, from what, to what, and when.
 *
 * The acting cashier comes from the verified tenant token, never from the
 * request body: an override record that names whoever the client chose to name
 * is not evidence of anything.
 */
export class MongoSaleOverrideRepository {
  public async append(record: Omit<SaleOverrideRecord, 'id' | 'occurredAt'>): Promise<SaleOverrideRecord> {
    const row: OverrideRow = {
      _id: Identifier.generate(),
      company_id: record.companyId,
      branch_id: record.branchId,
      order_id: record.orderId,
      line_id: record.lineId,
      cashier_user_id: record.cashierUserId,
      kind: record.kind,
      original_value: record.originalValue,
      new_value: record.newValue,
      reason: record.reason,
      device_id: record.deviceId,
      occurred_at: new Date(),
    };

    const db = await getMongoDb();
    await db.collection<OverrideRow>('sale_override_records').insertOne(row);

    return this.toRecord(row);
  }

  public async listForCompany(companyId: string, limit = 200): Promise<SaleOverrideRecord[]> {
    const db = await getMongoDb();
    const rows = await db
      .collection<OverrideRow>('sale_override_records')
      .find({ company_id: companyId })
      .sort({ occurred_at: -1 })
      .limit(limit)
      .toArray();
    return rows.map((row) => this.toRecord(row));
  }

  /** Rejected: an override record is a fact about a sale that already happened. */
  public async update(_id: string, _patch: Record<string, unknown>): Promise<void> {
    throw new Error('sale_override_records is append-only: UPDATE is not permitted');
  }

  /** Rejected: deleting one would erase the evidence it exists to keep. */
  public async delete(_id: string): Promise<void> {
    throw new Error('sale_override_records is append-only: DELETE is not permitted');
  }

  private toRecord(row: OverrideRow): SaleOverrideRecord {
    return {
      id: row._id,
      companyId: row.company_id,
      branchId: row.branch_id ?? null,
      orderId: row.order_id ?? null,
      lineId: row.line_id ?? null,
      cashierUserId: row.cashier_user_id,
      kind: row.kind,
      originalValue: row.original_value,
      newValue: row.new_value,
      reason: row.reason ?? null,
      deviceId: row.device_id ?? null,
      occurredAt:
        row.occurred_at instanceof Date ? row.occurred_at.toISOString() : String(row.occurred_at),
    };
  }
}

export const saleOverrideRepository = new MongoSaleOverrideRepository();
