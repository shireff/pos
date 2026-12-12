/**
 * The printing screen and its preview, in both languages.
 *
 * The owner asked for a product that is fully usable in Arabic and in English,
 * and these two files used to carry their words in the code: a table of pairs in
 * the editor, and a sample page written in Arabic whatever the market. Both read
 * the product dictionary now, so this test holds them to it.
 */
import { describe, expect, it } from 'vitest';
import { defaultTenantPrintTemplate } from '@packages/domain-printing';
import { translate } from '../i18n';
import { PRINT_EDITOR_KEYS } from './PrintTemplateEditor';
import { PRINT_PREVIEW_KEYS, renderInvoicePreview } from './preview';

describe('the printing screen in both languages', () => {
  it.each(['ar', 'en'] as const)('has every editor string in %s', (locale) => {
    for (const key of PRINT_EDITOR_KEYS) {
      const value = translate(locale, `printing.editor.${key}`);
      expect(value, key).not.toBe(`printing.editor.${key}`);
      expect(value.trim().length, key).toBeGreaterThan(0);
    }
  });

  it.each(['ar', 'en'] as const)('has every preview sample string in %s', (locale) => {
    for (const key of PRINT_PREVIEW_KEYS) {
      const value = translate(locale, `printing.preview.${key}`);
      expect(value, key).not.toBe(`printing.preview.${key}`);
      expect(value.trim().length, key).toBeGreaterThan(0);
    }
  });

  it('says different words in the two languages, rather than one language twice', () => {
    const differs = PRINT_EDITOR_KEYS.filter(
      (key) => translate('ar', `printing.editor.${key}`) !== translate('en', `printing.editor.${key}`),
    );
    expect(differs.length).toBe(PRINT_EDITOR_KEYS.length);
  });
});

describe('the preview follows the page it draws', () => {
  const template = defaultTenantPrintTemplate('invoice-a4');

  it('prints the sample page in English, with the market currency label', () => {
    const html = renderInvoicePreview(template, { locale: 'en', currencyCode: 'SAR' });
    expect(html).toContain('Al Sharq Market');
    expect(html).toContain('Fresh milk 1L');
    // The label follows the language of the page: an English invoice writes SAR,
    // an Arabic one writes ر.س. Both come from the money module.
    expect(html).toContain('SAR');
  });

  it('prints the same page in Arabic when the company prints in Arabic', () => {
    const html = renderInvoicePreview(template, { locale: 'ar', currencyCode: 'EGP' });
    expect(html).toContain('متجر الشرق');
    expect(html).toContain('ج.م');
  });
});
