import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({ base: './', plugins: [react(), { name: 'strict-csp', apply: 'build', transformIndexHtml: (h) => h.replace("script-src 'self' 'unsafe-inline'", "script-src 'self'") }], worker: { format: 'es' }, build: { chunkSizeWarningLimit: 1500 } })
