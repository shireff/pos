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
import { translate, useLocale } from '../i18n';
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


function label(definition: { readonly label: { readonly ar: string; readonly en: string } }, locale: 'ar' | 'en'): string {
  return locale === 'ar' ? definition.label.ar : definition.label.en;
}

/**
 * Every dictionary key this editor uses.
 *
 * Exported so a test can prove each one exists in both languages: a key that is
 * missing renders as its own dotted name to the owner, and a screen that says
 * `printing.editor.title` is worse than one that says nothing.
 */
export const PRINT_EDITOR_KEYS = [
  'title',
  'subtitle',
  'preview',
  'save',
  'saving',
  'reset',
  'blocks',
  'up',
  'down',
  'show',
  'hide',
  'size',
  'smaller',
  'larger',
  'locked',
  'upgradeTitle',
  'upgradeAction',
  'nothing',
  'unsaved',
  'composition',
  'centred',
  'split',
  'edited',
] as const;

export type PrintEditorKey = (typeof PRINT_EDITOR_KEYS)[number];

/** The editor's own words, from the product dictionary rather than a local table. */
function t(locale: 'ar' | 'en', key: PrintEditorKey): string {
  return translate(locale, `printing.editor.${key}`);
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
  const locked = isFieldProtected(field.id, protection);
  const scale = field.scale ?? 1;
  const inputId = `field-text-${field.id}`;

  return (
    <div className={`pt-field${field.visible ? '' : ' pt-field--hidden'}`}>
      <label className="pt-field__toggle" title={locked ? t(locale, 'locked') : field.visible ? t(locale, 'hide') : t(locale, 'show')}>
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
        {locked ? <span className="pt-lock" aria-label={t(locale, 'locked')}>{'🔒'}</span> : null}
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
            placeholder={t(locale, 'edited')}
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
          aria-label={t(locale, 'smaller')}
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
        <span aria-label={t(locale, 'size')}>{scale.toFixed(1)}×</span>
        <button
          type="button"
          aria-label={t(locale, 'larger')}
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
  const app = useLocale();
  const locale = props.locale ?? app.locale;
  const preview = useMemo(() => props.renderPreview(props.template), [props.renderPreview, props.template]);

  return (
    <section className="pt-editor" dir={locale === 'ar' ? 'rtl' : 'ltr'}>
      <header className="pt-editor__head">
        <div>
          <h2>{t(locale, 'title')}</h2>
          <p className="pt-editor__hint">{t(locale, 'subtitle')}</p>
        </div>
        <div className="pt-editor__actions">
          {props.onReset ? (
            <button type="button" className="pt-button pt-button--ghost" onClick={props.onReset}>
              {t(locale, 'reset')}
            </button>
          ) : null}
          {props.onSave ? (
            <button
              type="button"
              className="pt-button"
              onClick={props.onSave}
              disabled={props.saving === true || props.dirty === false}
            >
              {props.saving ? t(locale, 'saving') : t(locale, 'save')}
            </button>
          ) : null}
        </div>
      </header>

      {props.upgrade ? (
        <div className="pt-upgrade">
          <span>{t(locale, 'upgradeTitle')}</span>
          {props.onAdoptShipped ? (
            <button type="button" className="pt-button pt-button--ghost" onClick={props.onAdoptShipped}>
              {t(locale, 'upgradeAction')}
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
          <h3>{t(locale, 'blocks')}</h3>
          <div className="pt-composition">
            <span>{t(locale, 'composition')}</span>
            <label>
              <input
                type="radio"
                name="pt-composition"
                checked={props.template.composition === 'centred'}
                onChange={() => props.onChange({ type: 'set-composition', composition: 'centred' })}
              />
              {t(locale, 'centred')}
            </label>
            <label>
              <input
                type="radio"
                name="pt-composition"
                checked={props.template.composition === 'split'}
                onChange={() => props.onChange({ type: 'set-composition', composition: 'split' })}
              />
              {t(locale, 'split')}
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
                      aria-label={t(locale, 'up')}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      onClick={() => props.onChange({ type: 'move-block', block: block.id, toIndex: index + 1 })}
                      disabled={index === props.template.blocks.length - 1}
                      aria-label={t(locale, 'down')}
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
          <h3>{t(locale, 'preview')}</h3>
          <iframe
            className="pt-preview__frame"
            title={t(locale, 'preview')}
            srcDoc={preview}
            sandbox="allow-same-origin"
          />
          <p className="pt-editor__hint">{props.dirty ? t(locale, 'unsaved') : t(locale, 'nothing')}</p>
        </div>
      </div>
    </section>
  );
}

export default PrintTemplateEditor;
