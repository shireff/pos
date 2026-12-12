import { Result } from '@packages/shared-kernel';

/**
 * Thrown when a custom role would hold a permission its ceiling system role does
 * not hold. Configuration must not be able to escalate privileges.
 */
export class RoleCeilingViolationError extends Error {
  public readonly offendingPermissions: string[];
  public readonly ceilingSystemRoleId: string;

  public constructor(ceilingSystemRoleId: string, offendingPermissions: string[]) {
    super(
      `Role exceeds its ceiling "${ceilingSystemRoleId}": ${offendingPermissions.join(', ')}`,
    );
    this.name = 'RoleCeilingViolationError';
    this.ceilingSystemRoleId = ceilingSystemRoleId;
    this.offendingPermissions = offendingPermissions;
  }
}

/**
 * RoleCeilingEnforcer checks a requested permission set against the permission set
 * of the system role that acts as its ceiling (BR-PER-006).
 *
 * The ceiling permissions must be read from the system role definition on the
 * server, never from the request: a caller that supplies its own ceiling has
 * simply chosen its own limits. This class takes the ceiling set as an argument
 * precisely so the caller cannot get that wrong silently.
 *
 * Both methods are pure, so they are usable from a command handler and testable
 * without a database.
 */
export class RoleCeilingEnforcer {
  /**
   * Returns the permissions that exceed the ceiling, or an empty array when the
   * set is within it. Unknown permission codes are treated as exceeding: a code
   * that no role defines is a mistake, not a grant.
   */
  public static exceedingPermissions(
    requested: readonly string[],
    ceilingPermissions: readonly string[],
  ): string[] {
    const ceiling = new Set(ceilingPermissions);
    return [...new Set(requested)].filter((permission) => !ceiling.has(permission));
  }

  /** True when every requested permission is inside the ceiling. */
  public static isWithinCeiling(
    requested: readonly string[],
    ceilingPermissions: readonly string[],
  ): boolean {
    return RoleCeilingEnforcer.exceedingPermissions(requested, ceilingPermissions).length === 0;
  }

  /**
   * Result-returning check for use inside a command handler, where an expected
   * refusal should not be a thrown exception.
   */
  public static validate(
    requested: readonly string[],
    ceilingSystemRoleId: string,
    ceilingPermissions: readonly string[],
  ): Result<void, RoleCeilingViolationError> {
    const offending = RoleCeilingEnforcer.exceedingPermissions(requested, ceilingPermissions);
    if (offending.length > 0) {
      return Result.fail(new RoleCeilingViolationError(ceilingSystemRoleId, offending));
    }
    return Result.ok(undefined);
  }
}
