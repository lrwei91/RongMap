import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 4173,
    // 线上由 nginx 转发到本地 Node 服务，Node 服务直接复用 api/ 下的 (req, res) handler。
    // 开发期 Vite 只做反向代理，不承载 API 逻辑。
    proxy: {
      '/api': 'http://localhost:3000'
    }
  },
  build: {
    target: 'es2020',
    sourcemap: true
  }
});
