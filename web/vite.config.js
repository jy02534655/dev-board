import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5175,
    proxy: {
      '/api': {
        target: 'http://localhost:5180',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://localhost:5180',
        ws: true,
      },
    },
  },
  // vite preview（UI 冒烟用）同样需要 /api 代理；目标可用 DEVBOARD_API_TARGET 覆盖到临时测试端口
  preview: {
    host: '127.0.0.1',
    port: 4173,
    proxy: {
      '/api': {
        target: process.env.DEVBOARD_API_TARGET || 'http://localhost:5180',
        changeOrigin: true,
      },
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'vue-vendor': ['vue', 'vue-router', 'pinia', 'vue-i18n'],
          'element-plus': ['element-plus', '@element-plus/icons-vue'],
          'markdown': ['marked', 'highlight.js'],
          'lodash': ['lodash'],
        },
      },
    },
  },
});
