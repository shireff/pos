/**
 * The layout as a file a shop can open and edit (Printing.md §1.5).
 *
 * On a desktop install the layout is a *file* in the data folder: a person opens
 * it in whatever program they have, changes a word, saves over it, and the app
 * picks it up. That is a different requirement from an in-app editor, and it is
 * the one that decides the format.
 *
 * The format is a plain, documented XML dialect of the layout model:
 *
 *  - Plain XML because anything can open it: Notepad, a browser, an XML editor,
 *    a phone. No runtime, no licence, no vendor.
 *  - One element per block and one per field, with the block and field ids the
 *    model already uses, so the file *is* the model rather than a picture of it.
 *    Reading it back cannot lose anything, and a visual XML editor has no
 *    structure to re-invent: it sees elements and attributes like any other.
 *  - The edit an owner actually makes is one attribute: `text="فاتورة مبدئية"`,
 *    `visible="false"` on the cashier line, `scale="1.6"` on the total. Nothing
 *    is positional and nothing is markup, so nothing can be destroyed by a
 *    program that reformats the file.
 *  - Comments in the file itself explain the placeholders, because the person
 *    editing it is a shop owner with Notepad, not a developer with this document.
 *
 * Crystal Reports' own format was considered and rejected: it is proprietary,
 * only Crystal can read it, and it would lock every shop into paid software —
 * the one thing ruled out everywhere else in this product.
 */
import {
  normaliseTenantPrintTemplate,
  type TemplateProtectionContext,
  type TemplateViolation,
  type TenantPrintTemplate,
  type PrintComposition,
} from './template';
import type { DocumentKind } from './document';

/** The version of this file format. It changes only if the grammar does. */
export const TEMPLATE_FILE_FORMAT_VERSION = '1.0';

/** The file name a layout is stored under, per document kind. */
export function templateFileName(documentKind: DocumentKind): string {
  return `${documentKind}.print-template.xml`;
}

/** The comment block at the top of every file: the format, explained in place. */
const FILE_GUIDE = `  This file is the layout of one printed document for one shop.
  Open it in any text editor, change it, and save it back where it was: the
  program uses it the next time it prints. If it cannot be read, the standard
  layout that ships with the program is used instead and the shop is told.

  Each <block> is a part of the document, in the order it prints:
    identity  the shop's own details      title  the document heading
    meta      order number, date, cashier items  the lines being sold
    totals    the money                   fiscal-qr  the tax QR code
    footer    notes, closing line, licence line
    watermark a faint mark behind the page (off unless the shop turns it on)

  Each <field> is one line, row or column inside its block:
    visible="false"   remove it (a few fields are protected and cannot go)
    text="..."        the words it prints, instead of the standard ones
    scale="1.6"       how large, from 0.6 to 2 (1 is normal)
    bold="true"       print it heavier

  Changing the order of the <block> elements changes the order on paper.
  Attributes a newer version adds are ignored by an older one, so a file edited
  today keeps working after an upgrade.`;

interface XmlNode {
  readonly name: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly children: readonly XmlNode[];
  readonly text: string;
}

