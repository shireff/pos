/**
 * Types for the vendored qrcode-generator 1.4.4 (MIT). Only the surface this
 * package uses is declared; the vendored file itself is untouched apart from the
 * appended ES-module export.
 */
export interface QrCodeInstance {
  addData(data: string, mode?: string): void;
  make(): void;
  getModuleCount(): number;
  isDark(row: number, column: number): boolean;
  createSvgTag(options?: Record<string, unknown>): string;
}

declare function qrcode(typeNumber: number, errorCorrectionLevel: string): QrCodeInstance;

export default qrcode;
