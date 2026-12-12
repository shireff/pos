/**
 * The invoice-layout card of the master panel (Printing.md §1.5).
 *
 * The panel is where a client's layout is edited on the web. It owns nothing but
 * the fetch and the save: the layout itself, the edit operations, the protection
 * rules and the preview all come from the printing domain and the shared editor,
 * which is the same component a shop's own settings screen renders. One model,
 * two places to reach it.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  applyTemplateEdit,
  type TemplateEditOperation,
  type TemplateViolation,
  type TenantPrintTemplate,
} from '@packages/domain-printing';
import { PrintTemplateEditor, createInvoicePreviewRenderer } from '@packages/ui-components';
import {
  getPrintTemplate,
  resetPrintTemplate,
  savePrintTemplate,
  toApiError,
  type ApiError,
  type PrintTemplateView,
} from './api';

export function PrintLayoutEditor({ companyId, onSaved }: { companyId: string; onSaved: (message: string) => void }) {
  const [view, setView] = useState<PrintTemplateView | null>(null);
  const [draft, setDraft] = useState<TenantPrintTemplate | null>(null);
  const [violations, setViolations] = useState<readonly TemplateViolation[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);

  // The preview is the client's page, so it is built from the client's market:
  // its currency and its printing language. Until the layout has loaded there is
  // no client to draw, and the panel shows its loading line instead of guessing.
  const preview = useMemo(
    () =>
      view
        ? createInvoicePreviewRenderer({ locale: view.locale, currencyCode: view.currencyCode })
        : null,
    [view],
  );
  // The Arabic face arrives a moment after the first paint; re-rendering then is
  // what turns the preview from a layout sketch into the printed page.
  const [, setFontLoaded] = useState(false);
  useEffect(() => {
    if (!preview) return;
    let live = true;
    void preview.ready.then(() => {
      if (live) setFontLoaded(true);
    });
    return () => {
      live = false;
    };
  }, [preview]);

  const load = useCallback(async () => {
    try {
      const loaded = await getPrintTemplate(companyId);
      setView(loaded);
      setDraft(loaded.template);
      setViolations(loaded.violations);
      setDirty(false);
      setError(null);
    } catch (caught) {
      setError(toApiError(caught).message);
    }
  }, [companyId]);

  useEffect(() => {
    void load();
  }, [load]);

  const onChange = (operation: TemplateEditOperation) => {
    if (!draft) return;
    const result = applyTemplateEdit(draft, operation, { eInvoicingEnabled: view?.eInvoicingEnabled ?? false });
    setViolations(result.violations);
    if (!result.changed) return;
    setDraft(result.template);
    setDirty(true);
  };

  const save = async () => {
    if (!draft || !view) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await savePrintTemplate(companyId, draft, view.revision);
      setView(saved);
      setDraft(saved.template);
      setViolations(saved.violations);
      setDirty(false);
      onSaved(
        saved.violations.length === 0
          ? `Invoice layout saved (revision ${saved.revision}).`
          : `Invoice layout saved (revision ${saved.revision}) with ${saved.violations.length} correction(s) the model had to make.`,
      );
    } catch (caught) {
      const apiError: ApiError = toApiError(caught);
      setError(
        apiError.status === 409
          ? 'Someone else changed this client\'s layout while you were editing. Reloaded their version below; your change was not saved.'
          : apiError.message,
      );
      if (apiError.status === 409) await load();
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    if (!view) return;
    setBusy(true);
    setError(null);
    try {
      const restored = await resetPrintTemplate(companyId, view.revision);
      setView(restored);
      setDraft(restored.template);
      setViolations(restored.violations);
      setDirty(false);
      onSaved('The standard invoice layout is in use again.');
    } catch (caught) {
      setError(toApiError(caught).message);
    } finally {
      setBusy(false);
    }
  };

  if (!draft) {
    return <p className="muted">{error ?? 'Loading the invoice layout…'}</p>;
  }

  return (
    <>
      <p className="muted small">
        {view?.source === 'default'
          ? 'This client prints the standard layout.'
          : `This client has its own layout (revision ${view?.revision}).`}
        {view?.fallbackReason
          ? ` The saved layout could not be used, so the standard one is printing: ${view.fallbackReason.en}`
          : ''}
      </p>
      <PrintTemplateEditor
        template={draft}
        protection={{ eInvoicingEnabled: view?.eInvoicingEnabled ?? false }}
        onChange={onChange}
        violations={violations}
        upgrade={view?.upgrade}
        onAdoptShipped={reset}
        renderPreview={(template) => preview?.render(template) ?? ''}
        onSave={save}
        onReset={reset}
        dirty={dirty}
        saving={busy}
        error={error}
        locale="ar"
      />
    </>
  );
}
