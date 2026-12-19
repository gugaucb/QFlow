import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

function normalizeAppBase(raw: string | undefined): string {
  const trimmed = raw?.trim();
  if (!trimmed || trimmed === '/') {
    return '/';
  }
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const configuredBase = (env.VITE_APP_BASE ?? process.env.VITE_APP_BASE)?.trim();
  // Production builds are base-agnostic by default (`./` + injected <base>),
  // so a single artifact works under `/` or any `WEB_APP_BASE_PATH` (e.g. `/app`).
  const appBase = configuredBase
    ? normalizeAppBase(configuredBase)
    : command === 'build'
      ? './'
      : '/';

  return {
    base: appBase,
    plugins: [react(), tailwindcss()],
    server: {
      proxy: {
        '/api': {
          target: 'http://localhost:3000',
          changeOrigin: true,
        },
      },
    },
    build: {
      modulePreload: {
        resolveDependencies: (_filename, deps) =>
          deps.filter((dep) => !dep.includes('demo-isolated')),
      },
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('/src/routes/demo') || id.includes('/src/transports/local-demo-transport')) {
              return 'demo-isolated';
            }
            return undefined;
          },
        },
      },
    },
  };
});
