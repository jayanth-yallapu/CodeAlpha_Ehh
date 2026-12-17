import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    // Forward /api calls to the Express proxy, so the browser sees one origin.
    proxy: {
      '/api': 'http://127.0.0.1:3001',
    },
  },
});
