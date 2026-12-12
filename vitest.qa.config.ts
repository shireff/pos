import { defineConfig } from 'vitest/config';

// The QA loop's own config: it runs the harness in scripts/qa, which drives the
// real database and the real HTTP API rather than isolated units.
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['scripts/qa/**/*.test.ts'],
    testTimeout: 600000,
    hookTimeout: 600000,
    fileParallelism: false,
  },
});
