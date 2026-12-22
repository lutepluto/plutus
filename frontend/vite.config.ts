import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { loadEnv, type ProxyOptions } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const FRONTEND_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(FRONTEND_DIR, '..');

function isPidAlive(pid: unknown): boolean {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function readRuntimeBackendUrl(dataDir: string): string | null {
  const runtimeFile = path.join(dataDir, '.backend.json');
  try {
    if (!fs.existsSync(runtimeFile)) return null;
    const raw = JSON.parse(fs.readFileSync(runtimeFile, 'utf-8')) as {
      url?: unknown;
      pid?: unknown;
    };
    if (typeof raw.url === 'string' && raw.url.startsWith('http') && isPidAlive(raw.pid)) {
      return raw.url;
    }
  } catch {
    // ignore transient read or JSON parse errors
  }
  return null;
}

export default defineConfig(({ mode }) => {
  const rootEnv = loadEnv(mode, REPO_ROOT, '');
  const localEnv = loadEnv(mode, FRONTEND_DIR, '');
  const env = { ...rootEnv, ...localEnv };

  const explicitTarget = env.PLUTUS_API_TARGET;
  const explicitBackendPort = env.BACKEND_PORT;
  const backendHost = env.BACKEND_HOST || '127.0.0.1';
  const defaultBackendPort = explicitBackendPort || '8000';
  const fallbackTarget = explicitTarget || `http://${backendHost}:${defaultBackendPort}`;
  const dataDir = path.resolve(REPO_ROOT, env.PLUTUS_DATA_DIR || 'data');
  const allowRuntimeDiscovery = !explicitTarget && !explicitBackendPort;

  const resolveCurrentTarget = (): string => {
    if (allowRuntimeDiscovery) {
      const discovered = readRuntimeBackendUrl(dataDir);
      if (discovered) return discovered;
    }
    return fallbackTarget;
  };

  const frontendPort = Number.parseInt(env.FRONTEND_PORT || '5173', 10) || 5173;
  let activeTarget = resolveCurrentTarget();
  let liveProxyOptions: ProxyOptions | null = null;

  return {
    plugins: [react(), tailwindcss()],
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      css: false,
      coverage: {
        provider: 'v8',
        reporter: ['text', 'html', 'lcov'],
        reportsDirectory: './coverage',
        include: ['src/**/*.{ts,tsx}'],
        exclude: ['src/**/*.test.{ts,tsx}', 'src/test/**', 'src/vite-env.d.ts'],
        thresholds: { perFile: true, lines: 90, functions: 90, statements: 90, branches: 90 },
      },
    },
    server: {
      port: frontendPort,
      strictPort: false,
      proxy: {
        '/api': {
          target: activeTarget,
          changeOrigin: true,
          configure: (_proxy, proxyOpts) => {
            liveProxyOptions = proxyOpts;
          },
          bypass: (_req, _res, options) => {
            if (allowRuntimeDiscovery) {
              const latest = resolveCurrentTarget();
              if (latest !== activeTarget) {
                activeTarget = latest;
                options.target = latest;
                if (liveProxyOptions) {
                  liveProxyOptions.target = latest;
                }
              }
            }
            return undefined;
          },
        },
      },
    },
  };
});
