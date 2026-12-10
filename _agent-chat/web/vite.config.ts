// 개발: `npm run dev:was`(별도 서버 4318 · 복사 DB) + `npm run dev`(5173). 공유 4317 에는 붙지 않는다.
// 빌드 결과는 CSP(server.mjs PAGE_CSP) 아래에서 돌아야 한다 — 인라인 스크립트 · data: 자원 · <style> 주입 금지
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const WAS = process.env.AGENT_CHAT_DEV_WAS || 'http://127.0.0.1:4318';

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsInlineLimit: 0, // 작은 파일을 data: 로 넣지 않는다(CSP font-src · img-src)
    modulePreload: { polyfill: false }, // 인라인 스크립트를 만들지 않는다
    sourcemap: false,
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      // 서버는 Origin · Host 를 검사한다 — 사용자 글 · 서버 끄기 · 에이전트 추가는 같은 Origin 이어야 받는다
      '/api': {
        target: WAS,
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on('proxyReq', (req) => req.setHeader('origin', WAS));
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['src/test-setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
