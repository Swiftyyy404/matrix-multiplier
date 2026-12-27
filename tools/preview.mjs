// Serves dist/ the way GitHub Pages does: under its sub-path, with the 404 page.   npm run preview [port]
import { createServer } from 'node:http';
import { readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';

const port = +process.argv[2] || 8100, base = '/matrix-multiplier/';
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.xml': 'application/xml', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json' };
createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file = path.startsWith(base) ? join('dist', normalize('/' + path.slice(base.length))) : '';
  if (path.endsWith('/')) file = file && join(file, 'index.html');
  try {
    if (!statSync(file).isFile()) throw 0;
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' }).end(readFileSync(file));
  } catch { res.writeHead(404, { 'Content-Type': types['.html'] }).end(readFileSync('dist/404.html')); }
}).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}${base}`));
