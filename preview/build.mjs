import * as esbuild from 'esbuild';
import path from 'node:path';

await esbuild.build({
  entryPoints: ['preview/main.tsx'],
  bundle: true,
  format: 'esm',
  outfile: 'preview/bundle.js',
  jsx: 'automatic',
  define: {
    'process.env.NODE_ENV': '"development"',
    'import.meta.env': '{"VITE_API_BASE_URL":"","VITE_API_TIMEOUT":"5000","VITE_SYNC_RELAY_URL":""}',
    __APP_VERSION__: '"preview"',
  },
  logLevel: 'error',
  plugins: [
    {
      name: 'stub-permissions',
      setup(build) {
        build.onResolve({ filter: /permissions\/session-permissions$/ }, () => ({
          path: path.resolve('preview/stub-permissions.ts'),
        }));
        build.onResolve({ filter: /^\.\/api$/ }, (args) =>
          args.importer.includes('screens/accounting')
            ? { path: path.resolve('preview/stub-accounting-api.ts') }
            : undefined,
        );
        build.onResolve({ filter: /api\/client$/ }, (args) =>
          args.importer.includes('android/src/lib/store')
            ? { path: path.resolve('preview/stub-inventory-client.ts') }
            : { path: path.resolve('preview/stub-api-client.ts') },
        );
      },
    },
  ],
});
