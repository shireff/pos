import { MongoClient } from 'mongodb';
import { getMongoUri } from '../lib/cloud-db';

/**
 * Route-level tests in this app exercise the real MongoDB repositories, so they
 * need a reachable database seeded with the demo company. When none is reachable
 * (fresh checkout, CI without a service container, no network) they skip instead
 * of hanging until the driver's 30s server-selection timeout and failing the suite.
 */
const PROBE_TIMEOUT_MS = 750;

let probeResult: Promise<boolean> | undefined;

export function isDatabaseReachable(): Promise<boolean> {
  probeResult ??= probe();
  return probeResult;
}

async function probe(): Promise<boolean> {
  const client = new MongoClient(getMongoUri(), {
    serverSelectionTimeoutMS: PROBE_TIMEOUT_MS,
    connectTimeoutMS: PROBE_TIMEOUT_MS,
  });
  try {
    await client.connect();
    await client.db().command({ ping: 1 });
    return true;
  } catch {
    return false;
  } finally {
    await client.close().catch(() => undefined);
  }
}

/** Skips the running test when no database is reachable. */
export async function skipWithoutDatabase(ctx: { skip: () => void }): Promise<void> {
  if (!(await isDatabaseReachable())) {
    ctx.skip();
  }
}
