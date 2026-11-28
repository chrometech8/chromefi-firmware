import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // Polling, not inotify: this dev server runs inside WSL against a /mnt/<drive> (DrvFs)
    // checkout, and DrvFs doesn't propagate native file-change notifications to Linux watchers.
    watch: { usePolling: true },
    // The router serves the built frontend and /cgi-bin from the same origin (one uhttpd
    // instance); in dev, proxy /cgi-bin to the local devserver (../devserver/run.sh) so fetches
    // from the Vite dev server work the same way without a real router.
    proxy: {
      '/cgi-bin': 'http://127.0.0.1:8090',
    },
  },
  resolve: {
    alias: [{ find: /^@ds$/, replacement: fileURLToPath(new URL('./src/design-system/index.ts', import.meta.url)) }],
  },
  build: {
    rollupOptions: {
      input: {
        // Client portal, served at device root `/` (insert coins, voucher, status).
        main: resolve(import.meta.dirname, 'index.html'),
        // Admin dashboard, served at device path `/admin/`.
        admin: resolve(import.meta.dirname, 'admin/index.html'),
      },
    },
  },
})
