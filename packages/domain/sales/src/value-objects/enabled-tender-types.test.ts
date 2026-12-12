import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TENDERS,
  enabledTendersFrom,
  normalizeTenderTypes,
  TENDER_ORDER,
} from './enabled-tender-types';

describe('the tender catalogue', () => {
  it('is the enum the sales model records, and nothing else', () => {
    expect(TENDER_ORDER).toEqual([
      'cash',
      'card',
      'vodafone_cash',
      'orange_cash',
      'etisalat_cash',
      'we_pay',
      'instapay',
      'bank_transfer',
      'customer_credit',
      'store_credit',
    ]);
  });
});

describe('enabledTendersFrom', () => {
  it('gives a company that has never been configured cash and card', () => {
    expect(enabledTendersFrom({})).toEqual(DEFAULT_TENDERS);
    expect(enabledTendersFrom(null)).toEqual(['cash', 'card']);
  });

  it('reads what the platform saved, in catalogue order', () => {
    expect(
      enabledTendersFrom({ enabled_tender_types: ['instapay', 'cash', 'card'] }),
    ).toEqual(['cash', 'card', 'instapay']);
  });

  it('drops a value the till could not record rather than trusting the row', () => {
    expect(enabledTendersFrom({ enabled_tender_types: ['cash', 'bitcoin'] })).toEqual([
      'cash',
    ]);
  });

  it('falls back to the default when nothing usable is left', () => {
    expect(enabledTendersFrom({ enabled_tender_types: ['bitcoin'] })).toEqual([
      'cash',
      'card',
    ]);
    expect(enabledTendersFrom({ enabled_tender_types: [] })).toEqual(['cash', 'card']);
  });
});

describe('normalizeTenderTypes', () => {
  it('keeps known methods in catalogue order', () => {
    expect(normalizeTenderTypes(['card', 'cash', 'card'])).toEqual(['cash', 'card']);
  });

  it('refuses an unknown method', () => {
    expect(normalizeTenderTypes(['cash', 'bitcoin'])).toBeNull();
  });

  it('refuses a shop with no way to be paid', () => {
    expect(normalizeTenderTypes([])).toBeNull();
    expect(normalizeTenderTypes('cash')).toBeNull();
  });
});
