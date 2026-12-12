import { amountInArabicWords } from '@packages/domain-accounting';
import type { DocumentContext } from './builders';
import type { PrintDocument, PrintMetaField, PaperSize } from './document';

/**
 * A receipt or payment voucher as paper (سند قبض / سند صرف).
 *
 * This is the sheet a customer or an employee signs, so it carries three things a
 * receipt does not: the amount written out in Arabic words beside the figure, the
 * name of the person who issued it and the name of the person who approved it, and
 * a signature line. Those are not decoration; in this market a voucher without the
 * words and the signature is not evidence of anything.
 *
 * It is built on the same document model as the invoice, so it prints on the A4
 * sheet and on the 80mm thermal roll from one source, in the same visual language.
 */
export interface VoucherSource {
  readonly id: string;
  readonly kind: 'receipt' | 'payment';
  readonly seriesNumber: string;
  readonly occurredAt: string;
  readonly partyName: string;
  readonly amountPiasters: number;
  readonly description: string;
  readonly categoryName?: string | null;
  readonly issuedByName: string;
  readonly approvedByName: string;
  readonly paper?: PaperSize;
}

const LABELS = {
  ar: {
    receipt: 'سند قبض',
    payment: 'سند صرف',
    number: 'رقم السند',
    date: 'التاريخ',
    party: 'الاسم',
    amount: 'المبلغ',
    words: 'المبلغ بالحروف',
    category: 'البند',
    issuedBy: 'صادر من',
    approvedBy: 'اعتماد',
    receivedBy: 'توقيع المستلم',
    signature: 'التوقيع: ..............................',
    closing: 'لا غير',
    description: 'البيان',
  },
  en: {
    receipt: 'Receipt voucher',
    payment: 'Payment voucher',
    number: 'Voucher no.',
    date: 'Date',
    party: 'Name',
    amount: 'Amount',
    words: 'Amount in words',
    category: 'Category',
    issuedBy: 'Issued by',
    approvedBy: 'Approved by',
    receivedBy: 'Signature',
    signature: 'Signature: ..............................',
    closing: 'only',
    description: 'For',
  },
} as const;

/**
 * The date in the branch's own clock, the way it is written on paper: 12/12/2026 14:00.
 *
 * A voucher is filed and read months later by someone holding the paper, so the
 * date has to be the shop's date. A raw ISO string with a UTC offset in it is not
 * a date anybody reads off a voucher.
 */
function shopDate(iso: string, timeZone: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(at);
  const pick = (type: string): string => parts.find((part) => part.type === type)?.value ?? '';
  return `${pick('day')}/${pick('month')}/${pick('year')} ${pick('hour')}:${pick('minute')}`;
}

function money(piasters: number): string {
  const pounds = Math.floor(piasters / 100);
  const qirsh = String(piasters % 100).padStart(2, '0');
  return `${pounds.toLocaleString('en-US')}.${qirsh}`;
}

export function buildVoucherDocument(source: VoucherSource, context: DocumentContext): PrintDocument {
  const labels = LABELS[context.locale];
  const paper: PaperSize = source.paper ?? 'A4';
  const meta: PrintMetaField[] = [
    { key: 'number', label: labels.number, value: source.seriesNumber },
    { key: 'date', label: labels.date, value: shopDate(source.occurredAt, context.timeZone) },
    { key: 'party', label: labels.party, value: source.partyName },
    { key: 'amount', label: labels.amount, value: money(source.amountPiasters) },
    { key: 'words', label: labels.words, value: amountInArabicWords(source.amountPiasters) },
  ];
  if (source.categoryName) {
    meta.push({ key: 'category', label: labels.category, value: source.categoryName });
  }
  meta.push(
    { key: 'issuedBy', label: labels.issuedBy, value: source.issuedByName },
    { key: 'approvedBy', label: labels.approvedBy, value: source.approvedByName },
  );

  return {
    id: source.id,
    kind: paper === '80mm' ? 'receipt-80mm' : 'invoice-a4',
    paper,
    direction: context.locale === 'ar' ? 'rtl' : 'ltr',
    locale: context.locale,
    numerals: context.numerals,
    currencyCode: context.currencyCode,
    company: context.company,
    title: source.kind === 'receipt' ? labels.receipt : labels.payment,
    kindLabel: source.kind === 'receipt' ? labels.receipt : labels.payment,
    reference: source.seriesNumber,
    issuedAt: source.occurredAt,
    timeZone: context.timeZone,
    meta,
    body: {
      type: 'text',
      paragraphs: [`${labels.description}: ${source.description}`],
    },
    footer: {
      notes: [labels.signature],
      closing: labels.receivedBy,
    },
  };
}
