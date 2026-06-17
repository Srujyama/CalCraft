import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the built game can be served from any subdirectory
  // (itch.io, GitHub Pages, a plain file server, etc.).
  base: './',
  server: {
    port: 5173,
    open: false,
  },
  build: {
    target: 'es2022',
    sourcemap: true,
  },
});
