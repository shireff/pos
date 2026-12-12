import { Warehouse } from '@packages/domain-inventory';

/**
 * The warehouse as the API returns it.
 *
 * `Warehouse` keeps its state in private fields and exposes it through getters,
 * so handing the entity to `NextResponse.json` serialized `_name`, `_address`
 * and `_managerId` and no `name` at all. The desktop's transfer wizard renders
 * `w.name`, which meant every warehouse in both dropdowns was a blank line: the
 * screen offered a choice it could not name.
 */
export interface SerializedWarehouse {
  id: string;
  companyId: string;
  name: string;
  address: string | null;
  isDefault: boolean;
  isActive: boolean;
  managerId: string | null;
  isDeleted: boolean;
}

export function serializeWarehouse(warehouse: Warehouse): SerializedWarehouse {
  return {
    id: warehouse.id,
    companyId: warehouse.companyId,
    name: warehouse.name,
    address: warehouse.address,
    isDefault: warehouse.isDefault,
    isActive: warehouse.isActive,
    managerId: warehouse.managerId,
    isDeleted: warehouse.isDeleted,
  };
}
