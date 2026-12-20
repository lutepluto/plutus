import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const backendHost = env.BACKEND_HOST || '127.0.0.1';
  const backendPort = env.BACKEND_PORT || '8000';
  const apiTarget = env.PLUTUS_API_TARGET || `http://${backendHost}:${backendPort}`;
  const frontendPort = Number.parseInt(env.FRONTEND_PORT || '5173', 10) || 5173;

  return {
    plugins: [react(), tailwindcss()],
    server: {
      port: frontendPort,
      strictPort: false,
      proxy: {
        '/api': {
          target: apiTarget,
          changeOrigin: true,
        },
      },
    },
  };
});
