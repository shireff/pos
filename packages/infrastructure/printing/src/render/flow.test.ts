import { describe, expect, it } from 'vitest';
import {
  applyTemplateEdit,
  buildInvoiceDocument,
  buildReceiptDocument,
  defaultTenantPrintTemplate,
  withInvoiceQr,
  type DocumentContext,
  type TenantPrintTemplate,
} from '@packages/domain-printing';
import { buildFlow, documentWatermark } from './flow';

const company = {
  companyName: 'متجر الشرق',
  branchName: 'فرع المعادي',
  branchAddress: '١٢ شارع ٩',
  phone: '01012345678',
  taxRegistrationNumber: '123-456-789',
};

const context: DocumentContext = {
  company,
  locale: 'ar',
  numerals: 'arabic-indic',
  currencyCode: 'EGP',
  timeZone: 'Africa/Cairo',
};

const source = {
  orderId: 'ORD-2026-0042',
  lines: [
    { name: 'حليب طازج', qty: 2, unitPricePiasters: 1500, lineTotalPiasters: 3000 },
    { name: 'خبز بلدي', qty: 1, unitPricePiasters: 500, lineTotalPiasters: 500 },
  ],
  subtotalPiasters: 3500,
  taxPiasters: 490,
  grandTotalPiasters: 3990,
  cashierId: 'أحمد',
  createdAt: '2026-12-12T10:30:00+02:00',
};

const options = { showSku: false, showTaxRegistration: true, footerLines: [] };

function invoice(template?: TenantPrintTemplate) {
  const document = buildInvoiceDocument(source, { ...context, ...(template ? { template } : {}) }, 'A4');
  return document;
}

function edit(
  template: TenantPrintTemplate,
  operation: Parameters<typeof applyTemplateEdit>[1],
  eInvoicingEnabled = false,
): TenantPrintTemplate {
  const result = applyTemplateEdit(template, operation, { eInvoicingEnabled });
  expect(result.changed).toBe(true);
  return result.template;
}

