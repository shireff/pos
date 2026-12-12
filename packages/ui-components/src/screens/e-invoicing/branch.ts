/**
 * Which branch this install is.
 *
 * The API's settings are per branch because the invoice counter chain is per
 * branch, and a till belongs to exactly one. The value is remembered on the
 * device, the same way the tenant slug is: it is a property of the install, not
 * of the person signed in. Shared, so the phone and the desktop answer the
 * question the same way.
 */
const STORAGE_KEY = 'smart_retail_os_branch_id';

export function storeBranchId(branchId: string): void {
  if (typeof window === 'undefined') return;
  const normalized = branchId.trim();
  if (normalized.length === 0) return;
  window.localStorage.setItem(STORAGE_KEY, normalized);
}

export function readStoredBranchId(): string {
  if (typeof window === 'undefined') return '';
  return window.localStorage.getItem(STORAGE_KEY)?.trim() ?? '';
}

export function clearBranchId(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(STORAGE_KEY);
}
