/**
 * What the till shows about the invoices it is holding.
 *
 * Rendered to markup rather than driven, because the question here is narrow:
 * does the control appear only when something is open, and does it say the count
 * in words a shopkeeper reads without decoding it. The behaviour behind it is
 * driven in the browser instead.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { LocaleProvider } from '../i18n';
import { OpenInvoiceTabs, OpenInvoicesButton } from './OpenInvoicesNav';
import { OpenInvoicesPanel } from './OpenInvoicesPanel';
import type { OpenInvoiceSummary } from '@packages/domain-sales';

function render(node: React.ReactElement): string {
  return renderToString(<LocaleProvider locale="ar">{node}</LocaleProvider>);
}

function summary(overrides: Partial<OpenInvoiceSummary> = {}): OpenInvoiceSummary {
  return {
    id: 'invoice-1',
    startedAt: '2026-12-12T10:30:00.000Z',
    lineCount: 2,
    quantityCount: 3,
    totalPiasters: 45000,
    customerName: null,
    holdsWork: true,
    ...overrides,
  };
}

describe('the control that opens the list', () => {
  it('is not on the screen at all when nothing is open', () => {
    expect(render(<OpenInvoicesButton count={0} onOpen={() => {}} />)).toBe('');
  });

  it('names the count in Arabic, in the form that matches the number', () => {
    expect(render(<OpenInvoicesButton count={1} onOpen={() => {}} />)).toContain('فاتورة واحدة مفتوحة');
    expect(render(<OpenInvoicesButton count={2} onOpen={() => {}} />)).toContain('فاتورتان مفتوحتان');
    expect(render(<OpenInvoicesButton count={3} onOpen={() => {}} />)).toContain('٣ فواتير مفتوحة');
    expect(render(<OpenInvoicesButton count={12} onOpen={() => {}} />)).toContain('١٢ فاتورة مفتوحة');
  });

  it('carries the number itself, so the eye finds it without reading', () => {
    expect(render(<OpenInvoicesButton count={3} onOpen={() => {}} />)).toContain(
      'pos-open-invoices__count',
    );
  });
});

describe('moving between the invoices that are open', () => {
  it('shows no tab row for a single invoice, only the way to start another', () => {
    const html = render(
      <OpenInvoiceTabs
        summaries={[summary()]}
        currentId="invoice-1"
        onSelect={() => {}}
        onNew={() => {}}
        money={(piasters) => (piasters / 100).toFixed(2)}
        numerals="arabic-indic"
      />,
    );
    expect(html).not.toContain('role="tab"');
    expect(html).toContain('فاتورة جديدة');
  });

  it('says when each one started, what is in it and what it comes to', () => {
    const html = render(
      <OpenInvoiceTabs
        summaries={[summary(), summary({ id: 'invoice-2', customerName: 'منى', totalPiasters: 1250 })]}
        currentId="invoice-2"
        onSelect={() => {}}
        onNew={() => {}}
        money={(piasters) => (piasters / 100).toFixed(2)}
        numerals="arabic-indic"
      />,
    );
    expect(html).toContain('فاتورة ١');
    expect(html).toContain('فاتورة ٢');
    expect(html).toContain('منى');
    expect(html).toContain('12.50');
    expect(html).toContain('is-active');
  });
});

describe('the list itself', () => {
  it('renders nothing while it is closed', () => {
    expect(
      render(
        <OpenInvoicesPanel
          open={false}
          onClose={() => {}}
          summaries={[summary()]}
          currentId="invoice-1"
          unreadable={0}
          onSelect={() => {}}
          onDiscard={() => {}}
          onNew={() => {}}
          money={(piasters) => (piasters / 100).toFixed(2)}
        numerals="arabic-indic"
        />,
      ),
    ).toBe('');
  });

  it('says a basket could not be read rather than hiding it', () => {
    const html = render(
      <OpenInvoicesPanel
        open
        onClose={() => {}}
        summaries={[summary()]}
        currentId="invoice-1"
        unreadable={2}
        onSelect={() => {}}
        onDiscard={() => {}}
        onNew={() => {}}
        money={(piasters) => (piasters / 100).toFixed(2)}
        numerals="arabic-indic"
      />,
    );
    expect(html).toContain('مقدرناش نفتح ٢ فاتورة');
  });

  it('offers the way out when there is nothing open', () => {
    const html = render(
      <OpenInvoicesPanel
        open
        onClose={() => {}}
        summaries={[]}
        currentId=""
        unreadable={0}
        onSelect={() => {}}
        onDiscard={() => {}}
        onNew={() => {}}
        money={(piasters) => (piasters / 100).toFixed(2)}
        numerals="arabic-indic"
      />,
    );
    expect(html).toContain('مفيش فواتير مفتوحة');
    expect(html).toContain('فاتورة جديدة');
  });
});
