import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Cross-origin isolation lets the voice model use several CPU threads.
const isolate = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
}

export default defineConfig({
  plugins: [react()],
  // in development, /api goes to the live site (the voice server's key lives there, not on this computer)
  server: { headers: isolate, proxy: { '/api': { target: process.env.LISTEN_API || 'https://listen-mocha.vercel.app', changeOrigin: true } } },
  preview: { headers: isolate },
  worker: { format: 'es' },
  build: { target: 'es2022' },
})
