import { defineConfig, normalizePath, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/* the chat alone, in its own page: the same tree rule as apps/desktop/shell/vite.config.ts (Editor's sources and the
   chat's each name their own src as @/) and the same styles, unscoped */
const EDITOR = join(dirname(createRequire(import.meta.url).resolve('bobbyfilm/package.json')), 'editor/ui/src/');
const CHAT = normalizePath(fileURLToPath(new URL('../src/', import.meta.url)));

function twoTrees(): Plugin {
  return {
    name: 'bobbyfilm-two-trees',
    enforce: 'pre',
    resolveId(source, importer, options) {
      if (!source.startsWith('@/') || !importer) return null;
      const base = normalizePath(importer).startsWith(CHAT) ? CHAT : EDITOR;
      return this.resolve(join(base, source.slice(2)), importer, { ...options, skipSelf: true });
    },
  };
}

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [twoTrees(), react(), tailwind()],
  resolve: { dedupe: ['react', 'react-dom', 'lucide-react'] },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    rollupOptions: { input: fileURLToPath(new URL('./index.html', import.meta.url)) },
  },
});
