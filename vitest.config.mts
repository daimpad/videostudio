import {defineConfig} from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts'],
    // Integrationstests starten echtes FFmpeg und brauchen mehr Zeit.
    testTimeout: 60_000,
  },
});
