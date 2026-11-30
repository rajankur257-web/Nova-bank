import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: false,
    root: './',
    environment: 'node',
    setupFiles: ['./vitest.setup.ts'],
    testTimeout: 20_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      include: [
        'src/modules/transfers/**/*.ts',
        'src/modules/risk/**/*.ts',
        'src/modules/prisma/**/*.ts',
        'src/modules/reconciliation/**/*.ts',
      ],
      exclude: ['**/*.spec.ts', '**/dto/**', '**/*.types.ts', '**/*.module.ts'],
      thresholds: {
        lines: 82,
        statements: 82,
        functions: 82,
        branches: 78,
      },
    },
  },
  plugins: [
    swc.vite({
      module: { type: 'es6' },
    }),
  ],
});
