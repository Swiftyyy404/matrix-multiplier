// Bundles the UI libraries into web/vendor so the app works offline with no build step.
//   npm install && npm run vendor
import { build } from 'esbuild';
import { copyFileSync, mkdirSync } from 'node:fs';

mkdirSync('web/vendor', { recursive: true });
await build({
  stdin: {
    resolveDir: '.',
    contents: `
      import 'number-flow';
      export { animate, spring, stagger } from 'motion';
      export { computePosition, offset, flip, shift } from '@floating-ui/dom';
      export {
        createElement as icon, Undo2, Redo2, History, Keyboard, Plus, ChevronDown,
        Dices, Eraser, Copy, ClipboardPaste, Trash2, X, Ellipsis, Settings, ArrowRight,
      } from 'lucide';`,
  },
  bundle: true, minify: true, format: 'iife', globalName: 'UI', target: 'es2022',
  legalComments: 'eof', outfile: 'web/vendor/ui.js',
});
copyFileSync('node_modules/@fontsource-variable/familjen-grotesk/files/familjen-grotesk-latin-wght-normal.woff2',
  'web/vendor/familjen-grotesk.woff2');
