/**
 * The layout editor: the owner's list of blocks and fields, with the invoice
 * beside it (Printing.md §1.5).
 *
 * One component, used by the master panel on the web and by a tenant's own
 * settings screen, because it edits a model rather than a screen: it is handed
 * the tenant's layout, reports the one operation the owner just performed, and
 * draws the preview the caller renders from the same model. It holds no copy of
 * the layout and saves nothing itself, so both callers write to the store they
 * can reach and neither can drift from the other.
 *
 * The protection rule is not enforced here. Fields the model protects come back
 * with `protection` set, this screen shows them locked and says why, and the model
 * still refuses the edit if a caller sends one anyway. A screen is a convenience;
 * the model is the contract.
 */
import { useMemo } from 'react';
import {
  blockDefinition,
  fieldDefinition,
  isBlockProtected,
  isFieldProtected,
  MAX_FIELD_SCALE,
  MIN_FIELD_SCALE,
  type TemplateBlock,
  type TemplateEditOperation,
  type TemplateField,
  type TemplateFieldDefinition,
  type TemplateProtectionContext,
  type TemplateUpgradeOffer,
  type TemplateViolation,
  type TenantPrintTemplate,
} from '@packages/domain-printing';

export interface PrintTemplateEditorProps {
  readonly template: TenantPrintTemplate;
  readonly protection: TemplateProtectionContext;
  /** One operation at a time, so a save is always the owner's last click. */
  readonly onChange: (operation: TemplateEditOperation) => void;
  /** What the model repaired or refused, in the owner's language. */
  readonly violations?: readonly TemplateViolation[];
  /** A newer standard layout the app ships, offered rather than applied. */
  readonly upgrade?: TemplateUpgradeOffer;
  readonly onAdoptShipped?: () => void;
  readonly locale?: 'ar' | 'en';
  /** Renders the preview HTML for a layout. Same model, so it cannot disagree. */
  readonly renderPreview: (template: TenantPrintTemplate) => string;
  readonly onSave?: () => void;
  readonly onReset?: () => void;
  readonly dirty?: boolean;
  readonly saving?: boolean;
  readonly error?: string | null;
}

const TEXT = {
  ar: {
    title: 'تخطيط الفاتورة',
    subtitle: 'كل ما تغيّره هنا يُطبَّق على فواتير هذا العميل وحده.',
    preview: 'معاينة',
    save: 'حفظ',
    saving: 'جارٍ الحفظ…',
    reset: 'استعادة التخطيط القياسي',
    blocks: 'الأقسام',
    up: 'أعلى',
    down: 'أسفل',
    show: 'إظهار',
    hide: 'إخفاء',
    size: 'الحجم',
    smaller: 'أصغر',
    larger: 'أكبر',
    locked: 'لا يمكن إزالة هذا العنصر',
    protectedHint: 'مطلوب في المستند الضريبي',
    upgradeTitle: 'يوجد تخطيط قياسي أحدث',
    upgradeAction: 'معاينة التخطيط الجديد',
    nothing: 'لا توجد تغييرات غير محفوظة.',
    unsaved: 'تغييرات غير محفوظة.',
    composition: 'شكل الصفحة',
    centred: 'في الوسط',
    split: 'على الجانب',
    edited: 'معدّل',
  },
  en: {
    title: 'Invoice layout',
    subtitle: 'Everything you change here applies to this client only.',
    preview: 'Preview',
    save: 'Save',
    saving: 'Saving…',
    reset: 'Back to the standard layout',
    blocks: 'Sections',
    up: 'Up',
    down: 'Down',
    show: 'Show',
    hide: 'Hide',
    size: 'Size',
    smaller: 'Smaller',
    larger: 'Larger',
    locked: 'This cannot be removed',
    protectedHint: 'required on a tax document',
    upgradeTitle: 'A newer standard layout is available',
    upgradeAction: 'Preview the new layout',
    nothing: 'No unsaved changes.',
    unsaved: 'Unsaved changes.',
    composition: 'Page composition',
    centred: 'Centred',
    split: 'Split',
    edited: 'edited',
  },
} as const;

function label(definition: { readonly label: { readonly ar: string; readonly en: string } }, locale: 'ar' | 'en'): string {
  return locale === 'ar' ? definition.label.ar : definition.label.en;
}

/** One field: the eye, the words, the size. */
function FieldRow({
  block,
  field,
  definition,
  protection,
  locale,
  onChange,
}: {
  block: TemplateBlock;
  field: TemplateField;
  definition: TemplateFieldDefinition;
  protection: TemplateProtectionContext;
  locale: 'ar' | 'en';
  onChange: (operation: TemplateEditOperation) => void;
}): JSX.Element {
  const text = TEXT[locale];
  const locked = isFieldProtected(field.id, protection);
  const scale = field.scale ?? 1;
  const inputId = `field-text-${field.id}`;

  return (
    <div className={`pt-field${field.visible ? '' : ' pt-field--hidden'}`}>
      <label className="pt-field__toggle" title={locked ? text.locked : field.visible ? text.hide : text.show}>
        <input
          type="checkbox"
          checked={field.visible}
          disabled={locked}
          onChange={(event) =>
            onChange({
              type: 'set-field-visible',
              block: block.id,
              field: field.id,
              visible: event.target.checked,
            })
          }
        />
        <span>{label(definition, locale)}</span>
        {locked ? <span className="pt-lock" aria-label={text.locked}>{'🔒'}</span> : null}
      </label>

      {definition.editableText ? (
        <div className="pt-field__text">
          <label htmlFor={inputId} className="pt-visually-hidden">
            {label(definition, locale)}
          </label>
          <input
            id={inputId}
            type="text"
            dir={locale === 'ar' ? 'rtl' : 'ltr'}
            placeholder={text.edited}
            value={field.text ?? ''}
            onChange={(event) =>
              onChange({
                type: 'set-field-text',
                block: block.id,
                field: field.id,
                text: event.target.value,
              })
            }
          />
        </div>
      ) : null}

      <div className="pt-field__size">
        <button
          type="button"
          aria-label={text.smaller}
          disabled={scale <= MIN_FIELD_SCALE}
          onClick={() =>
            onChange({
              type: 'set-field-scale',
              block: block.id,
              field: field.id,
              scale: Math.max(MIN_FIELD_SCALE, Math.round((scale - 0.1) * 10) / 10),
            })
          }
        >
          A−
        </button>
        <span aria-label={text.size}>{scale.toFixed(1)}×</span>
        <button
          type="button"
          aria-label={text.larger}
          disabled={scale >= MAX_FIELD_SCALE}
          onClick={() =>
            onChange({
              type: 'set-field-scale',
              block: block.id,
              field: field.id,
              scale: Math.min(MAX_FIELD_SCALE, Math.round((scale + 0.1) * 10) / 10),
            })
          }
        >
          A+
        </button>
      </div>
    </div>
  );
}

