import { defineConfig } from 'vite';

export default defineConfig({
  build: { chunkSizeWarningLimit: 900 }, // three.js pesa más que el límite por defecto
  // `npm run dev` no habla con los AirPods por sí solo: le pide la señal a `node server.mjs`.
  server: {
    proxy: {
      '/api': { target: 'http://127.0.0.1:5178', changeOrigin: true, headers: { origin: 'http://127.0.0.1:5178' } },
    },
  },
});
