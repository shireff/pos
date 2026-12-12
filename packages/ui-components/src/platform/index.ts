export {
  client,
  buildUrl,
  configureApiClient,
  getApiRuntimeConfig,
  type ApiRuntimeConfig,
} from './api-client';
export { ApiEndpoints, buildEndpoint } from './endpoints';
export { isPrinterNotAvailableError } from './hardware';
export { getSessionToken, setSessionToken } from './session-token';
export { usePlatformSession } from './use-platform-session';
export { configurePrintService, getPrintService, type PrintPort } from './printing';
export type {
  HardwareAdapter,
  HardwareCapabilities,
  ScannerKind,
  ShellRuntime,
} from './hardware';
export { PlatformProvider, usePlatform, useHardware } from './PlatformProvider';
export type { PlatformContextValue, PlatformProviderProps, CompanyProfile } from './PlatformProvider';
export { useCompanyProfile } from './company-profile-loader';
export { readLocalCompanyProfile, COMPANY_PROFILE_COMMAND, type Invoke } from './local-company';
export { LocalDataUnavailableBanner } from './LocalDataBanner';
/**
 * The tender catalogue and its default, re-exported so a shell reads the
 * company's enabled methods without depending on the sales domain directly.
 */
export {
  TENDER_ORDER,
  DEFAULT_TENDERS,
  enabledTendersFrom,
  normalizeTenderTypes,
} from '@packages/domain-sales';
export type { CompanyProfileState, LocalCompanyStatus } from './company-profile-loader';
