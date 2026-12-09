import {defineConfig} from 'vitest/config';

// Langsame Tests, die Remotion bündeln und mit Headless-Chrome rendern. Aufruf: npm run test:render
export default defineConfig({
  test: {
    include: ['tests/render/**/*.test.ts'],
    testTimeout: 300_000,
    hookTimeout: 300_000,
  },
});
