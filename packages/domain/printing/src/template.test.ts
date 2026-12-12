import { describe, expect, it } from 'vitest';
import {
  applyTemplateEdit,
  defaultTenantPrintTemplate,
  normaliseTenantPrintTemplate,
  resolveTenantPrintTemplate,
  SHIPPED_TEMPLATE_VERSION,
  type TemplateProtectionContext,
  type TenantPrintTemplate,
} from './template';

const withoutEInvoicing: TemplateProtectionContext = { eInvoicingEnabled: false };
const withEInvoicing: TemplateProtectionContext = { eInvoicingEnabled: true };

function fieldOf(template: TenantPrintTemplate, blockId: string, fieldId: string) {
  return template.blocks
    .find((block) => block.id === blockId)
    ?.fields.find((field) => field.id === fieldId);
}

describe('the standard layout', () => {
  it('shows every field of every block, in the declared order, with the mark off', () => {
    const template = defaultTenantPrintTemplate();
    expect(template.blocks.map((block) => block.id)).toEqual([
      'identity',
      'title',
      'meta',
      'items',
      'totals',
      'fiscal-qr',
      'footer',
      'watermark',
    ]);
    for (const block of template.blocks) {
      // The watermark is the one block a fresh layout leaves off: a mark over a
      // fiscal document is the shop's decision, not ours.
      expect(block.visible).toBe(block.id !== 'watermark');
      for (const field of block.fields) expect(field.visible).toBe(true);
    }
    expect(template.basedOn).toBe(SHIPPED_TEMPLATE_VERSION);
  });

  it('adds the watermark hidden when an older stored layout gains the block', () => {
    const stored = defaultTenantPrintTemplate();
    const without = { ...stored, blocks: stored.blocks.filter((block) => block.id !== 'watermark') };
    const { template } = normaliseTenantPrintTemplate(without, { eInvoicingEnabled: false });
    expect(template.blocks.find((block) => block.id === 'watermark')?.visible).toBe(false);
  });
});

describe('what an owner cannot remove', () => {
  it('refuses to hide the grand total and leaves the layout untouched', () => {
    const template = defaultTenantPrintTemplate();
    const result = applyTemplateEdit(
      template,
      { type: 'set-field-visible', block: 'totals', field: 'total-grand-total', visible: false },
      withoutEInvoicing,
    );

    expect(result.changed).toBe(false);
    expect(result.template).toBe(template);
    expect(result.violations[0]?.code).toBe('protected-field-hidden');
    expect(result.violations[0]?.message.ar).toContain('الإجمالي');
  });

  it('refuses to hide the tax line', () => {
    const result = applyTemplateEdit(
      defaultTenantPrintTemplate(),
      { type: 'set-field-visible', block: 'totals', field: 'total-tax', visible: false },
      withoutEInvoicing,
    );
    expect(result.changed).toBe(false);
    expect(result.violations[0]?.code).toBe('protected-field-hidden');
  });

  it('refuses to hide the totals section itself, which holds the total', () => {
    const result = applyTemplateEdit(
      defaultTenantPrintTemplate(),
      { type: 'set-block-visible', block: 'totals', visible: false },
      withoutEInvoicing,
    );
    expect(result.changed).toBe(false);
    expect(result.violations[0]?.code).toBe('protected-block-hidden');
  });

  it('refuses to hide the tax number and the QR code only when e-invoicing is on', () => {
    const template = defaultTenantPrintTemplate();
    const taxNumber = {
      type: 'set-field-visible' as const,
      block: 'footer' as const,
      field: 'footer-tax-registration' as const,
      visible: false,
    };
    const qrBlock = { type: 'set-block-visible' as const, block: 'fiscal-qr' as const, visible: false };

    expect(applyTemplateEdit(template, taxNumber, withEInvoicing).changed).toBe(false);
    expect(applyTemplateEdit(template, taxNumber, withoutEInvoicing).changed).toBe(true);
    expect(applyTemplateEdit(template, qrBlock, withEInvoicing).changed).toBe(false);
    expect(applyTemplateEdit(template, qrBlock, withoutEInvoicing).changed).toBe(true);
  });

  it('puts a protected field back when a stored layout hid it, and says so', () => {
    const stored = defaultTenantPrintTemplate();
    const broken = {
      ...stored,
      blocks: stored.blocks.map((block) =>
        block.id !== 'totals'
          ? block
          : {
              ...block,
              fields: block.fields.map((field) =>
                field.id === 'total-grand-total' ? { ...field, visible: false } : field,
              ),
            },
      ),
    };

    const { template, violations } = normaliseTenantPrintTemplate(broken, withoutEInvoicing);
    expect(fieldOf(template, 'totals', 'total-grand-total')?.visible).toBe(true);
    expect(violations.some((entry) => entry.code === 'protected-field-hidden')).toBe(true);
  });
});

