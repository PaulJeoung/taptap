import { defineConfig } from 'vitest/config'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  resolve: {
    alias: { '@core': fileURLToPath(new URL('./core/src', import.meta.url)) },
  },
  test: {
    include: ['core/test/**/*.test.ts', 'server/test/**/*.test.ts'],
    environment: 'node',
  },
})