describe('the flow follows the tenant layout', () => {
  it('prints the standard document when the document carries no layout', () => {
    const blocks = buildFlow(invoice(), options);
    expect(blocks.map((block) => block.kind)).toContain('table');
    expect(blocks.some((block) => block.kind === 'totals')).toBe(true);
    // The standard layout prints the cashier line.
    expect(blocks.some((block) => block.kind === 'row' && block.label === 'الكاشير')).toBe(true);
  });

  it('drops the cashier line when the owner removed it', () => {
    const template = edit(defaultTenantPrintTemplate(), {
      type: 'set-field-visible',
      block: 'meta',
      field: 'meta-cashier',
      visible: false,
    });
    const blocks = buildFlow(invoice(template), options);
    expect(blocks.some((block) => block.kind === 'row' && block.label === 'الكاشير')).toBe(false);
    // The rest of the document is untouched.
    expect(blocks.some((block) => block.kind === 'row' && block.label === 'رقم الفاتورة')).toBe(true);
  });

  it('prints the words the owner typed instead of the standard ones', () => {
    const template = edit(defaultTenantPrintTemplate(), {
      type: 'set-field-text',
      block: 'title',
      field: 'title-document',
      text: 'فاتورة مبدئية',
    });
    const blocks = buildFlow(invoice(template), options);
    const title = blocks.find((block) => block.kind === 'text' && block.emphasis === 'bold');
    expect(title && 'text' in title ? title.text : '').toBe('فاتورة مبدئية');
  });

  it('carries the size of the total through to the renderers', () => {
    const template = edit(defaultTenantPrintTemplate(), {
      type: 'set-field-scale',
      block: 'totals',
      field: 'total-grand-total',
      scale: 1.6,
    });
    const blocks = buildFlow(invoice(template), options);
    const totals = blocks.find((block) => block.kind === 'totals');
    const grand = totals && 'rows' in totals ? totals.rows.find((row) => row.kind === 'grand-total') : undefined;
    expect(grand?.scale).toBe(1.6);
    // Every other row keeps its normal size.
    const subtotal = totals && 'rows' in totals ? totals.rows.find((row) => row.kind === 'subtotal') : undefined;
    expect(subtotal?.scale).toBeUndefined();
  });

  it('clamps a scale that a hand-edited template file put out of range', () => {
    // The editor clamps when it saves, but a template ships as a file that can be
    // edited in an external designer. The value that reaches a renderer is data,
    // so the render path applies the same bounds (Printing.md §8.3).
    const template = defaultTenantPrintTemplate();
    const handEdited = {
      ...template,
      blocks: template.blocks.map((block) =>
        block.id === 'totals'
          ? {
              ...block,
              fields: block.fields.map((field) =>
                field.id === 'total-grand-total' ? { ...field, scale: 9 } : field,
              ),
            }
          : block,
      ),
    } as typeof template;
    const blocks = buildFlow(invoice(handEdited), options);
    const totals = blocks.find((block) => block.kind === 'totals');
    const grand = totals && 'rows' in totals ? totals.rows.find((row) => row.kind === 'grand-total') : undefined;
    expect(grand?.scale).toBe(2);
  });

  it('renames a column and drops one, which is the item table the shop edits', () => {
    let template = edit(defaultTenantPrintTemplate(), {
      type: 'set-field-text',
      block: 'items',
      field: 'item-qty',
      text: 'عدد',
    });
    template = edit(template, {
      type: 'set-field-visible',
      block: 'items',
      field: 'item-unit-price',
      visible: false,
    });
    const blocks = buildFlow(invoice(template), options);
    const table = blocks.find((block) => block.kind === 'table');
    const columns = table && 'columns' in table ? table.columns : [];
    expect(columns.map((column) => column.key)).toEqual(['name', 'qty', 'lineTotal']);
    expect(columns.find((column) => column.key === 'qty')?.label).toBe('عدد');
  });

  it('prints the blocks in the order the owner put them', () => {
    const template = edit(defaultTenantPrintTemplate(), {
      type: 'move-block',
      block: 'totals',
      toIndex: 2,
    });
    const blocks = buildFlow(invoice(template), options);
    const totalsAt = blocks.findIndex((block) => block.kind === 'totals');
    const tableAt = blocks.findIndex((block) => block.kind === 'table');
    expect(totalsAt).toBeGreaterThan(-1);
    expect(totalsAt).toBeLessThan(tableAt);
  });

  it('prints the fiscal code for a reporting tenant even when the layout hides it', () => {
    // The model repairs this on the way in; this is the second line of defence for
    // a document built by a caller that skipped the store.
    const tenant = { licensedName: 'متجر الشرق', vatNumber: '123-456-789', eInvoicingEnabled: true };
    const document = withInvoiceQr(buildInvoiceDocument(source, context, 'A4'), tenant);
    expect(document.fiscalQr).toBeDefined();

    const hidden = edit(
      defaultTenantPrintTemplate(),
      { type: 'set-block-visible', block: 'fiscal-qr', visible: false },
      false,
    );
    const withLayout = { ...document, layout: hidden };
    const blocks = buildFlow(withLayout, options);
    expect(blocks.some((block) => block.kind === 'qr')).toBe(true);
    // And the tax number is still printed under it.
    expect(blocks.some((block) => block.kind === 'text' && block.text.includes('123-456-789'))).toBe(true);
  });

  it('keeps the tax number for a reporting tenant when the branch setting hides it', () => {
    const tenant = { licensedName: 'متجر الشرق', vatNumber: '123-456-789', eInvoicingEnabled: true };
    const document = withInvoiceQr(buildInvoiceDocument(source, context, 'A4'), tenant);
    const blocks = buildFlow(document, { ...options, showTaxRegistration: false });
    expect(blocks.some((block) => block.kind === 'text' && block.text.includes('123-456-789'))).toBe(true);
  });

  it('honours the composition the layout chose', () => {
    const template = edit(defaultTenantPrintTemplate(), { type: 'set-composition', composition: 'split' });
    const blocks = buildFlow(invoice(template), options);
    // The split composition puts the shop identity on the reading edge, not the
    // centre line.
    const identity = blocks.find((block) => block.kind === 'text');
    expect(identity && 'align' in identity ? identity.align : '').toBe('end');
  });
});

