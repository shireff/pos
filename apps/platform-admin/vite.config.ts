import * as path from 'path';
import { defineConfig, loadEnv } from 'vite';

/**
 * The master panel is its own web surface (Architecture.md §5), served from its
 * own origin. In dev it proxies /api to the backend so the admin token never
 * crosses a CORS boundary that the tenant apps also use.
 */
export default defineConfig(({ mode }) => {
  const rootEnvDir = path.resolve(__dirname, '../../');
  const env = loadEnv(mode, rootEnvDir, '');

  // The admin API lives on its own host in production (API.md §8).
  const apiBase =
    env.PLATFORM_ADMIN_API_BASE_URL ?? env.VITE_API_BASE_URL ?? 'http://localhost:3001';

  return {
    envDir: rootEnvDir,
    server: {
      port: 5174,
      proxy: {
        '/api': { target: apiBase, changeOrigin: true, secure: false },
      },
    },
    define: {
      'import.meta.env.PLATFORM_ADMIN_API_BASE_URL': JSON.stringify(
        mode === 'development' ? '' : apiBase,
      ),
    },
  };
});
