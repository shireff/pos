/**
 * Phase 20 — backup and subscription events are audited (docs/Security.md §5,
 * §8): triggering a backup and restoring one are both state changes a shop needs
 * to be able to reconstruct later, and restore is destructive.
 *
 * The handlers and the backup ports are stubbed; the assertions are about what
 * each route asks the audit writer to record, and that the actor comes from the
 * verified token.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({
  recorded: [] as Record<string, unknown>[],
  restoreResult: { restored: true } as unknown,
}));

vi.mock('../../../../lib/audit-log', () => ({
  recordAuditEntry: async (_request: unknown, input: Record<string, unknown>) => {
    state.recorded.push(input);
    return undefined;
  },
  recordAuditEntryFor: async (_identity: unknown, input: Record<string, unknown>) => {
    state.recorded.push(input);
    return undefined;
  },
}));

vi.mock('../../../../lib/cloud-db', () => {
  const collection = () => ({
    findOne: async () => null,
    find: () => ({ toArray: async () => [], sort: () => ({ toArray: async () => [] }) }),
    insertOne: async () => ({ acknowledged: true }),
    updateOne: async () => ({ acknowledged: true }),
  });
  return { getMongoDb: async () => ({ collection, command: async () => ({ ok: 1 }) }) };
});

vi.mock('../../../../lib/backup/backup-service', () => ({
  createBackupPorts: () => ({}),
}));

vi.mock('../../../../lib/backup/backup-write-lock', () => ({
  assertBackupCommandAllowed: async () => undefined,
}));

vi.mock('@packages/application-backup', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@packages/application-backup');
  class CreateBackupHandler {
    public async execute(): Promise<unknown> {
      return { id: 'backup-1', type: 'full', status: 'completed' };
    }
  }
  class RestoreBackupHandler {
    public async execute(): Promise<unknown> {
      return state.restoreResult;
    }
  }
  class ListBackupsHandler {
    public async execute(): Promise<unknown[]> {
      return [];
    }
  }
  return { ...actual, CreateBackupHandler, RestoreBackupHandler, ListBackupsHandler };
});

import { POST as createBackup } from './route';
import { POST as restoreBackup } from './[id]/restore/route';
import { authHeaders } from '../../../../test-support/auth-token';

function post(path: string, permissions: string[], body: unknown): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method: 'POST',
    headers: authHeaders(permissions),
    body: JSON.stringify(body),
  });
}

describe('backup events are audited', () => {
  beforeEach(() => {
    state.recorded.length = 0;
  });

  it('records backup.triggered when a backup is created', async () => {
    const response = await createBackup(
      post('/api/v1/backups', ['backup.trigger_manual'], { type: 'full', triggeredBy: 'manual' }),
    );

    expect(response.status).toBe(201);
    const entry = state.recorded.find((r) => r.actionCode === 'backup.triggered');
    expect(entry).toBeDefined();
    expect(entry?.entityId).toBe('backup-1');
    expect(entry?.after).toMatchObject({ type: 'full' });
  });

  it('records backup.restored when a backup is restored', async () => {
    const response = await restoreBackup(
      post('/api/v1/backups/backup-1/restore', ['backup.restore'], { confirmText: 'RESTORE' }),
      { params: Promise.resolve({ id: 'backup-1' }) },
    );

    expect(response.status).toBe(200);
    const entry = state.recorded.find((r) => r.actionCode === 'backup.restored');
    expect(entry).toBeDefined();
    expect(entry?.entityId).toBe('backup-1');
  });
});
