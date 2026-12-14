import { defineConfig, normalizePath, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import type { Plugin as PostcssPlugin } from 'postcss';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
/* the workbenches of BobbyFilm's own plugins, built with the editor as Editor's own page builds them */
import { workbenchImportMap, workbenchInputs } from '../../../packages/bobbyfilm/editor/ui/workbenches.ts';

/*
 * The app's window: one page, Editor's editor and the chat beside it, built into shell/dist and served by the app's
 * Editor as its editor (editor-process.mjs `editorDir`). Editor's sources are the open-source ones as they are.
 */
const EDITOR = join(dirname(createRequire(import.meta.url).resolve('bobbyfilm/package.json')), 'editor/ui/src/');
/* with forward slashes, as Vite names files on Windows too */
const CHAT = normalizePath(fileURLToPath(new URL('../chat/src/', import.meta.url)));

/** `@/…` is the importing file's own tree: Editor's files and the chat's each name their `src` so. */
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

/**
 * The chat's styles, kept to the chat: every selector applies inside `.bf-chat` (its column and its layer); `:root`,
 * `html` and `body` mean the chat itself; a theme on the page reaches the chat under it. Rules only a page of the
 * chat's own needed (its title bar, the see-through column, a theme from the system, the focus ring and the timeline
 * cursor Editor already has) are left out.
 */
const scopeChat: PostcssPlugin = {
  postcssPlugin: 'bobbyfilm-scope-chat',
  Once(root, { result }) {
    if (!normalizePath(result.opts.from ?? '').startsWith(CHAT)) return;
    root.walkRules((rule) => {
      if (rule.parent?.type === 'atrule' && /keyframes$/i.test((rule.parent as { name: string }).name)) return;
      const selectors = new Set<string>();
      for (const raw of rule.selectors) {
        const s = raw.trim();
        if (/:not\(\[data-theme\]\)|data-assets-open|bobbyfilm-inset-titlebar|bobbyfilm-fullscreen|tl-scrubbing|data-focus-nav/.test(s)) continue;
        const page = /^(?::root|html|body)(?![\w-])/.exec(s);
        const theme = /^\[data-theme='(?:light|dark)'\]/.exec(s);
        if (page) selectors.add(`.bf-chat${s.slice(page[0].length)}`);
        else if (theme) selectors.add(`${theme[0]} .bf-chat${s.slice(theme[0].length)}`);
        else selectors.add(`.bf-chat ${s}`);
      }
      if (selectors.size) rule.selectors = [...selectors];
      else rule.remove();
    });
  },
};

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [twoTrees(), react(), tailwind(), workbenchImportMap()],
  css: { postcss: { plugins: [scopeChat] } },
  /* one React for both trees (each would find its own package's otherwise) */
  resolve: { dedupe: ['react', 'react-dom', 'lucide-react'] },
  build: {
    outDir: 'dist', emptyOutDir: true, target: 'es2022', sourcemap: false,
    /* a workbench's entry keeps what it exports (its element): it is imported by name, from outside the build */
    rollupOptions: { preserveEntrySignatures: 'exports-only', input: { main: fileURLToPath(new URL('./index.html', import.meta.url)), ...workbenchInputs() } },
  },
});
