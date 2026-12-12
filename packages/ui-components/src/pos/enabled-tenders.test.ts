import { describe, it, expect } from 'vitest';
import { DEFAULT_TENDERS, enabledTendersFrom, tendersForCashier } from './enabled-tenders';

/**
 * What the till offers to take money with.
 *
 * The question these answer is narrow and it is the owner's: does the counter
 * show exactly the methods this shop takes, and does a shop that never set
 * anything keep the till it had.
 */
describe('the tenders a shop takes', () => {
  it('offers cash and card when the company says nothing', () => {
    expect(enabledTendersFrom(null)).toEqual(['cash', 'card']);
    expect(enabledTendersFrom(undefined)).toEqual(['cash', 'card']);
    expect(enabledTendersFrom({ currencyCode: 'EGP' })).toEqual(['cash', 'card']);
    expect([...DEFAULT_TENDERS]).toEqual(['cash', 'card']);
  });

  it('offers exactly the list the company set, in the cashier\u2019s order', () => {
    expect(enabledTendersFrom({ enabledTenderTypes: ['instapay', 'cash', 'card'] })).toEqual([
      'cash',
      'card',
      'instapay',
    ]);
    expect(enabledTendersFrom({ enabled_tender_types: ['cash', 'card'] })).toEqual(['cash', 'card']);
  });

  it('drops a method the sales model does not know instead of rendering it', () => {
    expect(enabledTendersFrom({ enabledTenderTypes: ['cash', 'bitcoin', 'card'] })).toEqual([
      'cash',
      'card',
    ]);
  });

  it('never leaves the counter with nothing to take', () => {
    // An empty or wholly unknown list would be a dead end at the counter.
    expect(enabledTendersFrom({ enabledTenderTypes: [] })).toEqual(['cash', 'card']);
    expect(enabledTendersFrom({ enabledTenderTypes: ['bitcoin'] })).toEqual(['cash', 'card']);
    expect(enabledTendersFrom({ enabledTenderTypes: 'cash,card' })).toEqual(['cash', 'card']);
  });

  it('keeps the permission gate on top of the shop\u2019s list', () => {
    const can = (permission: string) => permission !== 'sales.tender.card';
    expect(tendersForCashier({ enabledTenderTypes: ['cash', 'card'] }, can)).toEqual(['cash']);
  });
});
