import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replace(/\\/g, '/');
          if (!normalized.includes('/node_modules/')) return undefined;
          if (
            normalized.includes('/node_modules/react/') ||
            normalized.includes('/node_modules/react-dom/') ||
            normalized.includes('/node_modules/react-router') ||
            normalized.includes('/node_modules/scheduler/')
          ) {
            return 'react-vendor';
          }
          if (normalized.includes('/node_modules/katex/')) {
            return 'katex-vendor';
          }
          if (
            normalized.includes('/node_modules/react-markdown/') ||
            normalized.includes('/node_modules/remark-') ||
            normalized.includes('/node_modules/rehype-') ||
            normalized.includes('/node_modules/highlight.js/') ||
            normalized.includes('/node_modules/lowlight/') ||
            normalized.includes('/node_modules/micromark') ||
            normalized.includes('/node_modules/mdast-') ||
            normalized.includes('/node_modules/hast-') ||
            normalized.includes('/node_modules/unified/') ||
            normalized.includes('/node_modules/unist-') ||
            normalized.includes('/node_modules/vfile')
          ) {
            return 'markdown-vendor';
          }
          return undefined;
        },
      },
    },
  },
  server: {
  host: '127.0.0.1',
  port: 5173,
  open: true, // 启动后自动在浏览器打开页面，不用手动复制网址
  },
});
