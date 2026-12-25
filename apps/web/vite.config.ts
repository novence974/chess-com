import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

// The build's version: the commit on Cloudflare Pages (CF_PAGES_COMMIT_SHA) or CI (GITHUB_SHA), a timestamp locally. Baked into the app and written to version.json,
// so an open page can tell when the site has a newer build than the one it is running.
const VERSION = (process.env.CF_PAGES_COMMIT_SHA ?? process.env.GITHUB_SHA ?? '').slice(0, 7) || `dev-${Date.now().toString(36)}`;
const BUILT = new Date().toISOString().slice(0, 16).replace('T', ' ');
const versionFile = (): Plugin => ({
  name: 'version-json', apply: 'build',
  generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: VERSION, built: BUILT }) }); },
});

export default defineConfig({
  // Relative base: the build runs from any folder or static host.
  base: './',
  define: { __APP_VERSION__: JSON.stringify(VERSION), __APP_BUILT__: JSON.stringify(BUILT) },
  plugins: [versionFile()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
    assetsInlineLimit: 0,
    // The 3D engine (Babylon) is a separate chunk loaded only when the player opens 3D:
    // the first download is the 2D board, the game core and the UI.
    modulePreload: { polyfill: false, resolveDependencies: () => [] },
    // Pages: the game app, the player page (سجل اللاعبين), the owner connect page and the
    // admin page (both withheld server-side by Pages Functions until an admin signs in).
    rollupOptions: { input: { main: fileURLToPath(new URL('./index.html', import.meta.url)), player: fileURLToPath(new URL('./player.html', import.meta.url)), connect: fileURLToPath(new URL('./connect.html', import.meta.url)), novence: fileURLToPath(new URL('./novence.html', import.meta.url)) } },
  },
  server: { port: 5173 },
});
