/**
 * A tenant's own print layout (Printing.md §1.5).
 *
 * The owner of a shop is the person who decides that his invoice should say
 * "فاتورة مبدئية" instead of "فاتورة", that the cashier line is noise, and that
 * the total should be large enough to read from the counter. That is a layout
 * decision, and it belongs to him — per tenant, on the web from the master panel
 * or from the shop's own settings, without a designer program and without a
 * deployment.
 *
 * So a layout is a *model*, not markup: an ordered list of blocks, each holding
 * fields that know whether they are shown, what static text they print, and how
 * large they are. The renderers walk it. Nothing here knows about HTML, PDF or
 * paper: it is the same list whether the result is an A4 invoice, an 80mm
 * receipt or the preview beside the editor.
 *
 * Three rules live here rather than in the editor, because a screen is a
 * convenience and this is the contract:
 *
 *  1. Some fields cannot be removed. A tax invoice without its tax line, its
 *     total, or — for a tenant that reports to the tax authority — its
 *     registration number and its QR code is not a layout choice, it is a
 *     document that is wrong. A stored template that hides one of them is
 *     repaired on the way in, and the repair is reported so the owner is told
 *     rather than silently overruled.
 *  2. A stored template survives the application changing. A layout saved before
 *     a field existed gains that field; a field the application no longer has is
 *     dropped. Neither of those is an error the shop has to fix.
 *  3. A stored template is the shop's data, and an upgrade never replaces it.
 *     The standard layout carries a version; when an upgrade brings a newer one,
 *     the shop keeps its own layout and is *offered* the new standard, with the
 *     old one still there to go back to.
 */
import type { DocumentKind } from './document';

/** How the page is composed. `centred` is shop stationery, `split` is corporate. */
export type PrintComposition = 'centred' | 'split';

/** A string in the two languages the product prints in. */
export interface TemplateText {
  readonly ar: string;
  readonly en: string;
}

/**
 * The version of the standard layout this build ships.
 *
 * It travels with the install: a fresh machine has a layout without a download,
 * and an upgrade that changes the standard layout says so by changing this
 * number. A tenant's stored layout records the version it started from, which is
 * what lets an upgrade offer the new standard instead of overwriting the shop's.
 */
export const SHIPPED_TEMPLATE_VERSION = '1.1.0';

/** The blocks of a printable document, in the order they are drawn by default. */
export const TEMPLATE_BLOCK_IDS = [
  'identity',
  'title',
  'meta',
  'items',
  'totals',
  'fiscal-qr',
  'footer',
  // Last, and off by default: a mark behind the page is the shop's decision, and
  // a fiscal document that leaves the shop clean for the tax authority is the
  // safer default (Printing.md §9.6).
  'watermark',
] as const;

export type TemplateBlockId = (typeof TEMPLATE_BLOCK_IDS)[number];

/** Every field a layout can hold. These names are the API of the model. */
export const TEMPLATE_FIELD_IDS = [
  'identity-company-name',
  'identity-branch-name',
  'identity-branch-address',
  'identity-phone',
  'title-document',
  'meta-order',
  'meta-date',
  'meta-cashier',
  'meta-customer',
  'item-name',
  'item-qty',
  'item-unit-price',
  'item-line-total',
  'item-sku',
  'item-tax-statement',
  'total-subtotal',
  'total-discount',
  'total-taxable-base',
  'total-tax',
  'total-grand-total',
  'total-other',
  'fiscal-qr',
  'footer-tax-registration',
  'footer-notes',
  'footer-closing',
  'footer-license',
  'watermark-text',
] as const;

export type TemplateFieldId = (typeof TEMPLATE_FIELD_IDS)[number];

/** One field of a layout, as the owner left it. */
export interface TemplateField {
  readonly id: TemplateFieldId;
  readonly visible: boolean;
  /**
   * The static text this field prints, where it prints one: the document title,
   * a row label, a column heading, the closing line. Absent means "whatever the
   * document says", which is how a label keeps following the print language.
   */
  readonly text?: string;
  /** Type-size multiplier, 0.6 to 2. Absent means 1. */
  readonly scale?: number;
  readonly bold?: boolean;
}

