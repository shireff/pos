import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { EGYPT_EXEMPTIONS, SAUDI_EXEMPTIONS } from '@packages/domain-tax';
import { LocaleProvider } from '../i18n';
import { TaxExemptionPicker } from './TaxExemptionPicker';

function render(node: React.ReactElement, locale: 'ar' | 'en' = 'ar'): string {
  return renderToString(React.createElement(LocaleProvider, { locale }, node));
}

describe('the exemption picker', () => {
  it('states the owner responsibility on the control itself, in both languages', () => {
    const ar = render(
      React.createElement(TaxExemptionPicker, {
        market: 'EG',
        entries: EGYPT_EXEMPTIONS,
        value: null,
        enabled: true,
        onChange: () => {},
      }),
    );
    expect(ar).toContain('القرار مسؤوليتك');
    expect(ar).toContain('البرنامج يطبق البند الذي تختاره ولا يحكم');
    expect(ar).toContain('role="alert"');

    const en = render(
      React.createElement(TaxExemptionPicker, {
        market: 'EG',
        entries: EGYPT_EXEMPTIONS,
        value: null,
        enabled: true,
        onChange: () => {},
      }),
      'en',
    );
    expect(en).toContain('This choice is yours');
    expect(en).toContain('does not rule on whether the item is actually exempt');
  });

  it('offers only the tenant market entries', () => {
    const html = render(
      React.createElement(TaxExemptionPicker, {
        market: 'EG',
        entries: EGYPT_EXEMPTIONS,
        value: null,
        enabled: true,
        onChange: () => {},
      }),
    );
    expect(html).toContain('غاز البوتين');
    expect(html).not.toContain('Qualifying medicines');
  });

  it('shows the provision and the statutory wording for the chosen entry', () => {
    const html = render(
      React.createElement(TaxExemptionPicker, {
        market: 'EG',
        entries: EGYPT_EXEMPTIONS,
        value: 'eg-exempt-19',
        enabled: true,
        onChange: () => {},
      }),
    );
    expect(html).toContain('البند 19 من قائمة السلع والخدمات المعفاة');
    expect(html).toContain('قانون الضريبة على القيمة المضافة رقم 67 لسنة 2016');
    expect(html).toContain('149 لسنة 2026');
  });

  it('shows an entry caveat in the picker, not only in the docs', () => {
    const html = render(
      React.createElement(TaxExemptionPicker, {
        market: 'EG',
        entries: EGYPT_EXEMPTIONS,
        value: 'eg-exempt-44',
        enabled: true,
        onChange: () => {},
      }),
    );
    expect(html).toContain('تحقق من سريانه');
  });

  it('keeps the Saudi zero-rated group separate from the exempt group', () => {
    const html = render(
      React.createElement(TaxExemptionPicker, {
        market: 'SA',
        entries: SAUDI_EXEMPTIONS,
        value: 'sa-zero-medicines',
        enabled: true,
        onChange: () => {},
      }),
      'en',
    );
    expect(html).toContain('Zero-rated');
    expect(html).toContain('Exempt from tax');
    expect(html).toContain('Article 35');
  });

  it('disables the control and says why while the switch is off', () => {
    const html = render(
      React.createElement(TaxExemptionPicker, {
        market: 'EG',
        entries: EGYPT_EXEMPTIONS,
        value: null,
        enabled: false,
        onChange: () => {},
      }),
    );
    expect(html).toContain('الإعفاء من الضريبة غير مفعّل لهذا النشاط');
    expect(html).toContain('disabled');
  });
});
