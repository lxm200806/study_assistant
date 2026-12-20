import vue from '@vitejs/plugin-vue'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [vue()],
  server: {
    host: '0.0.0.0',
    port: Number(process.env.ADMIN_WEB_PORT || 5081),
    strictPort: true,
    proxy: {
      '/api': { target: 'http://127.0.0.1:3005', changeOrigin: true }
    }
  }
})
