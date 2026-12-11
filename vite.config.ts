import { defineConfig } from 'vite';

// base './' so the build works on GitHub Pages under /GitTutor/ and on any static host.
export default defineConfig({
  base: './',
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
} as any);
