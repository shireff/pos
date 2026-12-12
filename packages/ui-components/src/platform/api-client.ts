import axios, {
  AxiosError,
  type AxiosInstance,
  type AxiosRequestHeaders,
  type InternalAxiosRequestConfig,
} from 'axios';
import { getSessionToken } from './session-token';

/**
 * The one HTTP client every shell shares.
 *
 * The shell owns what actually differs: where the API lives, how the access
 * token is read (Tauri secure storage, Capacitor Preferences, a browser
 * session) and what happens when the API answers 401. The client itself, its
 * headers and its error behaviour are identical everywhere, so a screen never
 * has to know which shell it is running in.
 */
export interface ApiRuntimeConfig {
  /** Base URL of the API, e.g. http://localhost:3001 or '' for same-origin. */
  baseUrl: string;
  timeoutMs?: number;
  /** Reads the current access token from the platform's secure storage. */
  getAccessToken?: () => Promise<string | null> | string | null;
  /** Called on a 401 so the shell can drop its stored session. */
  onUnauthorized?: () => void | Promise<void>;
  /** Reads the active locale so the API answers in the user's language. */
  getLocale?: () => string;
  /**
   * The tenant this install is licensed for: the slug the client's web link is
   * built from. The API resolves the tenant from the request and refuses a token
   * minted for a different one, so a client that never sends this cannot sign in
   * at all.
   */
  getTenantSlug?: () => Promise<string | null> | string | null;
}

const DEFAULT_TIMEOUT_MS = 30_000;

let runtime: ApiRuntimeConfig = { baseUrl: '' };

/** Called once by each shell's bootstrap with its platform-specific values. */
export function configureApiClient(config: ApiRuntimeConfig): void {
  runtime = { ...config };
}

export function getApiRuntimeConfig(): Readonly<ApiRuntimeConfig> {
  return runtime;
}

/** The header the API reads the tenant from, for a client that is not on a subdomain. */
export const TENANT_HEADER = 'X-Tenant-Slug';

/**
 * The tenant header value for a request, or null when this install has no tenant
 * configured. Empty and whitespace values are treated as "none" rather than sent:
 * a blank header would be refused by the API as an invalid link.
 */
export async function tenantHeaderValue(): Promise<string | null> {
  const value = runtime.getTenantSlug ? await runtime.getTenantSlug() : null;
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed.length > 0 ? trimmed : null;
}

export const client: AxiosInstance = axios.create({ baseURL: '', timeout: DEFAULT_TIMEOUT_MS });

client.interceptors.request.use(async (config: InternalAxiosRequestConfig) => {
  config.baseURL = runtime.baseUrl;
  config.timeout = runtime.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  config.headers = (config.headers ?? {}) as AxiosRequestHeaders;

  // A token the shell can read back from its OS credential store wins, because
  // that is the one that survives a restart. Otherwise the run's in-memory
  // session is used, which is the only place the token exists on a shell that
  // cannot persist it at all.
  const token = (runtime.getAccessToken ? await runtime.getAccessToken() : null) ?? getSessionToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;

  // The tenant goes on every request, not only sign-in: the API checks it against
  // the link each token was minted for.
  const tenantSlug = await tenantHeaderValue();
  if (tenantSlug) config.headers[TENANT_HEADER] = tenantSlug;
  if (runtime.getLocale) config.headers['Accept-Language'] = runtime.getLocale();

  return config;
});

client.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    if (error.response?.status === 401 && runtime.onUnauthorized) {
      await runtime.onUnauthorized();
    }
    return Promise.reject(error);
  },
);

export function buildUrl(endpoint: string, params: Record<string, string> = {}): string {
  let url = endpoint;
  Object.entries(params).forEach(([key, value]) => {
    url = url.replace(`:${key}`, encodeURIComponent(value));
  });
  return url;
}
