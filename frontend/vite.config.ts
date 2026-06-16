import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 42034,
    proxy: {
      '/api': {
        target: 'http://localhost:42035',
        changeOrigin: true,
      },
    },
  },
});
