import { availableParallelism } from 'node:os'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { version } from './package.json'
import { releases } from './changes/releases.json'

const installedRelease = releases.find((release) => release.version === version)
const host = process.env.TAURI_DEV_HOST

// https://vite.dev/config/
export default defineConfig({
  define: {
    __TIDE_RELEASE_NOTES__: JSON.stringify(installedRelease?.notes ?? ''),
  },
  plugins: [react(), tailwindcss()],
  // Tauri expects a fixed port; don't auto-switch ports in dev
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: 'ws', host, port: 1421 } : undefined,
    watch: { ignored: ['**/src-tauri/**'] },
  },
  build: {
    // Tauri uses WKWebView on macOS, so align with the Safari version
    target: 'safari15',
    minify: 'oxc',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        // Language packs aren't grouped manually: let Vite split them by dynamic import into their own chunks,
        // so opening a .rs file only downloads the rust pack instead of every pack.
        manualChunks(id) {
          if (id.includes('@xterm/addon-webgl')) return 'xterm-webgl'
          if (id.includes('@xterm')) return 'xterm'
          if (id.includes('@codemirror') && !id.includes('/lang-') && !id.includes('legacy-modes'))
            return 'codemirror'
        },
      },
    },
  },
  test: {
    // vm pools create the jsdom environment once per worker instead of once per test file,
    // cutting environment setup from ~57% of the suite to ~12%. Six workers (or fewer on
    // smaller machines) keep peak RSS near the 12-fork default while cutting wall time.
    pool: 'vmThreads',
    maxWorkers: Math.min(6, availableParallelism()),
  },
})