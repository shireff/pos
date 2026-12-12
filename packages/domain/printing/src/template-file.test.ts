import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  defaultTenantPrintTemplate,
  normaliseTenantPrintTemplate,
  parseTenantPrintTemplateFile,
  readTenantPrintTemplateFile,
  serialiseTenantPrintTemplate,
  SHIPPED_TEMPLATE_VERSION,
  TEMPLATE_BLOCK_IDS,
  templateFileName,
  type DocumentKind,
  type TenantPrintTemplate,
} from './index';

const templatesDir = join(__dirname, '..', 'templates');
const protection = { eInvoicingEnabled: true };
const kinds: DocumentKind[] = ['receipt-80mm', 'invoice-a4', 'invoice-a5', 'report'];

function shippedFile(kind: DocumentKind): string {
  return readFileSync(join(templatesDir, templateFileName(kind)), 'utf-8');
}

/** A layout with one of everything the model can hold. */
function editedTemplate(): TenantPrintTemplate {
  const base = defaultTenantPrintTemplate('invoice-a4', 'split');
  return {
    ...base,
    revision: 7,
    basedOn: '1.0.0',
    blocks: base.blocks.map((block) => {
      if (block.id === 'title') {
        return { ...block, fields: block.fields.map((field) => ({ ...field, text: 'فاتورة مبدئية & <خاصة>' })) };
      }
      if (block.id === 'meta') {
        return {
          ...block,
          fields: block.fields.map((field) =>
            field.id === 'meta-cashier' ? { ...field, visible: false } : { ...field, text: 'التاريخ والوقت' },
          ),
        };
      }
      if (block.id === 'totals') {
        return {
          ...block,
          fields: block.fields.map((field) =>
            field.id === 'total-grand-total' ? { ...field, scale: 1.75, bold: true } : field,
          ),
        };
      }
      return block;
    }),
  };
}

describe('the layout file that ships with the install', () => {
  it.each(kinds)('parses %s with nothing to repair', (kind) => {
    const { template, violations } = parseTenantPrintTemplateFile(shippedFile(kind), protection);
    expect(violations).toEqual([]);
    expect(template.documentKind).toBe(kind);
    expect(template.blocks.map((block) => block.id)).toEqual(
      defaultTenantPrintTemplate(kind).blocks.map((block) => block.id),
    );
  });

  it.each(kinds)('is exactly what the model would write for %s today', (kind) => {
    // If this fails, the shipped file and the model have drifted: regenerate with
    // `npx vite-node packages/infrastructure/printing/tools/emit-templates.ts`.
    const expected = serialiseTenantPrintTemplate(defaultTenantPrintTemplate(kind));
    expect(shippedFile(kind)).toBe(expected);
  });

  it('explains itself to the person editing it', () => {
    const file = shippedFile('invoice-a4');
    expect(file).toContain('Open it in any text editor');
    expect(file).toContain('visible="false"   remove it');
    expect(file).toContain('text="..."        the words it prints');
    expect(file).toContain('scale="1.6"       how large');
  });
});

