import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { workbenchImportMap, workbenchInputs } from './workbenches';

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/* Editor's editor: built once into dist/ and served by Editor's own server (editor/server/server.mjs), with the
   workbenches of BobbyFilm's own plugins as entries of their own (workbenches.ts) */
export default defineConfig({
  root: __dirname,
  plugins: [react(), tailwind(), workbenchImportMap()],
  resolve: { alias: { '@': at('./src') } },
  build: {
    /* keep the old assets: a running Editor keeps loading the pages it has open, and emptying a folder of hundreds of
       files in one go is slow (and can be blocked by a bulk-delete guard) */
    outDir: 'dist', emptyOutDir: false, target: 'es2022', sourcemap: false,
    /* a workbench's entry keeps what it exports (its element): it is imported by name, from outside the build */
    rollupOptions: { preserveEntrySignatures: 'exports-only', input: { main: at('./index.html'), ...workbenchInputs() } },
  },
});
