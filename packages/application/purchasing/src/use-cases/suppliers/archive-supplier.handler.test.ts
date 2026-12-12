import { describe, it, expect, vi } from 'vitest';
import { Supplier, SupplierIsSystemError, SupplierNotFoundError } from '@packages/domain-purchasing';
import { SupplierRepository, SupplierUsage } from '../../ports';
import { ArchiveSupplierCommand } from './archive-supplier.command';
import { BulkArchiveSuppliersCommand } from './bulk-archive-suppliers.command';
import { RestoreSupplierCommand } from './restore-supplier.command';

function repository(seed: Supplier[]): SupplierRepository & { removed: string[] } {
  const removed: string[] = [];
  return {
    removed,
    findById: async (id: string, companyId: string) =>
      seed.find((s) => s.id === id && s.companyId === companyId) ?? null,
    findByCompany: async () => seed,
    findByPhone: async () => null,
    findCash: async (companyId: string) => seed.find((s) => s.isCash && s.companyId === companyId) ?? null,
    save: async () => undefined,
    remove: async (id: string) => {
      removed.push(id);
    },
  };
}

function usage(isUsed: boolean): { usage: (id: string, companyId: string) => Promise<SupplierUsage> } {
  return { usage: async () => ({ documents: isUsed ? 3 : 0, isUsed }) };
}

const companyId = 'company-1';

const supplier = (phone: string) =>
  Supplier.create({ companyId, name: { ar: 'مورد', en: 'Vendor' }, phone });

describe('ArchiveSupplierCommand', () => {
  it('removes a supplier nothing refers to', async () => {
    const target = supplier('+201000000001');
    const repo = repository([target]);
    const command = new ArchiveSupplierCommand(repo, usage(false));

    const result = await command.execute({ supplierId: target.id, companyId });

    expect(result.outcome).toBe('deleted');
    expect(result.supplier).toBeNull();
    expect(repo.removed).toEqual([target.id]);
  });

  it('archives a supplier a purchase names, and keeps it readable', async () => {
    const target = supplier('+201000000002');
    const repo = repository([target]);
    const saved: Supplier[] = [];
    repo.save = async (s: Supplier) => {
      saved.push(s);
    };
    const command = new ArchiveSupplierCommand(repo, usage(true));

    const result = await command.execute({ supplierId: target.id, companyId });

    expect(result.outcome).toBe('archived');
    expect(result.supplier?.isArchived).toBe(true);
    expect(result.supplier?.isActive).toBe(false);
    expect(result.supplier?.id).toBe(target.id);
    expect(repo.removed).toEqual([]);
    expect(saved).toHaveLength(1);
  });

  it('refuses to delete the cash supplier before it looks at usage', async () => {
    const cash = Supplier.createCash({ companyId });
    const repo = repository([cash]);
    const usagePort = { usage: vi.fn(async () => ({ documents: 0, isUsed: false })) };
    const command = new ArchiveSupplierCommand(repo, usagePort);

    await expect(command.execute({ supplierId: cash.id, companyId })).rejects.toThrow(
      SupplierIsSystemError,
    );
    expect(usagePort.usage).not.toHaveBeenCalled();
    expect(repo.removed).toEqual([]);
  });

  it('answers a missing supplier with a not-found error, not a delete', async () => {
    const repo = repository([]);
    const command = new ArchiveSupplierCommand(repo, usage(false));

    await expect(command.execute({ supplierId: 'missing', companyId })).rejects.toThrow(
      SupplierNotFoundError,
    );
    expect(repo.removed).toEqual([]);
  });
});

describe('BulkArchiveSuppliersCommand', () => {
  it('refuses the cash supplier inside a list and still handles the rest', async () => {
    const cash = Supplier.createCash({ companyId });
    const vendor = supplier('+201000000003');
    const repo = repository([cash, vendor]);
    const command = new BulkArchiveSuppliersCommand(repo, usage(false));

    const results = await command.execute({
      companyId,
      supplierIds: [cash.id, vendor.id, 'missing'],
    });

    expect(results).toEqual([
      { supplierId: cash.id, outcome: 'refused', code: 'SUPPLIER_IS_SYSTEM' },
      { supplierId: vendor.id, outcome: 'deleted' },
      { supplierId: 'missing', outcome: 'not_found', code: 'SUPPLIER_NOT_FOUND' },
    ]);
    expect(repo.removed).toEqual([vendor.id]);
  });
});

describe('RestoreSupplierCommand', () => {
  it('puts an archived supplier back in the list', async () => {
    const target = supplier('+201000000004');
    target.archive();
    const repo = repository([target]);
    const command = new RestoreSupplierCommand(repo);

    const restored = await command.execute({ supplierId: target.id, companyId });

    expect(restored.isArchived).toBe(false);
    expect(restored.isSelectable).toBe(true);
  });
});
