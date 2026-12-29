import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
const server = {
  fs: {
    deny: [
      '.env',
      '.env.*',
      '**/.env*',
      '**/*.{crt,pem,key}',
      '**/.git/**',
      '**/.devora/**',
      '**/apps/api/**',
      '**/services/**',
    ],
  },
  port: 3000,
  strictPort: true,
  proxy: { '/api': { target: 'http://127.0.0.1:4100', ws: true } },
}
export default defineConfig({ plugins: [react()], server, preview: server })