describe('the sections under the totals', () => {
  const paid = {
    ...source,
    payments: [{ methodLabel: 'نقدي', amountPiasters: 3990 }],
    tenderedPiasters: 5000,
    changePiasters: 1010,
  };

  it('prints notes and payment as titled sections on a sheet, after the totals', () => {
    const document = buildInvoiceDocument(paid, { ...context, notes: ['الاسترجاع خلال ١٤ يوماً.'] }, 'A4');
    const blocks = buildFlow(document, { showSku: false, showTaxRegistration: true, footerLines: [] });
    const kinds = blocks.map((block) => block.kind);
    const totalsAt = kinds.lastIndexOf('totals');
    const sections = blocks.filter((block) => block.kind === 'section');
    expect(sections.map((block) => (block.kind === 'section' ? block.title : ''))).toEqual([
      'ملاحظات',
      'بيانات الدفع',
    ]);
    expect(kinds.indexOf('section')).toBeGreaterThan(totalsAt);
  });

  it('does not print the notes twice: the footer keeps only the tax number on a sheet', () => {
    const document = buildInvoiceDocument(paid, { ...context, notes: ['الاسترجاع خلال ١٤ يوماً.'] }, 'A4');
    const blocks = buildFlow(document, { showSku: false, showTaxRegistration: true, footerLines: [] });
    const note = 'الاسترجاع خلال ١٤ يوماً.';
    const occurrences = blocks.filter((block) =>
      block.kind === 'text' ? block.text === note : block.kind === 'section' && (block.lines ?? []).includes(note),
    );
    expect(occurrences).toHaveLength(1);
  });

  it('keeps the notes in the footer on 80mm paper, where there is no room for a heading', () => {
    const document = buildReceiptDocument(paid, { ...context, notes: ['الاسترجاع خلال ١٤ يوماً.'] });
    const blocks = buildFlow(document, { showSku: false, showTaxRegistration: true, footerLines: [] });
    expect(blocks.some((block) => block.kind === 'section')).toBe(false);
    expect(blocks.some((block) => block.kind === 'text' && block.text === 'الاسترجاع خلال ١٤ يوماً.')).toBe(true);
  });
});

describe('the customer, the closing box and the mark', () => {
  const named = { ...source, customerName: 'منى عبد الرحمن' };
  const options = { showSku: false, showTaxRegistration: true, footerLines: [] };

  it('prints the customer beside the cashier when the sale recorded one', () => {
    const document = buildInvoiceDocument(named, context, 'A4');
    const rows = buildFlow(document, options).filter((block) => block.kind === 'row');
    const labels = rows.map((block) => (block.kind === 'row' ? block.label : ''));
    expect(labels).toContain('الكاشير');
    expect(labels).toContain('العميل');
  });

  it('prints no customer pair on an anonymous sale, which is what the grid falls back to', () => {
    const document = buildInvoiceDocument(source, context, 'A4');
    const rows = buildFlow(document, options).filter((block) => block.kind === 'row');
    expect(rows.some((block) => block.kind === 'row' && block.label === 'العميل')).toBe(false);
  });

  it('closes a sheet in its own box and keeps the closing line out of the footer', () => {
    const document = buildInvoiceDocument(named, context, 'A4');
    const blocks = buildFlow(document, options);
    const closing = blocks.filter((block) => block.kind === 'thanks');
    expect(closing).toHaveLength(1);
    const closingText = closing[0]?.kind === 'thanks' ? closing[0].text : '';
    expect(blocks.filter((block) => block.kind === 'text' && block.text === closingText)).toHaveLength(0);
  });

  it('keeps the closing line in the footer of a thermal receipt', () => {
    const receipt = buildReceiptDocument(named, context);
    const blocks = buildFlow(receipt, options);
    expect(blocks.some((block) => block.kind === 'thanks')).toBe(false);
    expect(blocks.some((block) => block.kind === 'text' && block.text === receipt.footer.closing)).toBe(true);
  });

  it('leaves the mark off unless the layout switches it on, and prints the title when it does', () => {
    const document = buildInvoiceDocument(named, context, 'A4');
    expect(documentWatermark(document, options)).toBeUndefined();

    const standard = defaultTenantPrintTemplate('invoice-a4');
    const marked = {
      ...standard,
      blocks: standard.blocks.map((block) => (block.id === 'watermark' ? { ...block, visible: true } : block)),
    };
    expect(documentWatermark({ ...document, layout: marked }, options)).toBe(document.title);
  });
});