/** One block of a layout. */
export interface TemplateBlock {
  readonly id: TemplateBlockId;
  readonly visible: boolean;
  readonly fields: readonly TemplateField[];
}

/** A tenant's layout for one printable document. */
export interface TenantPrintTemplate {
  readonly schemaVersion: 1;
  /** The document this layout describes. */
  readonly documentKind: DocumentKind;
  readonly composition: PrintComposition;
  readonly blocks: readonly TemplateBlock[];
  /** Bumped on every save; an editor sends the revision it read. */
  readonly revision: number;
  /** The standard layout version this tenant's layout started from. */
  readonly basedOn: string;
  readonly updatedAt?: string;
  readonly updatedBy?: string;
}

/** How a field is protected, when it is. */
export type FieldProtection = 'always' | 'e-invoicing';

/** What the editor needs to describe one field, and what the model enforces. */
export interface TemplateFieldDefinition {
  readonly id: TemplateFieldId;
  readonly block: TemplateBlockId;
  /** What the editor calls this field, in the owner's language. */
  readonly label: TemplateText;
  /** True when the field prints static text the owner may rewrite. */
  readonly editableText: boolean;
  readonly protection?: FieldProtection;
}

/** What the editor needs to describe one block. */
export interface TemplateBlockDefinition {
  readonly id: TemplateBlockId;
  readonly label: TemplateText;
  /** False when hiding the block would remove something protected. */
  readonly hideable: boolean;
  /**
   * Whether the block is shown in a fresh layout. Absent means shown, which is
   * what every content block wants; the watermark is the exception, because a
   * mark the shop did not ask for is worse than one it has to switch on.
   */
  readonly defaultVisible?: boolean;
}

/** The blocks, in the order a fresh layout draws them. */
export const TEMPLATE_BLOCK_DEFINITIONS: readonly TemplateBlockDefinition[] = [
  { id: 'identity', label: { ar: 'بيانات المتجر', en: 'Shop identity' }, hideable: true },
  { id: 'title', label: { ar: 'عنوان المستند', en: 'Document title' }, hideable: true },
  { id: 'meta', label: { ar: 'بيانات المستند', en: 'Document details' }, hideable: true },
  { id: 'items', label: { ar: 'بنود الفاتورة', en: 'Item lines' }, hideable: true },
  { id: 'totals', label: { ar: 'الإجماليات', en: 'Totals' }, hideable: false },
  // Hideable in itself, and protected by the field inside it for a tenant that
  // reports: a shop with no tax code has no QR to show, and no rule against
  // turning the space into something else.
  { id: 'fiscal-qr', label: { ar: 'الرمز الضريبي', en: 'Fiscal QR' }, hideable: true },
  { id: 'footer', label: { ar: 'التذييل', en: 'Footer' }, hideable: true },
  {
    id: 'watermark',
    label: { ar: 'علامة مائية', en: 'Watermark' },
    hideable: true,
    defaultVisible: false,
  },
];

/**
 * Every field, with the protection rule that makes it non-removable.
 *
 * `total-grand-total` and `total-tax` are always protected: the invoice is a
 * money document and those are the two figures a customer checks with a pen.
 * `footer-tax-registration` and `fiscal-qr` are protected only for a tenant with
 * e-invoicing: a ZATCA invoice without them is not a valid document, while a
 * shop that does not report has no tax number to print and no code to show.
 */
