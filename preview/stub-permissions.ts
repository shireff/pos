export type PermissionStatus = 'loading' | 'ready' | 'failed';
export interface SessionPermissions {
  status: PermissionStatus;
  codes: string[];
  can: (code: string) => boolean;
}
export function useSessionPermissions(): SessionPermissions {
  return { status: 'ready', codes: ['*'], can: () => true };
}
export function canWithCodes(): boolean { return true; }
export const REPORT_CODES: string[] = [];
export function canOpenReports(): boolean { return true; }
export function sessionIdentity(): string | null { return 'preview'; }
export function resetSessionPermissions(): void {}
export function readSessionPermissions(): Promise<never> { return Promise.resolve({} as never); }

/* Added when the printing lane gave print its own authority. The preview has no
   backend session, so every document is allowed to print. */
export const PRINT_CODES = {
  receipt: 'printing.receipt.print',
  invoice: 'printing.invoice.print',
  reprint: 'printing.invoice.reprint',
  quotation: 'printing.quotation.issue',
  return: 'printing.return.print',
  report: 'printing.report.print',
} as const;
export type PrintedDocument = keyof typeof PRINT_CODES;
export function canPrint(): boolean { return true; }
