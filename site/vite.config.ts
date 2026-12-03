import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import site from './site.config.json' with { type: 'json' }
import githubRelease from '../api/github-release.mjs'

const root = fileURLToPath(new URL('.', import.meta.url))
export default defineConfig({
  root,
  base: './',
  cacheDir: resolve(root, '../node_modules/.vite/tide-site'),
  publicDir: resolve(root, '.generated/public'),
  plugins: [
    {
      name: 'tide-public-release',
      configureServer(server) {
        server.middlewares.use('/api/github-release', githubRelease)
      },
      configurePreviewServer(server) {
        server.middlewares.use('/api/github-release', githubRelease)
      },
    },
  ],
  server: {
    host: '127.0.0.1',
    port: site.port,
    strictPort: true,
    fs: {
      allow: [resolve(root, '..')],
      deny: [
        '.env',
        '.env.*',
        '**/.git/**',
        '**/src-tauri/**',
        '**/.agents/**',
        '**/.ai/**',
        '*.{pem,key,crt}',
      ],
    },
  },
  preview: { host: '127.0.0.1', port: site.port, strictPort: true },
  build: {
    outDir: resolve(root, '../site-dist'),
    emptyOutDir: true,
    target: 'safari15',
    sourcemap: false,
  },
})