describe('a layout file round trip', () => {
  it('keeps every choice through write, read and write again', () => {
    const template = editedTemplate();
    const first = serialiseTenantPrintTemplate(template);
    const parsed = parseTenantPrintTemplateFile(first, protection).template;
    const second = serialiseTenantPrintTemplate(parsed);

    expect(second).toBe(first);
    expect(parsed.blocks).toEqual(template.blocks);
    expect(parsed.composition).toBe('split');
    expect(parsed.revision).toBe(7);
  });

  it('carries text that needs escaping, unchanged', () => {
    const template = editedTemplate();
    const parsed = parseTenantPrintTemplateFile(serialiseTenantPrintTemplate(template), protection).template;
    const title = parsed.blocks
      .find((block) => block.id === 'title')
      ?.fields.find((field) => field.id === 'title-document');
    expect(title?.text).toBe('فاتورة مبدئية & <خاصة>');
  });

  it('reads a file a person edited in a text editor, which is the desktop path', () => {
    // Exactly what a shop owner does with Notepad: change a word, remove a line,
    // enlarge the total, and move the totals above the item lines.
    let file = shippedFile('invoice-a4');
    file = file.replace(
      '<field id="title-document" visible="true" />',
      '<field id="title-document" visible="true" text="فاتورة مبدئية" />',
    );
    file = file.replace('<field id="meta-cashier" visible="true" />', '<field id="meta-cashier" visible="false" />');
    file = file.replace(
      '<field id="total-grand-total" visible="true" />',
      '<field id="total-grand-total" visible="true" scale="1.8" bold="true" />',
    );
    const totalsBlock = file.slice(file.indexOf('  <block id="totals"'), file.indexOf('  <block id="fiscal-qr"'));
    file = file.replace(totalsBlock, '');
    file = file.replace('  <block id="meta"', `${totalsBlock}  <block id="meta"`);

    const { template, violations } = parseTenantPrintTemplateFile(file, protection);
    expect(violations).toEqual([]);
    expect(template.blocks.map((block) => block.id).slice(0, 4)).toEqual([
      'identity',
      'title',
      'totals',
      'meta',
    ]);
    const title = template.blocks[1].fields.find((field) => field.id === 'title-document');
    const cashier = template.blocks[3].fields.find((field) => field.id === 'meta-cashier');
    const total = template.blocks[2].fields.find((field) => field.id === 'total-grand-total');
    expect(title?.text).toBe('فاتورة مبدئية');
    expect(cashier?.visible).toBe(false);
    expect(total?.scale).toBe(1.8);
    expect(total?.bold).toBe(true);
  });

  it('accepts a file a newer version wrote, ignoring what it does not know', () => {
    const file = shippedFile('invoice-a4')
      .replace('<print-template ', '<print-template paper-tray="2" ')
      .replace('</print-template>', '  <watermark text="مسودة" />\n</print-template>');

    const { template, violations } = parseTenantPrintTemplateFile(file, protection);
    expect(template.blocks.length).toBe(TEMPLATE_BLOCK_IDS.length);
    expect(violations).toEqual([]);
  });

  it('repairs a hand-edited file that removed something protected, and says what it did', () => {
    const file = shippedFile('invoice-a4').replace(
      '<field id="footer-tax-registration" visible="true" />',
      '<field id="footer-tax-registration" visible="false" />',
    );

    const { template, violations } = parseTenantPrintTemplateFile(file, protection);
    const footer = template.blocks.find((block) => block.id === 'footer');
    expect(footer?.fields.find((field) => field.id === 'footer-tax-registration')?.visible).toBe(true);
    expect(violations.some((entry) => entry.code === 'protected-field-hidden')).toBe(true);
  });
});

describe('a file that cannot be read', () => {
  it('becomes the standard layout with the reason, so a shop can still print', () => {
    const { template, violations } = parseTenantPrintTemplateFile('<print-template><block', protection);
    expect(template.blocks.length).toBe(TEMPLATE_BLOCK_IDS.length);
    expect(template.basedOn).toBe(SHIPPED_TEMPLATE_VERSION);
    const unreadable = violations.find((entry) => entry.code === 'template-unreadable');
    expect(unreadable?.message.en).toContain('could not be read');
  });

  it('is refused when it is a different kind of document', () => {
    expect(() => readTenantPrintTemplateFile('<html><body/></html>')).toThrow(/not a print layout/);
  });

  it('reads a file whose block order changed and no field was touched', () => {
    const template = defaultTenantPrintTemplate('invoice-a4');
    const reversed = { ...template, blocks: [...template.blocks].reverse() };
    const parsed = parseTenantPrintTemplateFile(serialiseTenantPrintTemplate(reversed), protection).template;
    expect(parsed.blocks.map((block) => block.id)).toEqual([...template.blocks].map((block) => block.id).reverse());
    expect(normaliseTenantPrintTemplate(parsed, protection).violations).toEqual([]);
  });
});