export const TEMPLATE_FIELD_DEFINITIONS: readonly TemplateFieldDefinition[] = [
  { id: 'identity-company-name', block: 'identity', label: { ar: 'اسم المتجر', en: 'Shop name' }, editableText: false },
  { id: 'identity-branch-name', block: 'identity', label: { ar: 'اسم الفرع', en: 'Branch' }, editableText: false },
  { id: 'identity-branch-address', block: 'identity', label: { ar: 'عنوان الفرع', en: 'Branch address' }, editableText: false },
  { id: 'identity-phone', block: 'identity', label: { ar: 'هاتف الفرع', en: 'Branch phone' }, editableText: false },
  { id: 'title-document', block: 'title', label: { ar: 'العنوان', en: 'Title' }, editableText: true },
  { id: 'meta-order', block: 'meta', label: { ar: 'رقم الفاتورة', en: 'Invoice number' }, editableText: true },
  { id: 'meta-date', block: 'meta', label: { ar: 'التاريخ', en: 'Date' }, editableText: true },
  { id: 'meta-cashier', block: 'meta', label: { ar: 'الكاشير', en: 'Cashier' }, editableText: true },
  { id: 'meta-customer', block: 'meta', label: { ar: 'العميل', en: 'Customer' }, editableText: true },
  { id: 'item-name', block: 'items', label: { ar: 'عمود الصنف', en: 'Item column' }, editableText: true },
  { id: 'item-qty', block: 'items', label: { ar: 'عمود الكمية', en: 'Quantity column' }, editableText: true },
  { id: 'item-unit-price', block: 'items', label: { ar: 'عمود السعر', en: 'Price column' }, editableText: true },
  { id: 'item-line-total', block: 'items', label: { ar: 'عمود الإجمالي', en: 'Line total column' }, editableText: true },
  { id: 'item-sku', block: 'items', label: { ar: 'كود الصنف', en: 'Item code' }, editableText: false },
  {
    // The statement an exempt or zero-rated line has to carry. Protected: a
    // layout may move it but not hide it, because a zero-tax line with no
    // explanation is what an inspector reads as an error.
    id: 'item-tax-statement',
    block: 'items',
    label: { ar: 'بيان الإعفاء', en: 'Exemption statement' },
    editableText: false,
    protection: 'always',
  },
  { id: 'total-subtotal', block: 'totals', label: { ar: 'المجموع', en: 'Subtotal' }, editableText: true },
  { id: 'total-discount', block: 'totals', label: { ar: 'الخصم', en: 'Discount' }, editableText: true },
  { id: 'total-taxable-base', block: 'totals', label: { ar: 'الوعاء الضريبي', en: 'Taxable amount' }, editableText: true },
  { id: 'total-tax', block: 'totals', label: { ar: 'الضريبة', en: 'Tax' }, editableText: true, protection: 'always' },
  {
    id: 'total-grand-total',
    block: 'totals',
    label: { ar: 'الإجمالي', en: 'Grand total' },
    editableText: true,
    protection: 'always',
  },
  { id: 'total-other', block: 'totals', label: { ar: 'بنود إجمالية أخرى', en: 'Other total rows' }, editableText: true },
  {
    id: 'fiscal-qr',
    block: 'fiscal-qr',
    label: { ar: 'رمز الاستجابة السريعة', en: 'QR code' },
    editableText: false,
    protection: 'e-invoicing',
  },
  {
    id: 'footer-tax-registration',
    block: 'footer',
    label: { ar: 'الرقم الضريبي', en: 'Tax registration number' },
    editableText: true,
    protection: 'e-invoicing',
  },
  { id: 'footer-notes', block: 'footer', label: { ar: 'ملاحظات', en: 'Notes' }, editableText: true },
  { id: 'footer-closing', block: 'footer', label: { ar: 'سطر الختام', en: 'Closing line' }, editableText: true },
  { id: 'footer-license', block: 'footer', label: { ar: 'سطر الترخيص', en: 'Licence line' }, editableText: false },
  {
    id: 'watermark-text',
    block: 'watermark',
    label: { ar: 'نص العلامة المائية', en: 'Watermark text' },
    editableText: true,
  },
];

const FIELD_DEFINITIONS = new Map(TEMPLATE_FIELD_DEFINITIONS.map((field) => [field.id, field]));
const BLOCK_DEFINITIONS = new Map(TEMPLATE_BLOCK_DEFINITIONS.map((block) => [block.id, block]));

/** The definition of a field, or undefined for a name this build does not know. */
export function fieldDefinition(id: string): TemplateFieldDefinition | undefined {
  return FIELD_DEFINITIONS.get(id as TemplateFieldId);
}

/** The definition of a block, or undefined. */
export function blockDefinition(id: string): TemplateBlockDefinition | undefined {
  return BLOCK_DEFINITIONS.get(id as TemplateBlockId);
}

