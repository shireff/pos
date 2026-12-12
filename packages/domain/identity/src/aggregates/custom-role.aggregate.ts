import { Identifier } from '@packages/shared-kernel';

/**
 * CustomRole is an Owner-defined role that sits under a system role ceiling.
 *
 * The rule it exists to enforce (BR-PER-006): a custom role can never hold a
 * permission its ceiling system role does not hold. Without a ceiling an Owner
 * could hand out a permission set broader than their own role allows, which is
 * privilege escalation by configuration. The ceiling is stored as the id of the
 * system role it derives from, and the enforcer checks against that role's
 * permission set rather than trusting anything the caller sends.
 */
export interface CustomRoleProps {
  id: string;
  companyId: string;
  name: string;
  ceilingSystemRoleId: string;
  permissions: string[];
  createdByOwnerId: string;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
}

export class CustomRole {
  public readonly id: string;
  public readonly companyId: string;
  private _name: string;
  public readonly ceilingSystemRoleId: string;
  private _permissions: string[];
  public readonly createdByOwnerId: string;
  private _isDeleted: boolean;
  public readonly createdAt: string;
  private _updatedAt: string;

  private constructor(props: CustomRoleProps) {
    this.id = props.id;
    this.companyId = props.companyId;
    this._name = props.name;
    this.ceilingSystemRoleId = props.ceilingSystemRoleId;
    this._permissions = [...props.permissions];
    this.createdByOwnerId = props.createdByOwnerId;
    this._isDeleted = props.isDeleted;
    this.createdAt = props.createdAt;
    this._updatedAt = props.updatedAt;
  }

  public static create(
    props: Omit<CustomRoleProps, 'id' | 'isDeleted' | 'createdAt' | 'updatedAt'>,
  ): CustomRole {
    if (!props.name.trim()) throw new Error('Custom role name is required');
    const now = new Date().toISOString();
    return new CustomRole({
      id: Identifier.generate(),
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
      ...props,
      permissions: [...new Set(props.permissions)],
    });
  }

  public static reconstitute(props: CustomRoleProps): CustomRole {
    return new CustomRole(props);
  }

  public get name(): string {
    return this._name;
  }

  public get permissions(): readonly string[] {
    return this._permissions;
  }

  public get isDeleted(): boolean {
    return this._isDeleted;
  }

  public get updatedAt(): string {
    return this._updatedAt;
  }

  public rename(name: string): void {
    if (!name.trim()) throw new Error('Custom role name is required');
    this._name = name;
    this._updatedAt = new Date().toISOString();
  }

  /**
   * Replaces the permission set. The caller must have run RoleCeilingEnforcer
   * first: this method stores what it is given, and the ceiling is an application
   * layer decision because it needs the ceiling role's permissions, which this
   * aggregate does not own.
   */
  public replacePermissions(permissions: readonly string[]): void {
    this._permissions = [...new Set(permissions)];
    this._updatedAt = new Date().toISOString();
  }

  /** Soft delete. EXECUTION_RULES §5: a hard delete is never allowed. */
  public archive(): void {
    this._isDeleted = true;
    this._updatedAt = new Date().toISOString();
  }

  /** Copies the role under a new id and name, keeping the ceiling and permissions. */
  public clone(newName: string, createdByOwnerId: string): CustomRole {
    return CustomRole.create({
      companyId: this.companyId,
      name: newName,
      ceilingSystemRoleId: this.ceilingSystemRoleId,
      permissions: [...this._permissions],
      createdByOwnerId,
    });
  }
}
