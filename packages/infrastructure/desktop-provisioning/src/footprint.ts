import { formatBytes } from './paths';
import type { ExpectedSchema } from './schema-manifest';

/**
 * How much disk the database needs before anything is installed.
 *
 * Every number below is derived, not picked: the instance baseline is a
 * measurement of this MongoDB release on an empty dbpath, document and index
 * sizes come from the schema manifest the migrations produce, and the document
 * counts come from the declared data profile. The installer prints the
 * breakdown, so a person can see why it asks for the space it asks for.
 */

/** Measured on mongod 7.0.14: an empty dbpath is 314,829,640 bytes (journal + WiredTiger metadata). */
export const MONGOD_EMPTY_INSTANCE_BYTES = 314_829_640;
/** Rounded up to the next 64 MiB so the baseline is a stable, honest ceiling. */
export const INSTANCE_BASELINE_BYTES = Math.ceil(MONGOD_EMPTY_INSTANCE_BYTES / (64 * 1024 * 1024)) * 64 * 1024 * 1024;

/** BSON document overhead: length prefix, type bytes and field name terminators. */
const DOCUMENT_OVERHEAD_BYTES = 64;
/** Rough cost of one stored field: its name plus a scalar value. */
const FIELD_BYTES = 24;
/** Used for a collection whose validator does not enumerate its fields. */
const UNKNOWN_DOCUMENT_BYTES = 256;
/** Index entry: record id, key values and B-tree slack. */
const INDEX_ENTRY_OVERHEAD_BYTES = 32;
const INDEX_KEY_FIELD_BYTES = 16;
/** B-trees are not packed full; this is the fill factor headroom. */
const INDEX_FILL_FACTOR = 1.4;
/** Free space kept for growth, compaction and a restore alongside the live data. */
const HEADROOM_RATIO = 0.25;

export interface DataProfile {
  readonly name: string;
  readonly description: string;
  /** Expected documents per collection after a typical first year. */
  readonly documentsPerCollection: Readonly<Record<string, number>>;
  /** Applied to a collection the profile does not name. */
  readonly defaultDocuments: number;
}

/**
 * One branch, one till, one year of trading. Chosen so the number the installer
 * demands covers a real shop's first year rather than a demo database.
 */
export const ONE_YEAR_SINGLE_BRANCH_PROFILE: DataProfile = {
  name: 'one-year-single-branch',
  description: 'One branch and one till trading for a year (about 120 sales a day).',
  documentsPerCollection: {
    orders: 43_800,
    order_lines: 131_400,
    payments: 43_800,
    stock_movement_events: 131_400,
    stock_items: 20_000,
    products: 5_000,
    customers: 15_000,
    audit_entries: 400_000,
    notifications: 100_000,
    sync_outbox: 50_000,
    sync_inbox: 50_000,
    applied_events_cache: 50_000,
    sales_shift_sessions: 730,
  },
  defaultDocuments: 1_000,
};

export interface FootprintBreakdown {
  readonly profile: string;
  readonly collections: number;
  readonly indexes: number;
  readonly documents: number;
  readonly instanceBaselineBytes: number;
  readonly documentBytes: number;
  readonly indexBytes: number;
  readonly headroomBytes: number;
  readonly requiredBytes: number;
  /** One line per component, for the installer message. */
  readonly explanation: string;
}

function documentBytesFor(fields: string[]): number {
  if (fields.length === 0) return UNKNOWN_DOCUMENT_BYTES;
  return DOCUMENT_OVERHEAD_BYTES + fields.length * FIELD_BYTES;
}

function indexBytesFor(indexKey: Record<string, number>, documents: number): number {
  const fields = Object.keys(indexKey).length || 1;
  const entry = INDEX_ENTRY_OVERHEAD_BYTES + fields * INDEX_KEY_FIELD_BYTES;
  return Math.ceil(entry * documents * INDEX_FILL_FACTOR);
}

export function estimateFootprint(
  schema: ExpectedSchema,
  profile: DataProfile = ONE_YEAR_SINGLE_BRANCH_PROFILE,
): FootprintBreakdown {
  let documentBytes = 0;
  let indexBytes = 0;
  let documents = 0;

  for (const collection of schema.collections) {
    const count = profile.documentsPerCollection[collection.name] ?? profile.defaultDocuments;
    documents += count;
    documentBytes += count * documentBytesFor(collection.fields);
    for (const index of collection.indexes) {
      indexBytes += indexBytesFor(index.key, count);
    }
  }

  const dataAndIndexes = INSTANCE_BASELINE_BYTES + documentBytes + indexBytes;
  const headroomBytes = Math.ceil(dataAndIndexes * HEADROOM_RATIO);
  const requiredBytes = dataAndIndexes + headroomBytes;

  return {
    profile: profile.name,
    collections: schema.totals.collections,
    indexes: schema.totals.indexes,
    documents,
    instanceBaselineBytes: INSTANCE_BASELINE_BYTES,
    documentBytes,
    indexBytes,
    headroomBytes,
    requiredBytes,
    explanation: [
      `database engine ${formatBytes(INSTANCE_BASELINE_BYTES)}`,
      `${documents.toLocaleString('en-US')} documents in ${schema.totals.collections} collections ${formatBytes(documentBytes)}`,
      `${schema.totals.indexes} indexes ${formatBytes(indexBytes)}`,
      `25% headroom ${formatBytes(headroomBytes)}`,
      `profile: ${profile.description}`,
    ].join(' + '),
  };
}
