import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { kotoHubAiBridgePlugin } from './src/server/ai_bridge.js';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), kotoHubAiBridgePlugin()],
  optimizeDeps: {
    exclude: ['@sqlite.org/sqlite-wasm'],
  },
  build: {
    target: 'es2022',
  },
});
