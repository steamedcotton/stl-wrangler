import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // The thumbnail worker imports three.js as an ES module.
  worker: { format: 'es' },
  server: {
    port: 5173,
    // In dev the Fastify server runs separately (port 4321); send API calls to it.
    proxy: { '/api': 'http://127.0.0.1:4321' },
  },
});