/** Raised when the file is not XML at all. */
export class TemplateFileError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'TemplateFileError';
  }
}

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (match, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return ENTITIES[body] ?? match;
  });
}

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Reads an XML document into nodes. Small on purpose: the grammar is ours. */
function readXml(source: string): XmlNode {
  let index = 0;
  const length = source.length;
  if (source.charCodeAt(0) === 0xfeff) index = 1;

  const skipTrivia = (): void => {
    for (;;) {
      while (index < length && /\s/.test(source[index])) index += 1;
      if (source.startsWith('<!--', index)) {
        const end = source.indexOf('-->', index + 4);
        if (end < 0) throw new TemplateFileError('a comment is not closed');
        index = end + 3;
        continue;
      }
      if (source.startsWith('<?', index)) {
        const end = source.indexOf('?>', index + 2);
        if (end < 0) throw new TemplateFileError('a declaration is not closed');
        index = end + 2;
        continue;
      }
      if (source.startsWith('<!DOCTYPE', index)) {
        const end = source.indexOf('>', index);
        if (end < 0) throw new TemplateFileError('the DOCTYPE is not closed');
        index = end + 1;
        continue;
      }
      return;
    }
  };

  const readName = (): string => {
    const start = index;
    while (index < length && /[^\s/>=]/.test(source[index])) index += 1;
    if (start === index) throw new TemplateFileError('an element name is missing');
    return source.slice(start, index);
  };

  const readElement = (): XmlNode => {
    if (source[index] !== '<') throw new TemplateFileError('an element was expected');
    index += 1;
    const name = readName();
    const attributes: Record<string, string> = {};
    for (;;) {
      skipTrivia();
      if (index >= length) throw new TemplateFileError(`<${name}> is not closed`);
      if (source.startsWith('/>', index)) {
        index += 2;
        return { name, attributes, children: [], text: '' };
      }
      if (source[index] === '>') {
        index += 1;
        break;
      }
      const attribute = readName();
      skipTrivia();
      if (source[index] !== '=') throw new TemplateFileError(`attribute "${attribute}" has no value`);
      index += 1;
      skipTrivia();
      const quote = source[index];
      if (quote !== '"' && quote !== "'") throw new TemplateFileError(`attribute "${attribute}" is not quoted`);
      index += 1;
      const end = source.indexOf(quote, index);
      if (end < 0) throw new TemplateFileError(`attribute "${attribute}" is not closed`);
      attributes[attribute] = decode(source.slice(index, end));
      index = end + 1;
    }

    const children: XmlNode[] = [];
    let text = '';
    for (;;) {
      if (index >= length) throw new TemplateFileError(`<${name}> is not closed`);
      if (source.startsWith('</', index)) {
        index += 2;
        const closing = readName();
        if (closing !== name) throw new TemplateFileError(`<${name}> is closed by </${closing}>`);
        skipTrivia();
        if (source[index] !== '>') throw new TemplateFileError(`</${closing}> is missing its ">"`);
        index += 1;
        return { name, attributes, children, text };
      }
      if (source.startsWith('<![CDATA[', index)) {
        const end = source.indexOf(']]>', index + 9);
        if (end < 0) throw new TemplateFileError('a CDATA section is not closed');
        text += source.slice(index + 9, end);
        index = end + 3;
        continue;
      }
      if (source.startsWith('<!--', index) || source.startsWith('<?', index)) {
        skipTrivia();
        continue;
      }
      if (source[index] === '<') {
        children.push(readElement());
        continue;
      }
      const next = source.indexOf('<', index);
      const end = next < 0 ? length : next;
      text += decode(source.slice(index, end));
      index = end;
    }
  };

  skipTrivia();
  if (index >= length) throw new TemplateFileError('the file is empty');
  const root = readElement();
  skipTrivia();
  return root;
}

function attribute(node: XmlNode, name: string): string | undefined {
  const value = node.attributes[name];
  return value === undefined ? undefined : value.trim();
}

function booleanAttribute(node: XmlNode, name: string): boolean | undefined {
  const raw = attribute(node, name)?.toLowerCase();
  if (raw === 'true' || raw === 'yes' || raw === '1') return true;
  if (raw === 'false' || raw === 'no' || raw === '0') return false;
  return undefined;
}

