import axios, {
  AxiosError,
  type AxiosInstance,
  type AxiosRequestHeaders,
  type InternalAxiosRequestConfig,
} from 'axios';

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

export const client: AxiosInstance = axios.create({ baseURL: '', timeout: DEFAULT_TIMEOUT_MS });

client.interceptors.request.use(async (config: InternalAxiosRequestConfig) => {
  config.baseURL = runtime.baseUrl;
  config.timeout = runtime.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  config.headers = (config.headers ?? {}) as AxiosRequestHeaders;

  const token = runtime.getAccessToken ? await runtime.getAccessToken() : null;
  if (token) config.headers.Authorization = `Bearer ${token}`;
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
