import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  // API_PROXY_TARGET (in spa/.env.local) points the dev server's /api at a
  // deployed API, matching the path CloudFront forwards in production.
  const { API_PROXY_TARGET } = loadEnv(mode, process.cwd(), '');

  return {
    plugins: [react()],
    server: API_PROXY_TARGET
      ? {
          proxy: {
            '/api': { target: API_PROXY_TARGET, changeOrigin: true },
          },
        }
      : undefined,
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
    },
  };
});
