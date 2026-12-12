import { describe, expect, it } from 'vitest';
import { COMPANY_PROFILE_COMMAND, readLocalCompanyProfile } from './local-company';

/**
 * The local row is the first source for the shop's language and money, so its
 * three outcomes have to stay three.
 *
 * 'empty' opens the shop on its defaults; 'unavailable' says the store could not
 * be read. If the second were reported as the first, a damaged database would
 * look like a fresh install and a shop would open on the wrong currency with
 * nothing said about it.
 */
describe('reading the company row locally', () => {
  it('reads the row the shell returns', async () => {
    const read = await readLocalCompanyProfile(async (command) => {
      expect(command).toBe(COMPANY_PROFILE_COMMAND);
      return {
        _id: 'company-7',
        default_currency: 'SAR',
        default_language: 'en',
        timezone: 'Asia/Riyadh',
      };
    });

    expect(read).toEqual({
      status: 'ok',
      profile: {
        companyId: 'company-7',
        currencyCode: 'SAR',
        locale: 'en',
        timezone: 'Asia/Riyadh',
      },
    });
  });

  it('is empty when the shell has no row yet', async () => {
    expect(await readLocalCompanyProfile(async () => null)).toEqual({ status: 'empty' });
  });

  it('is unavailable, not empty, when the store cannot be read', async () => {
    const read = await readLocalCompanyProfile(async () => {
      throw new Error('database is down');
    });

    expect(read).toEqual({ status: 'unavailable' });
  });

  it('is unavailable when the shell has no reader at all', async () => {
    expect(await readLocalCompanyProfile(undefined)).toEqual({ status: 'unavailable' });
  });

  it('opens in Arabic unless the row explicitly says English', async () => {
    const arabic = await readLocalCompanyProfile(async () => ({
      _id: 'company-7',
      default_currency: 'EGP',
      default_language: 'ar',
      timezone: 'Africa/Cairo',
    }));
    const missing = await readLocalCompanyProfile(async () => ({
      _id: 'company-7',
      default_currency: 'EGP',
    }));

    expect(arabic.status === 'ok' && arabic.profile.locale).toBe('ar');
    expect(missing.status === 'ok' && missing.profile.locale).toBe('ar');
  });

  it('does not invent a currency: a row without one is empty, not a guessed market', async () => {
    const read = await readLocalCompanyProfile(async () => ({
      _id: 'company-7',
      default_language: 'ar',
    }));

    expect(read).toEqual({ status: 'empty' });
  });

  it('falls back to Cairo only for the timezone, which is a clock and not money', async () => {
    const read = await readLocalCompanyProfile(async () => ({
      _id: 'company-7',
      default_currency: 'EGP',
    }));

    expect(read.status === 'ok' && read.profile.timezone).toBe('Africa/Cairo');
  });
});
