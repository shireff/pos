import { describe, expect, it } from 'vitest';
import { TenantSlug } from './value-objects/tenant-slug';
import { Company } from './aggregates/index';
import { ReceiptSettings } from './aggregates/receipt-settings.aggregate';

describe('TenantSlug', () => {
  it('accepts the links a shop would choose', () => {
    for (const candidate of ['abu-tarek', 'shop2', 'al-nour-market']) {
      expect(TenantSlug.parse(candidate).isOk()).toBe(true);
    }
  });

  it('normalises case and surrounding space rather than refusing them', () => {
    const parsed = TenantSlug.parse('  Abu-Tarek ');
    expect(parsed.getValue().value).toBe('abu-tarek');
  });

  it('refuses the shapes that break a hostname', () => {
    expect(TenantSlug.parse('ab').getError()).toBe('too_short');
    expect(TenantSlug.parse('a'.repeat(33)).getError()).toBe('too_long');
    expect(TenantSlug.parse('-shop').getError()).toBe('invalid_characters');
    expect(TenantSlug.parse('shop-').getError()).toBe('invalid_characters');
    expect(TenantSlug.parse('shop_name').getError()).toBe('invalid_characters');
    expect(TenantSlug.parse('shop name').getError()).toBe('invalid_characters');
    expect(TenantSlug.parse('').getError()).toBe('empty');
  });

  it('refuses labels the platform itself owns', () => {
    expect(TenantSlug.parse('admin').getError()).toBe('reserved');
    expect(TenantSlug.parse('api').getError()).toBe('reserved');
    expect(TenantSlug.parse('www').getError()).toBe('reserved');
  });

  it('derives a candidate from a name without inventing a different one', () => {
    expect(TenantSlug.fromName('Abu Tarek Market').getValue().value).toBe('abu-tarek-market');
  });

  it('builds the link from the slug alone', () => {
    expect(TenantSlug.parse('abu-tarek').getValue().toLink('retail.example.com')).toBe(
      'https://abu-tarek.retail.example.com',
    );
  });
});

describe('Company', () => {
  const base = {
    slug: 'abu-tarek',
    name: 'Abu Tarek Market',
    businessType: 'grocery' as const,
    defaultCurrency: 'EGP',
    defaultLanguage: 'ar' as const,
    timezone: 'Africa/Cairo',
    etaEnabled: false,
    logoUrl: null,
  };

  it('carries the slug as its identity', () => {
    const company = Company.create(base);
    expect(company.slug).toBe('abu-tarek');
    expect(company.tenantSlug.value).toBe('abu-tarek');
  });

  it('refuses to create a tenant whose link would not resolve', () => {
    expect(() => Company.create({ ...base, slug: 'not a slug' })).toThrow(/invalid tenant slug/);
    expect(() => Company.create({ ...base, slug: 'admin' })).toThrow(/invalid tenant slug/);
  });
});

describe('ReceiptSettings', () => {
  it('starts every tenant on the printer defaults', () => {
    const settings = ReceiptSettings.defaults('company-1');
    expect(settings.fontFamily).toBe('A');
    expect(settings.fontSize).toBe(1);
    expect(settings.toEscPosFormat()).toEqual({ fontByte: 0, sizeByte: 0 });
  });

  it('translates the font and size into ESC/POS values', () => {
    const settings = ReceiptSettings.create({
      companyId: 'company-1',
      fontFamily: 'B',
      fontSize: 3,
      updatedByUserId: 'owner-1',
    });
    expect(settings.toEscPosFormat()).toEqual({ fontByte: 1, sizeByte: 2 });
  });

  it('refuses a size the printer cannot render', () => {
    const settings = ReceiptSettings.defaults('company-1');
    expect(() => settings.change('A', 7 as unknown as 1, null)).toThrow(/unsupported font size/);
    expect(() => settings.change('Z' as unknown as 'A', 1, null)).toThrow(/unsupported font/);
  });

  it('records who changed it', () => {
    const settings = ReceiptSettings.create({
      companyId: 'company-1',
      fontFamily: 'A',
      fontSize: 2,
      updatedByUserId: 'owner-1',
    });
    expect(settings.updatedByUserId).toBe('owner-1');
  });
});
