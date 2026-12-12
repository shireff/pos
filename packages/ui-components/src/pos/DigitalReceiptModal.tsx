import React, { useState } from 'react';
import { Modal, useToast } from '../components/ui';
import { useT } from '../i18n';
import type { PrintDocument, PrintSettings } from '@packages/domain-printing';
import {
  buildFlow,
  encodeQrMatrix,
  totalCellText,
  type FlowAlign,
  type FlowBlock,
} from '@packages/infrastructure-printing';
import type { PrintOutcome } from '@packages/infrastructure-printing';
import { useTenantDisplayName } from '../tenant/TenantBrandProvider';

export interface DigitalReceiptModalProps {
  open: boolean;
  onClose: () => void;
  /** The document to show. The same instance the printer would have printed. */
  document: PrintDocument | null;
  settings: PrintSettings;
  /** Sends the document to the printer again; resolves with what happened. */
  onPrint: (document: PrintDocument) => Promise<PrintOutcome>;
  /** Saves the document as a PDF the shop can print from the OS. */
  onDownloadPdf: (document: PrintDocument) => Promise<PrintOutcome>;
  /**
   * Issues the A4 tax invoice for this sale. Absent when the sale is not a
   * standard invoice with a recorded buyer, or when this person may not print
   * one: the button does not appear rather than the paper printing wrong.
   */
  onPrintInvoice?: () => Promise<PrintOutcome>;
  /** A second copy of an invoice already issued in this session. */
  onPrintInvoiceCopy?: () => Promise<PrintOutcome>;
}

/**
 * DigitalReceiptModal is the on-screen view of a printable document
 * (Hardware.md §2, Printing.md §1.3).
 *
 * It renders the document flow rather than its own receipt markup, so the screen
 * and the paper cannot disagree about what the receipt says. The actions here
 * call the print service; the modal itself never touches a printer, a font or a
 * byte stream.
 */
export function DigitalReceiptModal({
  open,
  onClose,
  document,
  settings,
  onPrint,
  onDownloadPdf,
  onPrintInvoice,
  onPrintInvoiceCopy,
}: DigitalReceiptModalProps): React.ReactElement | null {
  const t = useT();
  const { push } = useToast();
  const tenantName = useTenantDisplayName();
  const [busy, setBusy] = useState(false);

  if (!document) return null;

  // The licensed name is the shop's name. A caller that built the document
  // without one still prints the tenant, never the product name.
  const shown: PrintDocument = document.company.companyName
    ? document
    : { ...document, company: { ...document.company, companyName: tenantName } };

  const blocks = buildFlow(shown, {
    showSku: settings.showSku,
    showTaxRegistration: settings.showTaxRegistration,
    footerLines: settings.footerLines,
  });

  const report = (outcome: PrintOutcome): void => {
    if (outcome.delivered === 'thermal') {
      push({ type: 'success', msg: t('pos.receipt.printed') });
      return;
    }
    if (outcome.fileName) {
      // Never silent: say which file was saved and why the printer was skipped.
      push({ type: 'info', msg: `${t('pos.receipt.pdfReady')} ${outcome.fileName}` });
      if (outcome.fallbackReason) push({ type: 'warning', msg: outcome.fallbackReason });
      return;
    }
    push({ type: 'success', msg: t('pos.receipt.printed') });
  };

  const run = async (action: () => Promise<PrintOutcome>): Promise<void> => {
    setBusy(true);
    try {
      report(await action());
    } catch (error) {
      push({ type: 'error', msg: (error as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(blocks.map(blockText).join('\n'));
      push({ type: 'success', msg: t('pos.receipt.copy') });
    } catch {
      push({ type: 'error', msg: t('toast.error') });
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('pos.receipt.title')}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={handleCopy}>
            {t('pos.receipt.copy')}
          </button>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void run(() => onPrint(document))}>
            {t('pos.receipt.printPdf')}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            onClick={() => void run(() => onDownloadPdf(document))}
          >
            {t('pos.receipt.downloadPdf')}
          </button>
          {onPrintInvoice && (
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy}
              onClick={() => void run(() => onPrintInvoice())}
            >
              {t('pos.receipt.printInvoice')}
            </button>
          )}
          {onPrintInvoiceCopy && (
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy}
              onClick={() => void run(() => onPrintInvoiceCopy())}
            >
              {t('pos.receipt.printInvoiceCopy')}
            </button>
          )}
          <button type="button" className="btn btn-primary" onClick={onClose}>
            {t('pos.receipt.close')}
          </button>
        </>
      }
    >
      <div dir={document.direction} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-1)' }}>
        <p className="section-label">{t('pos.receipt.printerUnavailable')}</p>
        <div className="card" style={{ padding: 'var(--space-3)' }}>
          {blocks.map((block, index) => (
            <div key={index}>{renderBlock(block, document)}</div>
          ))}
        </div>
      </div>
    </Modal>
  );
}

