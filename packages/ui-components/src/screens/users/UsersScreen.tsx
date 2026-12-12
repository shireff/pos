import { useEffect, useState } from 'react';
import { useSharedDispatch, useSharedSelector } from '../../store/hooks';
import { changeUserRole, createUser, fetchUsers } from '../../store/usersSlice';
import { roleLabel, sortRoles } from './roles';

/**
 * Who works here, and what each of them is.
 *
 * The role is chosen from the product's catalogue, never typed: Owner, Admin
 * (Company Administrator, which is also the head cashier), Cashier, plus any
 * role the client built. A user cannot be created without one, and changing it
 * changes what they may do without recreating the person.
 */
export function UsersScreen(): React.ReactElement {
  const dispatch = useSharedDispatch();
  const { users, roles, status, saving, error } = useSharedSelector((state) => state.users);

  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [roleId, setRoleId] = useState('');

  useEffect(() => {
    void dispatch(fetchUsers());
  }, [dispatch]);

  const orderedRoles = sortRoles(roles);

  async function submitNewUser(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (!roleId) return;
    const result = await dispatch(createUser({ name, email, password, roleId }));
    if (createUser.fulfilled.match(result)) {
      setAdding(false);
      setName('');
      setEmail('');
      setPassword('');
      setRoleId('');
      void dispatch(fetchUsers());
    }
  }

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Users</h1>
          <p className="page-subtitle">
            Who works here and what each of them may do. Admin and head cashier are the same role.
          </p>
        </div>
        {!adding && (
          <button type="button" className="btn btn-secondary" onClick={() => setAdding(true)}>
            Add user
          </button>
        )}
      </div>

      {error && <div className="error-banner">{error}</div>}

      {adding && (
        <form className="card" onSubmit={(event) => void submitNewUser(event)}>
          <h3 className="card-title">New user</h3>
          <div className="user-form">
            <label>
              <span className="page-subtitle">Name</span>
              <input
                className="form-input"
                value={name}
                onChange={(event) => setName(event.target.value)}
                required
              />
            </label>
            <label>
              <span className="page-subtitle">Email</span>
              <input
                className="form-input"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </label>
            <label>
              <span className="page-subtitle">Password</span>
              <input
                className="form-input"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                minLength={8}
                required
              />
            </label>
            <label>
              <span className="page-subtitle">Role</span>
              <select
                className="form-input"
                value={roleId}
                onChange={(event) => setRoleId(event.target.value)}
                required
              >
                <option value="" disabled>
                  Choose a role
                </option>
                {orderedRoles.map((role) => (
                  <option key={role.id} value={role.id}>
                    {roleLabel(role.name)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div style={{ display: 'flex', gap: 'var(--space-2)', marginBlockStart: 'var(--space-3)' }}>
            <button type="submit" className="btn btn-primary" disabled={saving || !roleId}>
              Create user
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setAdding(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}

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
                  aria-label={`Role for ${user.name}`}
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
