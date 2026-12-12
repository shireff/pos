/**
 * Drive: a customer with a tax number, a standard tax invoice that names them,
 * and a simplified one that does not. Temporary harness for this run.
 */
import { writeFileSync } from 'node:fs';
import { Customer } from '@packages/domain-crm';
import { Order } from '@packages/domain-sales';
import { buildInvoiceDocument, labelsFor } from '@packages/domain-printing';
import type { PrintLocale, ReceiptSource } from '@packages/domain-printing';
import { buyerIdentityProblems, normaliseBuyerIdentity } from '@packages/domain-tax';
import { loadFontBytesNode, loadPrintFontNode } from '../packages/infrastructure/printing/src/fonts/load-node';
import { renderHtml } from '../packages/infrastructure/printing/src/render/html';
import { renderPdf } from '../packages/infrastructure/printing/src/render/pdf';
import { resolvePrintSettings } from '@packages/domain-printing';

// 1. The customer, as the shop records them: a business with a tax number.
const customer = Customer.create({
  companyId: 'c1',
  name: 'شركة النيل للتجارة',
  phone: '01000000000',
  taxIdentity: normaliseBuyerIdentity({
    name: 'شركة النيل للتجارة',
    type: 'business',
    taxRegistrationNumber: '102010201',
    commercialRegisterNumber: '12345',
    address: {
      countryCode: 'EG',
      governorate: 'الجيزة',
      city: 'الدقي',
      street: 'شارع نبيل الوقاد',
      buildingNumber: '17',
    },
  }),
});

// 2. The sale, completed by the real aggregate with the buyer it names.
function sale(kind: 'standard' | 'simplified', clientTxnId: string): Order {
  const order = Order.complete({
    companyId: 'c1',
    branchId: 'b1',
    cashierId: 'أحمد',
    customerId: customer.id,
    clientTxnId,
    shiftSessionId: null,
    subtotalPiasters: 5000,
    discountTotalPiasters: 0,
    taxTotalPiasters: 700,
    grandTotalPiasters: 5700,
    invoiceKind: kind,
    buyer: kind === 'standard' ? customer.taxIdentity : null,
    lines: [
      { productVariantId: 'v1', productName: 'حليب طازج ١ لتر', quantity: 2, unitPricePiasters: 1500, discountAmountPiasters: 0, taxAmountPiasters: 420, costSnapshotPiasters: 0, lineTotalPiasters: 3000 },
      { productVariantId: 'v2', productName: 'جبن أبيض', quantity: 1, unitPricePiasters: 2000, discountAmountPiasters: 0, taxAmountPiasters: 280, costSnapshotPiasters: 0, lineTotalPiasters: 2000 },
    ],
    payments: [{ tenderType: 'cash', amountPiasters: 5700, providerReference: null }],
  });
  order.assignInvoiceNumber(kind === 'standard' ? 'INV-000007' : 'INV-000008');
  return order;
}

/** What a print caller maps from the stored order. */
function sourceFrom(order: Order): ReceiptSource {
  return {
    orderId: order.invoiceNumber ?? order.id,
    lines: order.lines.map((line) => ({
      name: line.productName,
      qty: line.quantity,
      unitPricePiasters: line.unitPricePiasters,
      lineTotalPiasters: line.lineTotalPiasters,
    })),
    subtotalPiasters: order.subtotalPiasters,
    taxPiasters: order.taxTotalPiasters,
    grandTotalPiasters: order.grandTotalPiasters,
    cashierId: order.cashierId,
    customerName: order.buyer?.name,
    invoiceKind: order.invoiceKind,
    buyer: order.buyer,
    payments: [{ methodLabel: 'نقدي', amountPiasters: order.grandTotalPiasters }],
    createdAt: order.createdAt,
  };
}

const context = (locale: PrintLocale) => ({
  company: {
    companyName: 'متجر الشرق',
    branchName: 'فرع المعادي',
    branchAddress: '١٢ شارع ٩، المعادي، القاهرة',
    taxRegistrationNumber: '310123456700003',
  },
  locale,
  numerals: (locale === 'ar' ? 'arabic-indic' : 'latin') as 'arabic-indic' | 'latin',
  currencyCode: locale === 'ar' ? 'ج.م' : 'EGP',
  timeZone: 'Africa/Cairo',
  vatRatePercent: 14,
  eInvoicingEnabled: true,
});

const fontBytes = await loadFontBytesNode('regular');
const boldFontBytes = await loadFontBytesNode('bold');
const font = await loadPrintFontNode('regular');
const boldFont = await loadPrintFontNode('bold');
const settings = resolvePrintSettings('invoice-a4');

const standard = sale('standard', 'txn-standard');
const simplified = sale('simplified', 'txn-simplified');

for (const [name, order] of [['standard', standard], ['simplified', simplified]] as const) {
  for (const locale of ['ar', 'en'] as const) {
    const document = buildInvoiceDocument(sourceFrom(order), context(locale), 'A4');
    writeFileSync(`/tmp/buyer-${name}-${locale}.html`, renderHtml(document, { settings, fontBytes, boldFontBytes }));
    writeFileSync(`/tmp/buyer-${name}-${locale}.pdf`, renderPdf(document, { settings, font, boldFont }).bytes);
    const buyerRows = document.meta.filter((field) => field.key?.startsWith('buyer-'));
    console.log(`${name}/${locale}: title=${document.title} buyerRows=${buyerRows.length}`, buyerRows.map((r) => `${r.label}=${r.value}`).join(' | '));
  }
}

// 3. The refusal: the same standard sale, issued to a customer with no tax number.
const incomplete = { ...customer.taxIdentity!, taxRegistrationNumber: null };
console.log('refusal:', buyerIdentityProblems(incomplete, { market: 'EG', kind: 'standard' }).map((p) => p.message).join(' '));
console.log('simplified needs nothing:', buyerIdentityProblems(null, { market: 'EG', kind: 'simplified' }).length === 0);
