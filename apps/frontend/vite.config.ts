import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const projectRoot = fileURLToPath(new URL('../..', import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, projectRoot, '');
  const backendHost = env.BACKEND_HOST || '127.0.0.1';
  const backendPort = Number(env.BACKEND_PORT || '3000');
  const frontendPort = Number(env.FRONTEND_PORT || '5173');
  for (const port of [backendPort, frontendPort]) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('前后端端口必须为 1–65535 的整数');
    }
  }
  const proxy = {
    '^/api(?:[/?]|$)': { target: `http://${backendHost}:${backendPort}` },
  };
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    envDir: projectRoot,
    server: {
      host: env.FRONTEND_HOST || '127.0.0.1',
      port: frontendPort,
      strictPort: true,
      proxy,
    },
    preview: {
      host: env.FRONTEND_HOST || '127.0.0.1',
      port: 4173,
      strictPort: true,
      proxy,
    },
  };
});