describe('editing what an owner may change', () => {
  it('rewrites a static word and clears the rewrite when the text is emptied', () => {
    const template = defaultTenantPrintTemplate();
    const renamed = applyTemplateEdit(
      template,
      { type: 'set-field-text', block: 'title', field: 'title-document', text: 'فاتورة مبدئية' },
      withoutEInvoicing,
    );
    expect(fieldOf(renamed.template, 'title', 'title-document')?.text).toBe('فاتورة مبدئية');

    const cleared = applyTemplateEdit(
      renamed.template,
      { type: 'set-field-text', block: 'title', field: 'title-document', text: '   ' },
      withoutEInvoicing,
    );
    expect(fieldOf(cleared.template, 'title', 'title-document')?.text).toBeUndefined();
  });

  it('removes the cashier line, which is what the owner asked for', () => {
    const result = applyTemplateEdit(
      defaultTenantPrintTemplate(),
      { type: 'set-field-visible', block: 'meta', field: 'meta-cashier', visible: false },
      withoutEInvoicing,
    );
    expect(result.changed).toBe(true);
    expect(fieldOf(result.template, 'meta', 'meta-cashier')?.visible).toBe(false);
  });

  it('enlarges the total and keeps the size inside its bounds', () => {
    const bigger = applyTemplateEdit(
      defaultTenantPrintTemplate(),
      { type: 'set-field-scale', block: 'totals', field: 'total-grand-total', scale: 1.6 },
      withoutEInvoicing,
    );
    expect(fieldOf(bigger.template, 'totals', 'total-grand-total')?.scale).toBe(1.6);

    const tooBig = applyTemplateEdit(
      defaultTenantPrintTemplate(),
      { type: 'set-field-scale', block: 'totals', field: 'total-grand-total', scale: 9 },
      withoutEInvoicing,
    );
    expect(fieldOf(tooBig.template, 'totals', 'total-grand-total')?.scale).toBe(2);
    expect(tooBig.violations[0]?.code).toBe('scale-out-of-range');
  });

  it('moves a block, which is how the totals come before the notes', () => {
    const moved = applyTemplateEdit(
      defaultTenantPrintTemplate(),
      { type: 'move-block', block: 'totals', toIndex: 2 },
      withoutEInvoicing,
    );
    expect(moved.template.blocks.map((block) => block.id).slice(0, 4)).toEqual([
      'identity',
      'title',
      'totals',
      'meta',
    ]);
  });

  it('refuses to rewrite a field that prints a value rather than a label', () => {
    const result = applyTemplateEdit(
      defaultTenantPrintTemplate(),
      { type: 'set-field-text', block: 'identity', field: 'identity-company-name', text: 'اسم آخر' },
      withoutEInvoicing,
    );
    expect(result.changed).toBe(false);
  });
});

describe('a stored layout survives the application changing', () => {
  it('gains a field it never had, keeping every choice it did make', () => {
    const current = defaultTenantPrintTemplate();
    // A layout saved by an older version: no `item-sku` field, and the title renamed.
    const older = {
      ...current,
      blocks: current.blocks.map((block) => {
        if (block.id === 'items') {
          return { ...block, fields: block.fields.filter((field) => field.id !== 'item-sku') };
        }
        if (block.id === 'title') {
          return { ...block, fields: block.fields.map((field) => ({ ...field, text: 'فاتورة مبسطة' })) };
        }
        return block;
      }),
    };

    const { template, violations } = normaliseTenantPrintTemplate(older, withoutEInvoicing);
    expect(fieldOf(template, 'items', 'item-sku')?.visible).toBe(true);
    expect(fieldOf(template, 'title', 'title-document')?.text).toBe('فاتورة مبسطة');
    expect(violations.some((entry) => entry.code === 'field-restored')).toBe(true);
  });

  it('drops a block it does not know instead of failing', () => {
    const current = defaultTenantPrintTemplate();
    const withUnknown = {
      ...current,
      blocks: [...current.blocks, { id: 'barcode-poster', visible: true, fields: [] }],
    };
    const { template, violations } = normaliseTenantPrintTemplate(withUnknown, withoutEInvoicing);
    expect(template.blocks.map((block) => block.id)).not.toContain('barcode-poster');
    expect(violations.some((entry) => entry.code === 'unknown-block')).toBe(true);
  });
});

describe('resolving what to print with', () => {
  it('uses the standard layout for a tenant that has never edited one', () => {
    const resolved = resolveTenantPrintTemplate({ stored: null, context: withoutEInvoicing });
    expect(resolved.source).toBe('default');
    expect(resolved.fallbackReason).toBeUndefined();
    expect(resolved.upgrade).toBeUndefined();
  });

  it('uses the tenant layout and offers a newer standard without replacing theirs', () => {
    const stored = defaultTenantPrintTemplate();
    const resolved = resolveTenantPrintTemplate({
      stored: { ...stored, basedOn: '0.9.0' },
      context: withoutEInvoicing,
      shippedVersion: '1.0.0',
    });

    expect(resolved.source).toBe('tenant');
    expect(resolved.template.basedOn).toBe('0.9.0');
    expect(resolved.upgrade?.shippedVersion).toBe('1.0.0');
    expect(resolved.upgrade?.basedOnVersion).toBe('0.9.0');
  });

  it('falls back to the standard layout, with a reason, when the stored one is unreadable', () => {
    const resolved = resolveTenantPrintTemplate({ stored: 'not a layout', context: withoutEInvoicing });
    expect(resolved.source).toBe('default');
    expect(resolved.fallbackReason?.en).toContain('could not be read');
  });
});
