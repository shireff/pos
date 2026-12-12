/**
 * How a role is named to the person reading the screen.
 *
 * "Company Administrator" is the product's system role for the admin of a shop,
 * and it is also what a shop calls a head cashier. One role, one permission set,
 * so the screen says both rather than inventing a second role.
 */
export function roleLabel(name: string): string {
  if (name === 'Company Administrator') return 'Admin (head cashier)';
  return name;
}

/** Owner, then the admin, then the till, then whatever the client added. */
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
