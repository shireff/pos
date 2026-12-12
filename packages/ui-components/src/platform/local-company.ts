import type { CompanyProfile } from './PlatformProvider';

/**
 * The company row as the shell's own process can read it.
 *
 * The till must print the right money with no network, so the local row is the
 * first source and the API is the refresh. Reading the local database is the
 * shell's job: the desktop asks its Rust side, Android asks its own store.
 *
 * Contract for the desktop command (owned and compiled by the provisioning
 * lane, not written here because this sandbox cannot compile Rust):
 *
 *   command:  'get_company_row'  (no arguments)
 *   resolves: the row itself, snake_case and with _id, read from the local
 *             `companies` collection: { _id, name, business_type,
 *             default_currency, default_language, timezone }
 *   resolves: null when no row exists yet (a fresh install before the first
 *             sync) — 'not provisioned', so the shop opens on the defaults
 *   rejects:  a plain string when the database cannot be read — 'the database
 *             is down', which is a different case and must be said out loud
 *
 * A missing command is reported as 'unavailable' too: the API refresh stays the
 * second source, never the first, and nothing is guessed.
 */
export const COMPANY_PROFILE_COMMAND = 'get_company_row';

export type Invoke = (command: string) => Promise<unknown>;

interface LocalCompanyRow {
  _id?: unknown;
  default_currency?: unknown;
  default_language?: unknown;
  timezone?: unknown;
  /** The payment methods the shop takes; absent means cash and card. */
  enabled_tender_types?: unknown;
  /** Whether printing is on for this shop, as the API last resolved it. */
  printing_enabled?: unknown;
}

export type LocalCompanyRead =
  | { status: 'ok'; profile: CompanyProfile }
  /** No row yet: a fresh install. The shop opens on its defaults. */
  | { status: 'empty' }
  /** The local database could not be read, or the command is not there. */
  | { status: 'unavailable' };

export async function readLocalCompanyProfile(invoke?: Invoke): Promise<LocalCompanyRead> {
  if (!invoke) return { status: 'unavailable' };
  try {
    const row = (await invoke(COMPANY_PROFILE_COMMAND)) as LocalCompanyRow | null;
    if (row === null || row === undefined) return { status: 'empty' };
    const currencyCode =
      typeof row.default_currency === 'string' ? row.default_currency.trim() : '';
    if (typeof row._id !== 'string' || !currencyCode) return { status: 'empty' };
    return {
      status: 'ok',
      profile: {
        companyId: row._id,
        currencyCode,
        // Arabic is the product's primary language: anything but an explicit
        // 'en' opens in Arabic.
        locale: row.default_language === 'en' ? 'en' : 'ar',
        timezone:
          typeof row.timezone === 'string' && row.timezone ? row.timezone : 'Africa/Cairo',
        // The till offers exactly these; the row's absence leaves the default.
        ...(typeof row.printing_enabled === 'boolean'
          ? { printingEnabled: row.printing_enabled }
          : {}),
        ...(Array.isArray(row.enabled_tender_types)
          ? {
              enabledTenderTypes: row.enabled_tender_types.filter(
                (value): value is string => typeof value === 'string',
              ),
            }
          : {}),
      },
    };
  } catch {
    return { status: 'unavailable' };
  }
}