/** The fields of a block, in the order the model declares them. */
export function fieldsOfBlock(block: TemplateBlockId): readonly TemplateFieldDefinition[] {
  return TEMPLATE_FIELD_DEFINITIONS.filter((field) => field.block === block);
}

/** The size multiplier bounds. Outside them a value is clamped, not rejected. */
export const MIN_FIELD_SCALE = 0.6;
export const MAX_FIELD_SCALE = 2;

/** What a tenant's tax situation protects. */
export interface TemplateProtectionContext {
  /** True when the tenant reports to the tax authority (e-invoicing on). */
  readonly eInvoicingEnabled: boolean;
}

/** True when this field may not be hidden under the given rules. */
export function isFieldProtected(id: TemplateFieldId, context: TemplateProtectionContext): boolean {
  const protection = FIELD_DEFINITIONS.get(id)?.protection;
  if (!protection) return false;
  return protection === 'always' || context.eInvoicingEnabled;
}

/** True when this block may not be hidden under the given rules. */
export function isBlockProtected(id: TemplateBlockId, context: TemplateProtectionContext): boolean {
  const definition = BLOCK_DEFINITIONS.get(id);
  if (!definition) return false;
  if (!definition.hideable) return true;
  // A block is also protected when it holds a protected field: hiding it would
  // hide the field, and the field's own rule is the one that matters.
  return fieldsOfBlock(id).some((field) => isFieldProtected(field.id, context));
}

/** Why a stored layout was changed, or refused. Never thrown at the owner. */
export interface TemplateViolation {
  readonly code:
    | 'protected-field-hidden'
    | 'protected-block-hidden'
    | 'field-restored'
    | 'block-restored'
    | 'unknown-field'
    | 'unknown-block'
    | 'duplicate-block'
    | 'scale-out-of-range'
    | 'template-unreadable'
    | 'revision-mismatch';
  readonly message: TemplateText;
  readonly block?: TemplateBlockId;
  readonly field?: TemplateFieldId;
}

function violation(
  code: TemplateViolation['code'],
  message: TemplateText,
  target: { block?: TemplateBlockId; field?: TemplateFieldId } = {},
): TemplateViolation {
  return { code, message, ...target };
}

/** The standard layout: every field shown, at its normal size. */
export function defaultTenantPrintTemplate(
  documentKind: DocumentKind = 'invoice-a4',
  composition: PrintComposition = 'centred',
): TenantPrintTemplate {
  return {
    schemaVersion: 1,
    documentKind,
    composition,
    revision: 0,
    basedOn: SHIPPED_TEMPLATE_VERSION,
    blocks: TEMPLATE_BLOCK_DEFINITIONS.map((block) => ({
      id: block.id,
      visible: block.defaultVisible ?? true,
      fields: fieldsOfBlock(block.id).map((field) => ({ id: field.id, visible: true })),
    })),
  };
}

function clampScale(scale: number): number {
  return Math.min(MAX_FIELD_SCALE, Math.max(MIN_FIELD_SCALE, scale));
}

/**
 * The clamp itself, exported so the render path applies the same bounds as the
 * editor. A template ships as a file that can be edited in an external designer,
 * so the value that reaches a renderer is data, not a value this code produced.
 */
export function clampFieldScale(scale: number | undefined): number | undefined {
  if (scale === undefined || !Number.isFinite(scale)) return undefined;
  return clampScale(scale);
}

function readBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

