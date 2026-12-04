import { fileURLToPath, URL } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Alias @/ to apps/web/src and @cvc/shared to source so Vite HMR & Vitest pick up changes.
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      '@cvc/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)),
    },
  },
  server: {
    host: true,
    port: 5173,
    // Dev: same-origin proxy to the api container (Docker-only).
    proxy: {
      '/api': { target: 'http://api:3000', changeOrigin: true },
      '/ws': { target: 'http://api:3000', ws: true, changeOrigin: true },
      '/socket.io': { target: 'http://api:3000', ws: true, changeOrigin: true },
      '/public-media': { target: 'http://seaweedfs:9000/cvc-public', changeOrigin: true },
      '/docs': { target: 'http://api:3000', changeOrigin: true },
      '/health': { target: 'http://api:3000', changeOrigin: true },
      '/ready': { target: 'http://api:3000', changeOrigin: true },
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    testTimeout: 15000,
    fileParallelism: false,
    include: ['src/**/*.spec.{ts,tsx}', 'src/**/*.test.{ts,tsx}'],
  },
});
