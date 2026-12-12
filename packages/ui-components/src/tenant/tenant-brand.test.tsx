import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { LocaleProvider } from '../i18n';
import { ToastProvider } from '../components/ui';
import { DigitalReceiptModal } from '../pos/DigitalReceiptModal';
import { TenantBrandProvider } from './TenantBrandProvider';
import { TenantHeader } from './TenantHeader';
import { buildReceiptDocument, resolvePrintSettings } from '@packages/domain-printing';

const AS_OF = new Date('2026-12-12T09:00:00.000Z');

const ACTIVE_LICENSE = {
  licenseName: 'Nady Market',
  status: 'active' as const,
  validFrom: '2026-01-01T00:00:00.000Z',
  validTo: '2027-01-01T00:00:00.000Z',
};

const BRAND = { companyName: 'Shireff Trading', license: ACTIVE_LICENSE };

function render(
  node: React.ReactElement,
  brand: { companyName: string | null; license: { licenseName: string | null; status: string; validFrom: string; validTo: string } | null } = BRAND,
): string {
  return renderToString(
    <LocaleProvider locale="ar">
      <ToastProvider>
        <TenantBrandProvider brand={brand as never} asOf={AS_OF}>
          {node}
        </TenantBrandProvider>
      </ToastProvider>
    </LocaleProvider>,
  );
}

describe('app header', () => {
  it('shows the license name once the license is active', () => {
    const html = render(<TenantHeader />);

    expect(html).toContain('Nady Market');
    expect(html).not.toContain('Smart Retail OS');
    expect(html).toContain('data-license-status="active"');
  });

  it('shows the company name while the license is only pending', () => {
    const html = render(<TenantHeader />, {
      companyName: 'Shireff Trading',
      license: { ...ACTIVE_LICENSE, status: 'pending' },
    });

    expect(html).toContain('Shireff Trading');
    expect(html).not.toContain('Nady Market');
  });

  it('falls back to the company name when the license has expired', () => {
    const html = render(<TenantHeader />, {
      companyName: 'Shireff Trading',
      license: { ...ACTIVE_LICENSE, validTo: '2026-06-01T00:00:00.000Z' },
    });

    expect(html).toContain('Shireff Trading');
    expect(html).toContain('data-license-status="expired"');
  });
});

describe('receipt', () => {
  function receipt(companyName: string): string {
    const document = buildReceiptDocument(
      {
        orderId: 'order-1',
        lines: [{ name: 'Coffee', qty: 1, unitPricePiasters: 1500, lineTotalPiasters: 1500 }],
        subtotalPiasters: 1500,
        grandTotalPiasters: 1500,
        cashierId: 'cashier-1',
        createdAt: '2026-12-12T09:00:00.000Z',
      },
      {
        company: { companyName, branchName: 'Main' },
        locale: 'ar',
        numerals: 'latin',
        currencyCode: 'EGP',
        timeZone: 'Africa/Cairo',
      },
    );

    return render(
      <DigitalReceiptModal
        open
        onClose={() => undefined}
        document={document}
        settings={resolvePrintSettings('receipt-80mm')}
        onPrint={async () => ({ delivered: 'thermal' }) as never}
        onDownloadPdf={async () => ({ delivered: 'thermal' }) as never}
      />,
    );
  }

  it('prints the tenant name when the document carries none', () => {
    const html = receipt('');

    expect(html).toContain('Nady Market');
    expect(html).not.toContain('Smart Retail OS');
  });

  it('prints the licensed name the caller resolved', () => {
    expect(receipt('Nady Market')).toContain('Nady Market');
  });
});