function numberAttribute(node: XmlNode, name: string): number | undefined {
  const raw = attribute(node, name);
  if (raw === undefined || raw === '') return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

/**
 * The layout as the model's own shape, before normalisation.
 *
 * Kept separate from `parseTenantPrintTemplateFile` so a caller can see exactly
 * what the file said, and so the normalisation rules stay in one place.
 */
export function readTenantPrintTemplateFile(xml: string): Record<string, unknown> {
  let root: XmlNode;
  try {
    root = readXml(xml);
  } catch (error) {
    throw new TemplateFileError(
      error instanceof TemplateFileError ? error.message : `the file is not valid XML: ${(error as Error).message}`,
    );
  }
  if (root.name !== 'print-template') {
    throw new TemplateFileError(
      `this is not a print layout: its root element is <${root.name}>, and a layout starts with <print-template>`,
    );
  }
  return {
    schemaVersion: 1,
    documentKind: attribute(root, 'document'),
    composition: attribute(root, 'composition'),
    revision: numberAttribute(root, 'revision') ?? 0,
    basedOn: attribute(root, 'shipped'),
    blocks: root.children
      .filter((child) => child.name === 'block')
      .map((block) => ({
        id: attribute(block, 'id'),
        visible: booleanAttribute(block, 'visible') ?? true,
        fields: block.children
          .filter((child) => child.name === 'field')
          .map((field) => ({
            id: attribute(field, 'id'),
            visible: booleanAttribute(field, 'visible') ?? true,
            ...(attribute(field, 'text') !== undefined ? { text: attribute(field, 'text') } : {}),
            ...(numberAttribute(field, 'scale') !== undefined ? { scale: numberAttribute(field, 'scale') } : {}),
            ...(booleanAttribute(field, 'bold') !== undefined ? { bold: booleanAttribute(field, 'bold') } : {}),
          })),
      })),
  };
}

/**
 * Reads a layout file into a usable layout.
 *
 * A file that cannot be read at all comes back as the standard layout with the
 * reason, because a shop with a broken file still has to print. A file that can
 * be read is normalised like any other stored layout: protected fields are put
 * back, unknown ones are dropped, and the reasons are returned so the app can
 * say what it did.
 */
export function parseTenantPrintTemplateFile(
  xml: string,
  context: TemplateProtectionContext,
): { template: TenantPrintTemplate; violations: TemplateViolation[] } {
  try {
    const raw = readTenantPrintTemplateFile(xml);
    return normaliseTenantPrintTemplate(raw, context);
  } catch (error) {
    const reason = (error as Error).message;
    const { template, violations } = normaliseTenantPrintTemplate(null, context);
    return {
      template,
      violations: [
        ...violations,
        {
          code: 'template-unreadable',
          message: {
            ar: `تعذر قراءة ملف التخطيط (${reason})، وتم استخدام التخطيط القياسي.`,
            en: `The layout file could not be read (${reason}), so the standard layout was used.`,
          },
        },
      ],
    };
  }
}

/** Writes a layout as the file a shop edits. */
export function serialiseTenantPrintTemplate(template: TenantPrintTemplate): string {
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!--',
    FILE_GUIDE,
    '-->',
    `<print-template version="${TEMPLATE_FILE_FORMAT_VERSION}" document="${template.documentKind}" composition="${
      template.composition
    }" shipped="${escapeAttribute(template.basedOn)}" revision="${template.revision}">`,
  ];
  for (const block of template.blocks) {
    lines.push(`  <block id="${block.id}" visible="${block.visible ? 'true' : 'false'}">`);
    for (const field of block.fields) {
      const attributes = [`id="${field.id}"`, `visible="${field.visible ? 'true' : 'false'}"`];
      if (field.text !== undefined) attributes.push(`text="${escapeAttribute(field.text)}"`);
      if (field.scale !== undefined) attributes.push(`scale="${field.scale}"`);
      if (field.bold !== undefined) attributes.push(`bold="${field.bold ? 'true' : 'false'}"`);
      lines.push(`    <field ${attributes.join(' ')} />`);
    }
    lines.push('  </block>');
  }
  lines.push('</print-template>');
  return `${lines.join('\n')}\n`;
}

/** The composition a file declares, for a caller that only wants that. */
export function compositionOfFile(xml: string): PrintComposition | undefined {
  try {
    const raw = readTenantPrintTemplateFile(xml);
    return raw.composition === 'split' ? 'split' : raw.composition === 'centred' ? 'centred' : undefined;
  } catch {
    return undefined;
  }
}