/** The editor. */
export function PrintTemplateEditor(props: PrintTemplateEditorProps): JSX.Element {
  const locale = props.locale ?? 'ar';
  const text = TEXT[locale];
  const preview = useMemo(() => props.renderPreview(props.template), [props.renderPreview, props.template]);

  return (
    <section className="pt-editor" dir={locale === 'ar' ? 'rtl' : 'ltr'}>
      <header className="pt-editor__head">
        <div>
          <h2>{text.title}</h2>
          <p className="pt-editor__hint">{text.subtitle}</p>
        </div>
        <div className="pt-editor__actions">
          {props.onReset ? (
            <button type="button" className="pt-button pt-button--ghost" onClick={props.onReset}>
              {text.reset}
            </button>
          ) : null}
          {props.onSave ? (
            <button
              type="button"
              className="pt-button"
              onClick={props.onSave}
              disabled={props.saving === true || props.dirty === false}
            >
              {props.saving ? text.saving : text.save}
            </button>
          ) : null}
        </div>
      </header>

      {props.upgrade ? (
        <div className="pt-upgrade">
          <span>{text.upgradeTitle}</span>
          {props.onAdoptShipped ? (
            <button type="button" className="pt-button pt-button--ghost" onClick={props.onAdoptShipped}>
              {text.upgradeAction}
            </button>
          ) : null}
        </div>
      ) : null}

      {props.violations && props.violations.length > 0 ? (
        <ul className="pt-violations">
          {props.violations.map((entry, index) => (
            <li key={`${entry.code}-${index}`}>{locale === 'ar' ? entry.message.ar : entry.message.en}</li>
          ))}
        </ul>
      ) : null}

      {props.error ? <p className="pt-error">{props.error}</p> : null}

      <div className="pt-editor__body">
        <div className="pt-blocks">
          <h3>{text.blocks}</h3>
          <div className="pt-composition">
            <span>{text.composition}</span>
            <label>
              <input
                type="radio"
                name="pt-composition"
                checked={props.template.composition === 'centred'}
                onChange={() => props.onChange({ type: 'set-composition', composition: 'centred' })}
              />
              {text.centred}
            </label>
            <label>
              <input
                type="radio"
                name="pt-composition"
                checked={props.template.composition === 'split'}
                onChange={() => props.onChange({ type: 'set-composition', composition: 'split' })}
              />
              {text.split}
            </label>
          </div>

          {props.template.blocks.map((block, index) => {
            const definition = blockDefinition(block.id);
            if (!definition) return null;
            const locked = isBlockProtected(block.id, props.protection);
            return (
              <details key={block.id} className="pt-block" open={block.id === 'totals'}>
                <summary>
                  <label onClick={(event) => event.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={block.visible}
                      disabled={locked}
                      onChange={(event) =>
                        props.onChange({
                          type: 'set-block-visible',
                          block: block.id,
                          visible: event.target.checked,
                        })
                      }
                    />
                    <span>{label(definition, locale)}</span>
                    {locked ? <span className="pt-lock">{'🔒'}</span> : null}
                  </label>
                  <span className="pt-block__move">
                    <button
                      type="button"
                      onClick={() => props.onChange({ type: 'move-block', block: block.id, toIndex: index - 1 })}
                      disabled={index === 0}
                      aria-label={text.up}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      onClick={() => props.onChange({ type: 'move-block', block: block.id, toIndex: index + 1 })}
                      disabled={index === props.template.blocks.length - 1}
                      aria-label={text.down}
                    >
                      ↓
                    </button>
                  </span>
                </summary>
                {block.fields.map((field) => {
                  const fieldDef = fieldDefinition(field.id);
                  if (!fieldDef) return null;
                  return (
                    <FieldRow
                      key={field.id}
                      block={block}
                      field={field}
                      definition={fieldDef}
                      protection={props.protection}
                      locale={locale}
                      onChange={props.onChange}
                    />
                  );
                })}
              </details>
            );
          })}
        </div>

        <div className="pt-preview">
          <h3>{text.preview}</h3>
          <iframe
            className="pt-preview__frame"
            title={text.preview}
            srcDoc={preview}
            sandbox="allow-same-origin"
          />
          <p className="pt-editor__hint">{props.dirty ? text.unsaved : text.nothing}</p>
        </div>
      </div>
    </section>
  );
}

export default PrintTemplateEditor;
