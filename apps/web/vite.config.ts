import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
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
});
