/* The shell's API client needs a build-time env; the preview has none, so it
   configures the shared client for localhost and carries on. */
import { configureApiClient, client, buildUrl } from '@packages/ui-components';

configureApiClient({ baseUrl: 'http://localhost:3001', timeoutMs: 5000 });

export { client, buildUrl };
