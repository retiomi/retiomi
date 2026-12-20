import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Single-page app. The worker is referenced with `new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' })`
// and bundled as its own chunk. In development the proxy's three route families are forwarded to a local proxy.
export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022', sourcemap: false },
  worker: { format: 'es' },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8080',
      '/packs': 'http://localhost:8080',
      '/theme': 'http://localhost:8080',
    },
  },
});
