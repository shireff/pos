export {
  client,
  buildUrl,
  configureApiClient,
  getApiRuntimeConfig,
  type ApiRuntimeConfig,
} from './api-client';
export { ApiEndpoints, buildEndpoint } from './endpoints';
export { isPrinterNotAvailableError } from './hardware';
export { configurePrintService, getPrintService, type PrintPort } from './printing';
export type {
  HardwareAdapter,
  HardwareCapabilities,
  ScannerKind,
  ShellRuntime,
} from './hardware';
export { PlatformProvider, usePlatform, useHardware } from './PlatformProvider';
export type { PlatformContextValue, PlatformProviderProps } from './PlatformProvider';
