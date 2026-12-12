import { describe, it, expect } from 'vitest';
import { IncrementalBackupEngine, serializeSnapshot, deserializeSnapshot } from './incremental-backup';
import type { BackupDataSource } from './incremental-backup';
import { EJSON, Int32, Long, ObjectId } from 'bson';

function fakeSource(seq: number): BackupDataSource {
  return {
    listCompanyCollections: async () => ['products'],
    snapshot: async (companyId, _opts) => [
      {
        name: 'products',
        documents: [{ _id: `${companyId}-${seq}`, updated_at: new Date().toISOString() }],
      },
    ],
  };
}

describe('IncrementalBackupEngine', () => {
  it('first run (no lastBackupAt) is full', async () => {
    const engine = new IncrementalBackupEngine(fakeSource(1));
    const res = await engine.collect({ companyId: 'c1' });
    expect(res.type).toBe('full');
  });

  it('subsequent run (with lastBackupAt) is incremental', async () => {
    const engine = new IncrementalBackupEngine(fakeSource(2));
    const res = await engine.collect({ companyId: 'c1', lastBackupAt: new Date().toISOString() });
    expect(res.type).toBe('incremental');
  });

  it('round-trips snapshot serialization', () => {
    const cols = [{ name: 'a', documents: [{ x: 1 }] }];
    expect(EJSON.stringify(deserializeSnapshot(serializeSnapshot(cols)), { relaxed: false })).toBe(
      EJSON.stringify(cols, { relaxed: false }),
    );
  });

  it('keeps the BSON type of every value it writes', () => {
    const createdAt = new Date('2026-12-12T09:00:00.000Z');
    const _id = new ObjectId('0123456789abcdef01234567');
    const cols = [
      {
        name: 'orders',
        documents: [
          {
            _id,
            created_at: createdAt,
            line_count: new Int32(3),
            sequence: new Long(7),
            total: 145.5,
          },
        ],
      },
    ];

    const [restored] = deserializeSnapshot(serializeSnapshot(cols));
    const doc = restored!.documents[0]!;

    expect(doc.created_at).toBeInstanceOf(Date);
    expect((doc.created_at as Date).toISOString()).toBe(createdAt.toISOString());
    expect(doc._id).toBeInstanceOf(ObjectId);
    expect(doc.line_count).toBeInstanceOf(Int32);
    expect(doc.sequence).toBeInstanceOf(Long);
    expect((doc.sequence as Long).toNumber()).toBe(7);
    // Numbers come back as BSON values the driver writes back unchanged.
    expect(EJSON.stringify(doc.total, { relaxed: false })).toBe('{"$numberDouble":"145.5"}');
  });
});
