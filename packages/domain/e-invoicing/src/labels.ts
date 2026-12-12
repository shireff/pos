/**
 * What the header chip calls a fiscal document.
 *
 * A credit note and a debit note borrow the invoice sheet, so a sheet that prints
 * "فاتورة" on one is a wrong label on a document the buyer keeps. The print
 * renderer prefers `kindLabel` on the document when it is set, which is what this
 * supplies: the document type decides the word, and the shop's locale decides the
 * language.
 *
 * An invoice deliberately maps to null: the sheet's own default is already the
 * invoice title in the right language, and setting a second copy of it here would
 * be a place for the two to disagree.
 */
import type { DocumentType } from './types';

export type DocumentLabelLocale = 'ar' | 'en';

export const DOCUMENT_KIND_LABELS: Readonly<Record<Exclude<DocumentType, 'invoice'>, Record<DocumentLabelLocale, string>>> = {
  'credit-note': { ar: 'إشعار دائن', en: 'Credit note' },
  'debit-note': { ar: 'إشعار مدين', en: 'Debit note' },
};

/**
 * The chip label for a document, or null when the sheet's default is right.
 *
 * Null for an invoice, and null for anything unknown, so a caller can pass the
 * result straight into `kindLabel` and get the default behaviour by omission
 * rather than by a placeholder string.
 */
export function kindLabelFor(
  documentType: DocumentType | undefined,
  locale: DocumentLabelLocale = 'ar',
): string | null {
  if (!documentType || documentType === 'invoice') return null;
  return DOCUMENT_KIND_LABELS[documentType]?.[locale] ?? null;
}
