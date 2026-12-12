import * as esbuild from 'esbuild';
import path from 'node:path';

await esbuild.build({
  entryPoints: ['preview/main.tsx'],
  bundle: true,
  format: 'esm',
  outfile: 'preview/bundle.js',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"development"' },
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
        build.onResolve({ filter: /api\/client$/ }, () => ({
          path: path.resolve('preview/stub-api-client.ts'),
        }));
      },
    },
  ],
});
