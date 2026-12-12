import { describe, expect, it } from 'vitest';
import { BUSINESS_TYPES, businessTypeProfile } from './business-type-profile';
import type { BusinessType } from './aggregates';

/**
 * The type list and the behaviour behind it cannot drift apart: a type with no
 * profile is a type the product cannot set a shop up for, which is the failure
 * this file exists to make impossible.
 */
const DECLARED: BusinessType[] = [
  'grocery',
  'pharmacy',
  'mobile',
  'electronics',
  'clothing',
  'cosmetics',
  'gifts',
  'stationery',
  'hardware',
  'bakery',
  'bookstore',
  'restaurant',
  'wholesale',
  'butcher',
  'fuel',
  'laundry',
  'workshop',
];

describe('business type profiles', () => {
  it('has a profile for every type, and no type the list does not declare', () => {
    expect([...BUSINESS_TYPES].sort()).toEqual([...DECLARED].sort());
  });

  it('names every type in both languages', () => {
    for (const type of DECLARED) {
      const profile = businessTypeProfile(type);
      expect(profile.label.ar.length).toBeGreaterThan(0);
      expect(profile.label.en.length).toBeGreaterThan(0);
    }
  });

  it('gives each trade the capability that makes it different', () => {
    expect(businessTypeProfile('pharmacy').tracksBatches).toBe(true);
    expect(businessTypeProfile('butcher').tracksBatches).toBe(true);
    expect(businessTypeProfile('mobile').tracksSerials).toBe(true);
    expect(businessTypeProfile('clothing').hasVariants).toBe(true);
    expect(businessTypeProfile('restaurant').hasTables).toBe(true);
    expect(businessTypeProfile('wholesale').sellsOnCredit).toBe(true);
    expect(businessTypeProfile('fuel').hasFuelMeters).toBe(true);
    expect(businessTypeProfile('fuel').sellsByWeight).toBe(true);
    expect(businessTypeProfile('laundry').sellsServices).toBe(true);
    expect(businessTypeProfile('workshop').sellsServices).toBe(true);
  });

  it('does not claim a trade sells work when it sells stock', () => {
    expect(businessTypeProfile('grocery').sellsServices).toBe(false);
    expect(businessTypeProfile('pharmacy').sellsServices).toBe(false);
  });
});
