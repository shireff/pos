/**
 * The shop's e-invoicing screen, implemented once for every shell.
 *
 * A shell mounts this and keeps nothing of its own: the page, the wording it
 * uses, the branch it remembers and the API it calls all live here, so the
 * desktop and the phone cannot drift into two different products.
 */
export { EInvoicingSettingsPage, type EInvoicingSettingsPageProps } from './EInvoicingSettingsPage';
export * from './view';
export * from './api';
export { readStoredBranchId, storeBranchId, clearBranchId } from './branch';
