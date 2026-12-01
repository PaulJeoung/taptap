import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'

const apiPort = Number(process.env.API_PORT ?? 5174)

export default defineConfig({
  root: 'web',
  envDir: fileURLToPath(new URL('.', import.meta.url)), // 루트 .env 의 VITE_* 사용
  plugins: [vue()],
  resolve: {
    alias: {
      '@core': fileURLToPath(new URL('./core/src', import.meta.url)),
      '@': fileURLToPath(new URL('./web/src', import.meta.url)),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    // Host 유지(changeOrigin: false) — 서버의 출처(Origin) 확인과 맞추기 위함
    proxy: { '/api': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false } },
    fs: { allow: ['..'] },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1500,
  },
})
