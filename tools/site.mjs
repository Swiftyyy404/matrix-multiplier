// Builds the website into dist/: the GUI, the engine as WebAssembly, and the pages around it.
//   npm run site                 needs em++ (Emscripten) on the PATH, or in EMXX
//   SITE_URL=https://example.com/ npm run site      for another address
import { execFileSync } from 'node:child_process';
import { cpSync, copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';

const SITE = (process.env.SITE_URL || 'https://swiftyyy404.github.io/matrix-multiplier/').replace(/\/*$/, '/');
const COUNTER = 'https://matrixmultiplier.goatcounter.com';   // counts visits, see site/visits.js
const BASE = new URL(SITE).pathname;
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const version = git('rev-parse', '--short=10', 'HEAD');

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');
cpSync('web', 'dist', { recursive: true });
for (const f of readdirSync('site')) if (f !== 'head.html') copyFileSync(`site/${f}`, `dist/${f}`);
copyFileSync('docs/media/social-preview.png', 'dist/social-preview.png');

execFileSync(process.env.EMXX || 'em++', ['-std=c++11', '-O3', '-flto', 'src/wasm.cpp', '-o', 'dist/engine-wasm.js',
  '-sMODULARIZE', '-sEXPORT_NAME=createEngine', '-sENVIRONMENT=worker', '-sEXPORTED_RUNTIME_METHODS=cwrap',
  '-sALLOW_MEMORY_GROWTH', '-sSTACK_SIZE=1MB', '-sDYNAMIC_EXECUTION=0', '-sFILESYSTEM=0'],
{ stdio: 'inherit' });

const fill = (s) => s.replaceAll('{{SITE}}', SITE).replaceAll('{{BASE}}', BASE).replaceAll('{{COUNTER}}', COUNTER);
// Browsers keep files for a while, so each version asks for its own copies.
const stamp = (s) => s.replace(/((?:src|href)="(?!https?:|\.\/)[^"]+\.(?:js|css))"/g, `$1?v=${version}"`);
const edit = (f, fn) => writeFileSync(`dist/${f}`, fn(readFileSync(`dist/${f}`, 'utf8')));
const swap = (s, from, to) => { if (!s.includes(from)) throw new Error(`index.html no longer contains ${from}`); return s.replace(from, to); };

edit('index.html', (s) => {
  s = swap(s, '<html lang="en">', '<html lang="en" data-engine="wasm">');
  s = swap(s, '<title>Matrix Multiplier</title>\n', `<title>Matrix Multiplier: exact answers, and where they come from</title>\n${readFileSync('site/head.html', 'utf8')}`);
  s = swap(s, '<main id="stage"', '<noscript><p>Matrix Multiplier needs JavaScript to run.</p></noscript>\n\n  <main id="stage"');
  s = swap(s, '<script src="app.js"></script>\n', '<script src="app.js"></script>\n  <script src="visits.js" data-counter="{{COUNTER}}"></script>\n');
  return stamp(fill(s));
});
for (const f of ['404.html', 'privacy.html']) edit(f, (s) => stamp(fill(s)));
const day = git('log', '-1', '--format=%cs');
writeFileSync('dist/sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${SITE}</loc><lastmod>${day}</lastmod></url>
  <url><loc>${SITE}privacy.html</loc></url>
</urlset>
`);
writeFileSync('dist/robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${SITE}sitemap.xml\n`);
console.log(`dist/ is ready for ${SITE} (${version})`);
