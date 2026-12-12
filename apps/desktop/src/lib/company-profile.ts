import type { Db } from 'mongodb';
import type { CompanyProfile } from '@packages/ui-components';
import { enabledTendersFrom } from '@packages/ui-components';
import { logger } from '@packages/shared-kernel';

/**
 * The company row this machine is licensed to, read from the local database the
 * sync engine keeps (`companies`, the same row `localCompanyId` finds).
 *
 * Currency, language and timezone are the company's own settings, and the till
 * must read them from the same document the invoice does. There is no default
 * here on purpose: a guessed currency is a wrong price in the other market, so a
 * row without the field reads as "unknown" and the screen shows a gap.
 */
interface CompanyRow {
  _id: unknown;
  is_deleted?: boolean;
  name?: string;
  default_currency?: string;
  default_language?: string;
  timezone?: string;
  enabled_tender_types?: unknown;
}

export async function readCompanyProfile(db: Db): Promise<CompanyProfile | null> {
  const row = await db
    .collection<CompanyRow>('companies')
    .findOne({ is_deleted: { $ne: true } } as never);

  if (!row) return null;

  const currencyCode = row.default_currency?.trim();
  if (!currencyCode) {
    logger.warn('[company-profile] the company row has no default_currency; screens will show a gap');
    return null;
  }

  return {
    companyId: String(row._id),
    currencyCode,
    locale: row.default_language === 'en' ? 'en' : 'ar',
    timezone: row.timezone?.trim() || 'Africa/Cairo',
    enabledTenderTypes: enabledTendersFrom(row),
  };
}

/**
 * Watches the row so a change made in the master panel reaches an open till
 * without a restart.
 *
 * The sync loop applies the inbound event to this same collection; until it
 * exposes an "applied" hook, this re-reads the one indexed row. It is a single
 * findOne on a tiny collection, which is cheap enough to run on a timer, and it
 * stops as soon as the shell unmounts.
 */
export function watchCompanyProfile(
  db: Db,
  onChange: (profile: CompanyProfile | null) => void,
  intervalMs = 5000,
): () => void {
  let last = JSON.stringify(null);
  let stopped = false;

  const tick = async () => {
    if (stopped) return;
    try {
      const profile = await readCompanyProfile(db);
      const next = JSON.stringify(profile);
      if (next !== last) {
        last = next;
        onChange(profile);
      }
    } catch (error) {
      logger.warn('[company-profile] re-read failed', { error: String(error) });
    }
  };

  void tick();
  const timer = setInterval(() => void tick(), intervalMs);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
