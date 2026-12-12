import type { CompanyProfile } from '@packages/ui-components';

/**
 * The company row as this phone last read it.
 *
 * The shared loader (ui-components/platform/local-company.ts) asks the shell for
 * this row before it asks the API, because the shop's language and money have to
 * be right on a till with no network. The desktop answers that from its local
 * database. Android has no sync database: the only local store it has is
 * Capacitor Preferences (plain SharedPreferences XML) with a localStorage
 * fallback, which is where the auth session snapshot and the tenant slug already
 * live. So the row is cached there, and the cache is the local source.
 *
 * The three outcomes the shared contract names are kept exactly:
 *   - a row            → the row itself
 *   - nothing stored   → null ('empty': a fresh install, open on the defaults)
 *   - store unreadable → throw ('unavailable': say so, never pretend it is new)
 *
 * A value that will not parse is unreadable, not empty: a damaged store and a
 * fresh install are different things, and only one of them should open the shop
 * on defaults without saying anything.
 */
const STORAGE_KEY = 'pos.company_row';

/** The row shape the shared contract parses: snake_case, with _id. */
export interface LocalCompanyRow {
  _id: string;
  name?: string;
  business_type?: string;
  default_currency: string;
  default_language: string;
  timezone: string;
  enabled_tender_types?: string[];
}

async function preferences(): Promise<typeof import('@capacitor/preferences') | null> {
  try {
    return await import('@capacitor/preferences');
  } catch {
    // A browser run has no plugin; localStorage is the store there.
    return null;
  }
}

async function readRaw(): Promise<string | null> {
  const store = await preferences();
  if (store?.Preferences) {
    try {
      const result = await store.Preferences.get({ key: STORAGE_KEY });
      return result.value ?? null;
    } catch {
      // Fall through to the browser store rather than calling a working device
      // unreadable on the strength of one plugin error.
    }
  }

  if (typeof localStorage === 'undefined') {
    throw new Error('there is no local store in this runtime');
  }
  return localStorage.getItem(STORAGE_KEY);
}

async function writeRaw(value: string): Promise<void> {
  const store = await preferences();
  if (store?.Preferences) {
    try {
      await store.Preferences.set({ key: STORAGE_KEY, value });
      return;
    } catch {
      // Fall through to the browser store.
    }
  }

  if (typeof localStorage === 'undefined') {
    throw new Error('there is no local store in this runtime');
  }
  localStorage.setItem(STORAGE_KEY, value);
}

/** The cached row, null when there is none. Throws when the store is unreadable. */
export async function readLocalCompanyRow(): Promise<LocalCompanyRow | null> {
  const raw = await readRaw();
  if (raw === null) return null;

  const parsed = JSON.parse(raw) as Partial<LocalCompanyRow> | null;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('the stored company row is not a row');
  }
  // A row without an id or a currency is not usable as a company profile, and
  // the shared reader would treat it as empty anyway; say so here instead of
  // handing back something that looks like a row.
  if (typeof parsed._id !== 'string' || typeof parsed.default_currency !== 'string') {
    throw new Error('the stored company row is missing its id or its currency');
  }
  return parsed as LocalCompanyRow;
}

/**
 * Remembers the profile the API (or the cache) gave us, so the next boot with no
 * network opens on the shop's own language and money.
 */
export async function rememberCompanyRow(profile: CompanyProfile): Promise<void> {
  const row: LocalCompanyRow = {
    _id: profile.companyId,
    default_currency: profile.currencyCode,
    default_language: profile.locale,
    timezone: profile.timezone,
    // Absent means cash and card, the default every till had before a shop could
    // choose; spreading undefined would throw instead of writing the default.
    enabled_tender_types: [...(profile.enabledTenderTypes ?? [])],
  };
  await writeRaw(JSON.stringify(row));
}

/** Forgets the row. A signed-out device is not the shop's any more. */
export async function forgetCompanyRow(): Promise<void> {
  const store = await preferences();
  if (store?.Preferences) {
    try {
      await store.Preferences.remove({ key: STORAGE_KEY });
      return;
    } catch {
      // Fall through to the browser store.
    }
  }
  if (typeof localStorage === 'undefined') return;
  localStorage.removeItem(STORAGE_KEY);
}
