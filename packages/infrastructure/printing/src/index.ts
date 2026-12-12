/**
 * The print service (Printing.md).
 *
 * Public surface: one document model in `@packages/domain-printing`, and here the
 * renderers (HTML for A4/A5, PDF, ESC/POS raster), the transports, capability
 * detection, and the service that chooses between them.
 */
export * from './text/ttf';
export * from './text/bidi';
export * from './text/arabic-shape';
export * from './text/layout';
export * from './raster/bitmap';
export * from './render/flow';
export * from './qr/encode';
export * from './render/escpos-raster';
export * from './render/pdf';
export * from './render/html';
export * from './pdf/writer';
export * from './pdf/font-embed';
export * from './fonts';
export * from './capabilities';
export * from './transport/types';
export * from './transport/webusb';
export * from './transport/web-serial';
export * from './transport/pdf-download';
export * from './browser-print';
export * from './settings-store';
export * from './service';
