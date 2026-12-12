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
