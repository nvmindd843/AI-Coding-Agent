import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const here = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // monaco-editor's exports map only matches "./*" and "./*.js", so a deep
      // import carrying Vite's "?worker" query fails to resolve. Aliasing the
      // package to its directory resolves those imports from the filesystem
      // instead, which keeps the query intact.
      'monaco-editor': path.resolve(here, 'node_modules/monaco-editor'),
    },
  },
  server: {
    port: 5173,
    host: '127.0.0.1',
    // During development the client runs on its own port and proxies the API,
    // so there is one origin from the browser's point of view either way.
    proxy: {
      '/api': { target: 'http://127.0.0.1:4000', changeOrigin: true },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 1500,
  },
});