/** Renders one flow block as plain rows, matching what the printer produces. */
function renderBlock(block: FlowBlock, document: PrintDocument): React.ReactNode {
  switch (block.kind) {
    case 'text':
      return (
        <div
          className={block.emphasis === 'title' ? 'strong' : block.emphasis === 'small' ? 'section-label' : ''}
          style={{ textAlign: block.align === 'center' ? 'center' : block.align === 'end' ? 'right' : 'left' }}
        >
          {block.text}
        </div>
      );
    case 'row':
      return (
        <div className="row" style={{ justifyContent: 'space-between', fontWeight: block.strong ? 700 : undefined }}>
          <span>{block.label}</span>
          <span className="num">{block.value}</span>
        </div>
      );
    case 'rule':
      return <hr style={{ border: 0, borderTop: '1px dashed var(--color-border)', margin: 'var(--space-2) 0' }} />;
    case 'spacer':
      return <div style={{ height: 'var(--space-2)' }} />;
    case 'qr':
      return renderQr(block.payload, block.caption);
    case 'totals':
      return (
        <>
          {block.rows.map((total, index) => (
            <div
              key={index}
              className="row"
              style={{ justifyContent: 'space-between', fontWeight: total.kind === 'grand-total' ? 700 : undefined }}
            >
              <span>{total.label}</span>
              <span className="num">{totalCellText(total, document)}</span>
            </div>
          ))}
        </>
      );
    case 'table':
      return (
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          {block.showHeader && (
            <thead>
              <tr>
                {block.columns.map((column) => (
                  <th key={column.key} style={{ textAlign: column.align === 'end' ? 'end' : 'start' }}>
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
          )}
          <tbody>
            {block.rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {block.columns.map((column) => (
                  <td key={column.key} style={{ textAlign: column.align === 'end' ? 'end' : 'start' }}>
                    {row[column.key] ?? ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
    case 'section':
      // The shop's notes and the payment block. The paper prints them as a
      // titled block under the totals, so the preview draws them the same way:
      // a heading, then its lines, then its label/value rows.
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-1)' }}>
          <div className="section-label" style={{ textAlign: alignToCss(block.align) }}>
            {block.title}
          </div>
          {block.lines?.map((line, index) => (
            <div key={`line-${index}`} style={{ textAlign: alignToCss(block.align) }}>
              {line}
            </div>
          ))}
          {block.rows?.map((row, index) => (
            <div key={`row-${index}`} className="row" style={{ justifyContent: 'space-between' }}>
              <span>{row.label}</span>
              <span className="num">{row.value}</span>
            </div>
          ))}
        </div>
      );
    case 'thanks':
      // The closing line the sheet prints in its light-filled box.
      return <div style={{ textAlign: alignToCss(block.align) }}>{block.text}</div>;
    default: {
      // A block kind this preview does not know would otherwise render nothing
      // and the digital receipt would quietly lose part of the document. The
      // assignment makes a new FlowBlock kind a type error here instead.
      const unreachable: never = block;
      return unreachable;
    }
  }
}

/** FlowAlign as a CSS text-align value. */
function alignToCss(align: FlowAlign): 'left' | 'center' | 'right' {
  return align === 'center' ? 'center' : align === 'end' ? 'right' : 'left';
}

/**
 * Draws the fiscal QR in the preview.
 *
 * The cashier checks the code here before handing the paper over, so the preview
 * shows the same payload the printer will draw — same encoder, same string.
 */
function renderQr(payload: string, caption?: string): React.ReactNode {
  const matrix = encodeQrMatrix(payload);
  const quiet = 4;
  const total = matrix.moduleCount + quiet * 2;
  const modules: React.ReactNode[] = [];
  for (let row = 0; row < matrix.moduleCount; row++) {
    for (let column = 0; column < matrix.moduleCount; column++) {
      if (!matrix.isDark(row, column)) continue;
      modules.push(<rect key={`${row}-${column}`} x={column + quiet} y={row + quiet} width={1} height={1} />);
    }
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 'var(--space-1)' }}>
      <svg
        role="img"
        aria-label={caption ?? 'QR'}
        viewBox={`0 0 ${total} ${total}`}
        width={132}
        height={132}
        shapeRendering="crispEdges"
        style={{ background: '#fff' }}
      >
        <rect width={total} height={total} fill="#fff" />
        <g fill="#000">{modules}</g>
      </svg>
      {caption ? <span className="section-label">{caption}</span> : null}
    </div>
  );
}

/** One line of text for the copy-to-clipboard action. Exported for its test. */
export function blockText(block: FlowBlock): string {
  switch (block.kind) {
    case 'text':
      return block.text;
    case 'row':
      return `${block.label} ${block.value}`;
    case 'rule':
      return '--------------------------------';
    case 'spacer':
      return '';
    case 'totals':
      return block.rows.map((total) => `${total.label} ${total.valuePiasters / 100}`).join('\n');
    case 'qr':
      return block.caption ?? '';
    case 'table':
      return block.rows.map((row) => block.columns.map((column) => row[column.key] ?? '').join('\t')).join('\n');
    case 'section': {
      // The shop's notes and the payment lines are part of the receipt, so the
      // text the cashier copies carries them too.
      const lines = block.lines ?? [];
      const rows = (block.rows ?? []).map((row) => `${row.label} ${row.value}`);
      return [block.title, ...lines, ...rows].join('\n');
    }
    case 'thanks':
      return block.text;
    default: {
      const unreachable: never = block;
      return unreachable;
    }
  }
}
