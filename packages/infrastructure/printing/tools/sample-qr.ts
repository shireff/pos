/**
 * A sample fiscal payload for the render tools.
 *
 * Tools only, nothing here ships. It exists so the sample renders carry a code
 * built the way the fiscal use case builds one in production: the e-invoicing
 * lane's encoder over the document's own totals. Printing itself takes the
 * finished string and never encodes one.
 */
import { encodeQrPayload } from '@packages/domain-e-invoicing';
import type { PrintDocument } from '@packages/domain-printing';

export const SAMPLE_SELLER = 'شركة الشرق للتجارة';
export const SAMPLE_VAT = '310123456700003';

const money = (piasters: number): string =>
  `${Math.floor(piasters / 100)}.${String(Math.abs(piasters % 100)).padStart(2, '0')}`;

export function sampleFiscalQr(
  document: PrintDocument,
  sellerName: string = SAMPLE_SELLER,
  vatNumber: string = SAMPLE_VAT,
): string {
  const totals = document.body.type === 'items' ? document.body.totals : [];
  const grand = totals.find((row) => row.kind === 'grand-total')?.valuePiasters ?? 0;
  const vat = totals.find((row) => row.kind === 'tax')?.valuePiasters ?? 0;
  return encodeQrPayload({
    sellerName,
    vatNumber,
    timestamp: new Date(document.issuedAt).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    totalWithVat: money(grand),
    vatTotal: money(vat),
  });
}
