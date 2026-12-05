import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const appxRoot = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig({
  root: appxRoot,
  resolve: {
    alias: {
      '@': appxRoot
    }
  },
  test: {
    environment: 'happy-dom',
    include: ['tests/**/*.test.ts'],
    restoreMocks: true
  }
})
