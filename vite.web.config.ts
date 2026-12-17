import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * 浏览器预览配置：同一套 React 界面，在没有 Electron 预加载接口时
 * 自动切换到内置的模拟 NAS（见 src/renderer/src/mock）。
 */
export default defineConfig({
  root: resolve('src/renderer'),
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      '@shared': resolve('src/shared'),
      '@renderer': resolve('src/renderer/src')
    }
  },
  server: {
    port: 5199,
    host: '0.0.0.0'
  },
  build: {
    outDir: resolve('preview'),
    emptyOutDir: true
  }
})
