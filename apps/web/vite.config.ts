import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base: the build runs from any folder or static host.
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
    assetsInlineLimit: 0,
    // The 3D engine (Babylon) is a separate chunk loaded only when the player opens 3D:
    // the first download is the 2D board, the game core and the UI.
    modulePreload: { polyfill: false, resolveDependencies: () => [] },
    // Two pages: the game app and the separate player page (سجل اللاعبين).
    rollupOptions: { input: { main: fileURLToPath(new URL('./index.html', import.meta.url)), player: fileURLToPath(new URL('./player.html', import.meta.url)) } },
  },
  server: { port: 5173 },
});
