import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base: the build runs from any folder or static host.
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
    assetsInlineLimit: 0,
    // One JS file: fewer requests on mobile networks and simpler static hosting.
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
  server: { port: 5173 },
});
