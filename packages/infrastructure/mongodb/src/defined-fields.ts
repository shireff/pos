/**
 * The fields of a write that actually carry a value.
 *
 * The collection validators type a field that may be absent as a concrete type:
 * `notes` is a string, `closed_at` is a date. Writing `null` into such a field is
 * not "no value", it is a value of the wrong type, so the whole document is
 * refused with "Document failed validation" — which is what stopped a purchase
 * order and a shift from being saved at all. A field with nothing to say is left
 * out of the update instead of being set to null.
 */
export function definedFields<T extends Record<string, unknown>>(fields: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === null || value === undefined) continue;
    out[key as keyof T] = value as T[keyof T];
  }
  return out;
}
