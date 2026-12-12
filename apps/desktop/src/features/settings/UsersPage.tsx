import React, { useEffect } from 'react';
import { useAppDispatch, useAppSelector } from '../../lib/store/hooks';
import { changeUserRole, fetchUsers } from '../../lib/store/usersSlice';

/**
 * The shop's users and what each of them is.
 *
 * The role is the product's own catalogue: Owner, Admin (the product calls it
 * Company Administrator — one role, and the same one as a head cashier), Cashier,
 * and anything the client has built. Changing it takes effect without recreating
 * the person.
 */
export function roleLabel(name: string): string {
  if (name === 'Company Administrator') return 'Admin (head cashier)';
  return name;
}

const ROLE_ORDER = ['Owner', 'Company Administrator', 'Cashier'];

export function sortRoles<T extends { name: string }>(roles: T[]): T[] {
  return [...roles].sort((a, b) => {
    const ai = ROLE_ORDER.indexOf(a.name);
    const bi = ROLE_ORDER.indexOf(b.name);
    if (ai === -1 && bi === -1) return a.name.localeCompare(b.name);
    if (ai === -1) return 1;
    if (bi === -1) return -1;
    return ai - bi;
  });
}

export function UsersPage(): React.ReactElement {
  const dispatch = useAppDispatch();
  const { users, roles, status, saving, error } = useAppSelector((state) => state.users);

  useEffect(() => {
    void dispatch(fetchUsers());
  }, [dispatch]);

  const orderedRoles = sortRoles(roles);

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Users</h1>
          <p className="page-subtitle">
            Who works here and what each of them may do. Admin and head cashier are the same role.
          </p>
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}
      {status === 'loading' && users.length === 0 && <p className="page-subtitle">Loading…</p>}

      <table className="table">
        <thead>
          <tr>
            <th>User</th>
            <th>Role</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {users.map((user) => (
            <tr key={user.id}>
              <td>
                <strong>{user.name}</strong>
                <div className="page-subtitle">{user.email}</div>
              </td>
              <td>
                <select
                  className="form-input"
                  value={user.roleIds[0] ?? ''}
                  disabled={saving}
                  onChange={(event) =>
                    void dispatch(changeUserRole({ userId: user.id, roleId: event.target.value }))
                  }
                >
                  {orderedRoles.map((role) => (
                    <option key={role.id} value={role.id}>
                      {roleLabel(role.name)}
                    </option>
                  ))}
                </select>
              </td>
              <td>{user.isActive ? 'Active' : 'Inactive'}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {users.length === 0 && status === 'succeeded' && (
        <p className="page-subtitle">No users yet.</p>
      )}
    </div>
  );
}
