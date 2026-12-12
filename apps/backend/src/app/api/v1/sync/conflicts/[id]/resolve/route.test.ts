/**
 * POST /api/v1/sync/conflicts/:id/resolve — the gate the route did not have.
 *
 * Resolving a conflict writes the winning value back into the replica, so it
 * changes a shop's stock and price values. The route used to run no gate at all
 * and to take the acting user from an `x-actor-id` header the caller sets. This
 * test drives the real handler and pins the three refusals plus the one success:
 * no credential, wrong permission, another company's conflict, and the actor
 * coming from the verified token rather than the header.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { HybridLogicalClock } from '@packages/shared-kernel';
import { SyncConflict } from '@packages/domain-sync';

const state = vi.hoisted(() => ({
  conflicts: [] as unknown[],
  saved: [] as unknown[],
  replicaWrites: [] as unknown[],
  audit: [] as Record<string, unknown>[],
}));

vi.mock('@packages/infrastructure-mongodb', () => ({
  getMongoDb: async () => ({}),
}));

vi.mock('@packages/infrastructure-sync', () => ({
  MongoConflictRepository: class {
    public async findById(id: string) {
      return (state.conflicts as { id: string }[]).find((c) => c.id === id) ?? null;
    }
    public async save(conflict: unknown) {
      state.saved.push(conflict);
    }
    public async findPending() {
      return state.conflicts;
    }
  },
  MongoReplicaStore: class {
    public async getFieldStates() {
      return {};
    }
    public async putFieldStates(_entityType: string, _entityId: string, value: unknown) {
      state.replicaWrites.push(value);
    }
  },
}));

vi.mock('../../../../../../../lib/audit-log', () => ({
  recordAuditEntry: async (_request: unknown, entry: Record<string, unknown>) => {
    state.audit.push(entry);
    return undefined;
  },
}));

import { POST } from './route';
import { authHeaders, tenantToken } from '../../../../../../../test-support/auth-token';

function conflictFor(companyId: string): SyncConflict {
  return SyncConflict.reconstitute({
    id: 'conflict-1',
    companyId,
    entityType: 'product',
    entityId: 'product-1',
    field: 'price',
    localValue: 100,
    remoteValue: 120,
    localHlc: new HybridLogicalClock(10, 0, 'A'),
    remoteHlc: new HybridLogicalClock(10, 0, 'B'),
    status: 'unresolved',
    auditTrail: [],
    createdAt: new Date().toISOString(),
  });
}

function request(body: unknown, headers: Record<string, string>): NextRequest {
  return new NextRequest('http://localhost/api/v1/sync/conflicts/conflict-1/resolve', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

const params = { params: Promise.resolve({ id: 'conflict-1' }) };

describe('POST /api/v1/sync/conflicts/:id/resolve', () => {
  beforeEach(() => {
    state.conflicts = [conflictFor('company-1')];
    state.saved = [];
    state.replicaWrites = [];
    state.audit = [];
  });

  it('refuses an anonymous caller with 401 instead of resolving', async () => {
    const response = await POST(request({ winner: 'local' }, { 'content-type': 'application/json' }), params);
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body.error.code).toBe('UNAUTHORIZED');
    expect(state.saved).toHaveLength(0);
    expect(state.replicaWrites).toHaveLength(0);
  });

  it('refuses a caller without sync.conflicts.resolve with 403', async () => {
    const response = await POST(
      request({ winner: 'local' }, authHeaders(['sales.create'])),
      params,
    );
    const body = await response.json();

    expect(response.status).toBe(403);
    expect(body.error.code).toBe('FORBIDDEN');
    expect(body.error.permissionCode).toBe('sync.conflicts.resolve');
    expect(state.saved).toHaveLength(0);
  });

  it("refuses another company's conflict with 404 and writes nothing", async () => {
    const response = await POST(
      request(
        { winner: 'remote' },
        {
          'content-type': 'application/json',
          authorization: `Bearer ${tenantToken(['sync.conflicts.resolve'], { companyId: 'company-2' })}`,
        },
      ),
      params,
    );

    expect(response.status).toBe(404);
    expect(state.saved).toHaveLength(0);
    expect(state.replicaWrites).toHaveLength(0);
  });

  it('resolves the company’s own conflict and records the token user as the actor', async () => {
    const response = await POST(
      request(
        { winner: 'remote' },
        {
          'content-type': 'application/json',
          authorization: `Bearer ${tenantToken(['sync.conflicts.resolve'], { userId: 'user-7' })}`,
          // The header the route used to trust. It must not reach the audit trail.
          'x-actor-id': 'someone-else',
        },
      ),
      params,
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.status).toBe('resolved_remote');
    expect(state.saved).toHaveLength(1);
    expect(state.replicaWrites).toHaveLength(1);

    const saved = state.saved[0] as SyncConflict;
    expect(saved.auditTrail[0].byUserId).toBe('user-7');
    expect(state.audit[0]).toMatchObject({ actionCode: 'sync.conflict_resolved' });
  });

  it('refuses a second resolution of the same conflict', async () => {
    const already = conflictFor('company-1');
    already.resolveLocal('user-1');
    state.conflicts = [already];

    const response = await POST(
      request({ winner: 'local' }, authHeaders(['sync.conflicts.resolve'])),
      params,
    );
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(state.saved).toHaveLength(0);
  });
});