function readText(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** Merges one stored field over its definition, reporting what had to change. */
function normaliseField(
  stored: Record<string, unknown>,
  definition: TemplateFieldDefinition,
  context: TemplateProtectionContext,
  violations: TemplateViolation[],
): TemplateField {
  const visible = readBoolean(stored.visible) ?? true;
  const scale = typeof stored.scale === 'number' && Number.isFinite(stored.scale) ? stored.scale : undefined;
  const field: TemplateField = {
    id: definition.id,
    visible,
    ...(readText(stored.text) !== undefined ? { text: readText(stored.text) } : {}),
    ...(scale !== undefined ? { scale: clampScale(scale) } : {}),
    ...(readBoolean(stored.bold) !== undefined ? { bold: readBoolean(stored.bold) } : {}),
  };
  if (scale !== undefined && scale !== clampScale(scale)) {
    violations.push(
      violation(
        'scale-out-of-range',
        {
          ar: `حجم "${definition.label.ar}" كان خارج الحد المسموح، وتم ضبطه على ${clampScale(scale)}.`,
          en: `The size of "${definition.label.en}" was outside the allowed range and was set to ${clampScale(scale)}.`,
        },
        { block: definition.block, field: definition.id },
      ),
    );
  }
  if (!field.visible && isFieldProtected(definition.id, context)) {
    violations.push(
      violation(
        'protected-field-hidden',
        {
          ar: `لا يمكن إخفاء "${definition.label.ar}" في هذا المستند، وتمت إعادته.`,
          en: `"${definition.label.en}" cannot be removed from this document, so it was put back.`,
        },
        { block: definition.block, field: definition.id },
      ),
    );
    return { ...field, visible: true };
  }
  return field;
}

function normaliseBlock(
  id: TemplateBlockId,
  stored: Record<string, unknown>,
  context: TemplateProtectionContext,
  violations: TemplateViolation[],
): TemplateBlock {
  const definition = BLOCK_DEFINITIONS.get(id) as TemplateBlockDefinition;
  const storedFields = Array.isArray(stored.fields) ? stored.fields : [];
  const byId = new Map<string, Record<string, unknown>>();
  for (const entry of storedFields) {
    const field = asRecord(entry);
    const fieldId = field ? readText(field.id) : undefined;
    if (!field || !fieldId) continue;
    const fieldDefinition = FIELD_DEFINITIONS.get(fieldId as TemplateFieldId);
    if (!fieldDefinition || fieldDefinition.block !== id) {
      violations.push(
        violation('unknown-field', {
          ar: `تم تجاهل حقل غير معروف في القسم "${definition.label.ar}" (${fieldId}).`,
          en: `A field this version does not know (${fieldId}) was ignored in the "${definition.label.en}" section.`,
        }),
      );
      continue;
    }
    byId.set(fieldId, field);
  }

  const fields: TemplateField[] = [];
  for (const fieldDefinition of fieldsOfBlock(id)) {
    const field = byId.get(fieldDefinition.id);
    if (!field) {
      // A field added by a newer version of the application: shown, because a
      // layout that predates it never expressed an opinion about it.
      if (storedFields.length > 0) {
        violations.push(
          violation('field-restored', {
            ar: `تمت إضافة "${fieldDefinition.label.ar}" لأنه غير موجود في القالب المحفوظ.`,
            en: `"${fieldDefinition.label.en}" was added because the saved layout did not have it.`,
          }),
        );
      }
      fields.push({ id: fieldDefinition.id, visible: true });
      continue;
    }
    fields.push(normaliseField(field, fieldDefinition, context, violations));
  }

  const visible = readBoolean(stored.visible) ?? true;
  if (!visible && isBlockProtected(id, context)) {
    violations.push(
      violation('protected-block-hidden', {
        ar: `لا يمكن إخفاء قسم "${definition.label.ar}" في هذا المستند، وتمت إعادته.`,
        en: `The "${definition.label.en}" section cannot be removed from this document, so it was put back.`,
      }),
    );
    return { id, visible: true, fields };
  }
  return { id, visible, fields };
}

/**
 * Reads a stored layout into a usable one, keeping every choice it can and
 * repairing the ones it must. Never throws: an unreadable layout becomes the
 * standard one with the reason attached.
 */
export function normaliseTenantPrintTemplate(
  stored: unknown,
  context: TemplateProtectionContext,
): { template: TenantPrintTemplate; violations: TemplateViolation[] } {
  const violations: TemplateViolation[] = [];
  const source = asRecord(stored);
  const fallback = defaultTenantPrintTemplate();

  if (!source) {
    violations.push(
      violation('template-unreadable', {
        ar: 'القالب المحفوظ غير مقروء، وتم استخدام القالب القياسي.',
        en: 'The saved layout could not be read, so the standard layout was used.',
      }),
    );
    return { template: fallback, violations };
  }

  const storedBlocks = Array.isArray(source.blocks) ? source.blocks : [];
  const byId = new Map<string, Record<string, unknown>>();
  for (const entry of storedBlocks) {
    const block = asRecord(entry);
    const id = block ? readText(block.id) : undefined;
    if (!block || !id) continue;
    if (!BLOCK_DEFINITIONS.has(id as TemplateBlockId)) {
      violations.push(
        violation('unknown-block', {
          ar: `تم تجاهل قسم غير معروف في القالب المحفوظ (${id}).`,
          en: `A section this version does not know (${id}) was ignored.`,
        }),
      );
      continue;
    }
    if (byId.has(id)) {
      violations.push(
        violation('duplicate-block', {
          ar: `تكرر القسم "${BLOCK_DEFINITIONS.get(id as TemplateBlockId)?.label.ar}" في القالب المحفوظ، وتم استخدام الأول.`,
          en: `The section "${BLOCK_DEFINITIONS.get(id as TemplateBlockId)?.label.en}" appeared twice; the first was used.`,
        }),
      );
      continue;
    }
    byId.set(id, block);
  }

  const blocks: TemplateBlock[] = [];
  // Stored order first, so a reordering the owner made is kept...
  for (const [id, block] of byId) {
    blocks.push(normaliseBlock(id as TemplateBlockId, block, context, violations));
  }
  // ...then any block the application has gained since the layout was saved.
  for (const definition of TEMPLATE_BLOCK_DEFINITIONS) {
    if (byId.has(definition.id)) continue;
    violations.push(
      violation('block-restored', {
        ar: `تمت إضافة قسم "${definition.label.ar}" لأنه غير موجود في القالب المحفوظ.`,
        en: `The "${definition.label.en}" section was added because the saved layout did not have it.`,
      }),
    );
    blocks.push({
      id: definition.id,
      // A block gained on upgrade arrives as the standard layout shows it, so a
      // shop that never chose a watermark does not get one by upgrading.
      visible: definition.defaultVisible ?? true,
      fields: fieldsOfBlock(definition.id).map((field) => ({ id: field.id, visible: true })),
    });
  }

  const composition: PrintComposition = source.composition === 'split' ? 'split' : 'centred';
  return {
    template: {
      schemaVersion: 1,
      documentKind: (readText(source.documentKind) as DocumentKind) ?? 'invoice-a4',
      composition,
      revision: typeof source.revision === 'number' && Number.isFinite(source.revision) ? source.revision : 0,
      basedOn: readText(source.basedOn) ?? SHIPPED_TEMPLATE_VERSION,
      ...(readText(source.updatedAt) ? { updatedAt: readText(source.updatedAt) } : {}),
      ...(readText(source.updatedBy) ? { updatedBy: readText(source.updatedBy) } : {}),
      blocks,
    },
    violations,
  };
}

/** What a caller may change in one edit. Every operation is one owner's click. */
export type TemplateEditOperation =
  | {
      readonly type: 'set-field-visible';
      readonly block: TemplateBlockId;
      readonly field: TemplateFieldId;
      readonly visible: boolean;
    }
  | { readonly type: 'set-field-text'; readonly block: TemplateBlockId; readonly field: TemplateFieldId; readonly text: string }
  | { readonly type: 'set-field-scale'; readonly block: TemplateBlockId; readonly field: TemplateFieldId; readonly scale: number }
  | { readonly type: 'set-field-bold'; readonly block: TemplateBlockId; readonly field: TemplateFieldId; readonly bold: boolean }
  | { readonly type: 'set-block-visible'; readonly block: TemplateBlockId; readonly visible: boolean }
  | { readonly type: 'move-block'; readonly block: TemplateBlockId; readonly toIndex: number }
  | { readonly type: 'set-composition'; readonly composition: PrintComposition };

export interface TemplateEditResult {
  readonly template: TenantPrintTemplate;
  /** False when the edit was refused, so the caller can keep the screen still. */
  readonly changed: boolean;
  readonly violations: readonly TemplateViolation[];
}

function replaceField(
  template: TenantPrintTemplate,
  blockId: TemplateBlockId,
  fieldId: TemplateFieldId,
  change: (field: TemplateField) => TemplateField,
): TenantPrintTemplate {
  return {
    ...template,
    blocks: template.blocks.map((block) =>
      block.id !== blockId
        ? block
        : { ...block, fields: block.fields.map((field) => (field.id !== fieldId ? field : change(field))) },
    ),
  };
}

/**
 * Applies one edit.
 *
 * A refused edit returns the template unchanged with the reason: the owner's
 * click on a protected field's eye is answered with "this cannot be removed",
 * not with a saved layout that quietly differs from the screen.
 */
export function applyTemplateEdit(
  template: TenantPrintTemplate,
  operation: TemplateEditOperation,
  context: TemplateProtectionContext,
): TemplateEditResult {
  const unchanged = (violations: TemplateViolation[] = []): TemplateEditResult => ({
    template,
    changed: false,
    violations,
  });

  switch (operation.type) {
    case 'set-field-visible': {
      const definition = FIELD_DEFINITIONS.get(operation.field);
      if (!definition || definition.block !== operation.block) return unchanged();
      if (!operation.visible && isFieldProtected(operation.field, context)) {
        return unchanged([
          violation(
            'protected-field-hidden',
            {
              ar: `لا يمكن إزالة "${definition.label.ar}" من هذا المستند.`,
              en: `"${definition.label.en}" cannot be removed from this document.`,
            },
            { block: operation.block, field: operation.field },
          ),
        ]);
      }
      return {
        template: replaceField(template, operation.block, operation.field, (field) => ({
          ...field,
          visible: operation.visible,
        })),
        changed: true,
        violations: [],
      };
    }

    case 'set-field-text': {
      const definition = FIELD_DEFINITIONS.get(operation.field);
      if (!definition || definition.block !== operation.block) return unchanged();
      if (!definition.editableText) return unchanged();
      const text = operation.text.trim();
      return {
        template: replaceField(template, operation.block, operation.field, (field) => {
          const { text: _previous, ...rest } = field;
          return text === '' ? { ...rest } : { ...rest, text };
        }),
        changed: true,
        violations: [],
      };
    }

    case 'set-field-scale': {
      const definition = FIELD_DEFINITIONS.get(operation.field);
      if (!definition || definition.block !== operation.block) return unchanged();
      const scale = clampScale(operation.scale);
      return {
        template: replaceField(template, operation.block, operation.field, (field) => ({ ...field, scale })),
        changed: true,
        violations:
          scale === operation.scale
            ? []
            : [
                violation(
                  'scale-out-of-range',
                  {
                    ar: `أقصى حجم مسموح هو ${MAX_FIELD_SCALE} وأصغره ${MIN_FIELD_SCALE}.`,
                    en: `The size range is ${MIN_FIELD_SCALE} to ${MAX_FIELD_SCALE}.`,
                  },
                  { block: operation.block, field: operation.field },
                ),
              ],
      };
    }

    case 'set-field-bold': {
      const definition = FIELD_DEFINITIONS.get(operation.field);
      if (!definition || definition.block !== operation.block) return unchanged();
      return {
        template: replaceField(template, operation.block, operation.field, (field) => ({
          ...field,
          bold: operation.bold,
        })),
        changed: true,
        violations: [],
      };
    }

    case 'set-block-visible': {
      const definition = BLOCK_DEFINITIONS.get(operation.block);
      if (!definition) return unchanged();
      if (!operation.visible && isBlockProtected(operation.block, context)) {
        return unchanged([
          violation(
            'protected-block-hidden',
            {
              ar: `لا يمكن إخفاء قسم "${definition.label.ar}" من هذا المستند.`,
              en: `The "${definition.label.en}" section cannot be removed from this document.`,
            },
            { block: operation.block },
          ),
        ]);
      }
      return {
        template: {
          ...template,
          blocks: template.blocks.map((block) =>
            block.id === operation.block ? { ...block, visible: operation.visible } : block,
          ),
        },
        changed: true,
        violations: [],
      };
    }

    case 'move-block': {
      const index = template.blocks.findIndex((block) => block.id === operation.block);
      if (index < 0) return unchanged();
      const target = Math.max(0, Math.min(template.blocks.length - 1, operation.toIndex));
      if (target === index) return unchanged();
      const blocks = [...template.blocks];
      const [moved] = blocks.splice(index, 1);
      blocks.splice(target, 0, moved);
      return { template: { ...template, blocks }, changed: true, violations: [] };
    }

    case 'set-composition':
      return {
        template: { ...template, composition: operation.composition },
        changed: true,
        violations: [],
      };
  }
}

/** Where a layout came from, for a screen that has to explain itself. */
export type TemplateSource = 'tenant' | 'default';

/** A newer standard layout the shop may move to, without losing its own. */
export interface TemplateUpgradeOffer {
  /** The standard version this build ships. */
  readonly shippedVersion: string;
  /** The version the tenant's layout started from. */
  readonly basedOnVersion: string;
  readonly message: TemplateText;
}

export interface ResolvedTenantPrintTemplate {
  readonly template: TenantPrintTemplate;
  readonly source: TemplateSource;
  /** Why the standard layout was used instead of the saved one, in plain words. */
  readonly fallbackReason?: TemplateText;
  readonly violations: readonly TemplateViolation[];
  /**
   * Present when an upgrade ships a different standard layout than the one this
   * tenant's layout was built on. The shop keeps its layout; this is the offer,
   * not a replacement.
   */
  readonly upgrade?: TemplateUpgradeOffer;
}

/**
 * The layout to print with: the tenant's, or the standard one.
 *
 * A tenant that has never edited anything prints the standard layout and is not
 * told about it. A tenant whose saved layout could not be used prints the
 * standard layout and is told why, once, in the panel — never at the counter,
 * and never as a failed print. A tenant whose layout predates a newer standard
 * keeps its layout and is offered the new one.
 */
export function resolveTenantPrintTemplate(input: {
  readonly stored: unknown;
  readonly context: TemplateProtectionContext;
  readonly documentKind?: DocumentKind;
  readonly composition?: PrintComposition;
  readonly shippedVersion?: string;
}): ResolvedTenantPrintTemplate {
  const shippedVersion = input.shippedVersion ?? SHIPPED_TEMPLATE_VERSION;
  const standard = defaultTenantPrintTemplate(
    input.documentKind ?? 'invoice-a4',
    input.composition ?? 'centred',
  );
  if (input.stored === null || input.stored === undefined) {
    return { template: standard, source: 'default', violations: [] };
  }
  const { template, violations } = normaliseTenantPrintTemplate(input.stored, input.context);
  const unreadable = violations.find((entry) => entry.code === 'template-unreadable');
  if (unreadable) {
    return {
      template: standard,
      source: 'default',
      fallbackReason: unreadable.message,
      violations,
    };
  }
  const upgrade: TemplateUpgradeOffer | undefined =
    template.basedOn === shippedVersion
      ? undefined
      : {
          shippedVersion,
          basedOnVersion: template.basedOn,
          message: {
            ar: 'يوجد تخطيط قياسي أحدث مع هذا الإصدار. تخطيطك الحالي محفوظ كما هو، ويمكنك معاينة الجديد والاحتفاظ به إن أردت.',
            en: 'This version ships a newer standard layout. Your layout is kept as it is; you can preview the new one and keep it if you prefer it.',
          },
        };
  return { template, source: 'tenant', violations, ...(upgrade ? { upgrade } : {}) };
}

/** The standard layout, as a tenant's own copy of it, for "start over". */
export function templateFromShippedStandard(
  documentKind: DocumentKind = 'invoice-a4',
  composition: PrintComposition = 'centred',
  shippedVersion: string = SHIPPED_TEMPLATE_VERSION,
): TenantPrintTemplate {
  return { ...defaultTenantPrintTemplate(documentKind, composition), basedOn: shippedVersion };
}

/** Reads a layout stored as JSON text (the shape a settings row keeps). */
export function parseStoredTenantPrintTemplate(json: string | null | undefined): unknown {
  if (!json) return null;
  try {
    return JSON.parse(json) as unknown;
  } catch {
    return undefined;
  }
}
