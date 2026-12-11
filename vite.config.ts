import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Source lives in web/. The build writes one self-contained index.html to the repo root,
// which GitHub Pages serves from the main branch and which is also published as the artifact.
export default defineConfig({
  root: 'web',
  base: './',
  plugins: [viteSingleFile()],
  build: { outDir: '..', emptyOutDir: false, target: 'es2022', chunkSizeWarningLimit: 4000 },
  test: { root: '.', include: ['tests/**/*.test.ts'], environment: 'node' },
});
