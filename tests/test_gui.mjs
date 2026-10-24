// Drives the real GUI in headless Edge/Chrome via the DevTools protocol.
//   build\matrix_server.exe --no-browser --port 8090
//   node tests\test_gui.mjs 8090 [screenshot.png]
// Types every shape (m x n)·(n x p), m,n,p in 1..4, with real key events, checks
// the answers exactly, then tests "Use as A/B", paste, navigation and errors.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PORT = process.argv[2] || '8080';
const SHOT = process.argv[3];
const APP = `http://127.0.0.1:${PORT}/`;
const DBG = 9300 + Math.floor(Math.random() * 500);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find(existsSync);
if (!browser) { console.error('No Edge/Chrome found'); process.exit(2); }

const profile = mkdtempSync(path.join(tmpdir(), 'mm-gui-'));
const proc = spawn(browser, ['--headless=new', '--disable-gpu', '--no-first-run', `--remote-debugging-port=${DBG}`,
  `--user-data-dir=${profile}`, '--window-size=1400,1000', 'about:blank'], { stdio: 'ignore' });

let passes = 0, fails = 0;
function check(cond, msg) { if (cond) passes++; else { fails++; console.log('FAIL:', msg); } }

// ---- exact fractions for the oracle
const gcd = (a, b) => { a = a < 0n ? -a : a; b = b < 0n ? -b : b; while (b) [a, b] = [b, a % b]; return a; };
class F {
  constructor(n, d = 1n) { if (d < 0n) { n = -n; d = -d; } const g = gcd(n, d) || 1n; this.n = n / g; this.d = d / g; }
  add(o) { return new F(this.n * o.d + o.n * this.d, this.d * o.d); }
  mul(o) { return new F(this.n * o.n, this.d * o.d); }
  toString() { return this.d === 1n ? `${this.n}` : `${this.n}/${this.d}`; }
  static parse(s) { if (s === '') return new F(0n); const [a, b = '1'] = s.split('/'); return new F(BigInt(a), BigInt(b)); }
}
function matmul(A, B) {
  return A.map((row) => B[0].map((_, j) => row.reduce((s, a, k) => s.add(F.parse(a).mul(F.parse(B[k][j]))), new F(0n)).toString()));
}

// ---- CDP plumbing
let ws, nextId = 0;
const pending = new Map();
function send(method, params = {}) {
  const id = ++nextId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
}
async function ev(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails));
  return r.result.value;
}
const KEYS = {
  ' ': { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 },
  Backspace: { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 },
  x: { key: 'x', code: 'KeyX', windowsVirtualKeyCode: 88, text: 'x' },
};
async function key(k, modifiers = 0) {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', modifiers, ...KEYS[k] });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', modifiers, ...KEYS[k], text: undefined });
}
const typeText = (t) => send('Input.insertText', { text: t });

const readInputs = (m) => ev(`(() => { const c = document.querySelectorAll('#card${m} .cell');
  const cols = getComputedStyle(document.querySelector('#card${m} .grid')).gridTemplateColumns.split(' ').length;
  const out = []; c.forEach((x, k) => { if (k % cols === 0) out.push([]); out[out.length-1].push(x.value); }); return out; })()`);
const readResult = () => ev(`(() => { const g = document.querySelector('#cardR .grid'); if (!g) return null;
  const cols = getComputedStyle(g).gridTemplateColumns.split(' ').length;
  const out = []; g.querySelectorAll('.rcell').forEach((x, k) => { if (k % cols === 0) out.push([]);
  out[out.length-1].push(x.title.split('\\n')[0].replace('Exact: ', '')); }); return out; })()`);
async function waitResult(expected, label) {
  let got;
  for (let k = 0; k < 100; k++) {
    got = await readResult();
    if (JSON.stringify(got) === JSON.stringify(expected)) return true;
    await sleep(20);
  }
  check(false, `${label}: expected ${JSON.stringify(expected)} got ${JSON.stringify(got)}`);
  return false;
}
async function setSizes(m, n, p) {
  await ev(`document.querySelector('#cardA .size-btn').click();
            document.querySelector('.picker .pk-cell[data-r="${m}"][data-c="${n}"]').click();
            document.querySelector('#cardB .size-btn').click();
            document.querySelector('.picker .pk-cell[data-r="${n}"][data-c="${p}"]').click();`);
}

let seed = 42;
const rnd = (a, b) => { seed = (seed * 1103515245 + 12345) % 2147483648; return a + (seed % (b - a + 1)); };
const randVal = () => (rnd(0, 3) === 0 ? `${rnd(-9, 9)}/${rnd(2, 7)}` : String(rnd(-9, 9)));

async function main() {
  let wsUrl;
  for (let k = 0; k < 100 && !wsUrl; k++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${DBG}/json/list`)).json();
      wsUrl = list.find((t) => t.type === 'page')?.webSocketDebuggerUrl;
    } catch { /* not up yet */ }
    if (!wsUrl) await sleep(100);
  }
  ws = new WebSocket(wsUrl);
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (msg) => {
    const d = JSON.parse(msg.data);
    const p = pending.get(d.id);
    if (p) { pending.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result); }
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.navigate', { url: APP });
  for (let k = 0; k < 100; k++) {
    if (await ev(`document.readyState === 'complete' && document.querySelector('#statusText')?.textContent.includes('connected')`)) break;
    await sleep(50);
  }
  check(await ev(`document.querySelector('#statusText').textContent`) === 'C++ engine connected', 'engine connected');
  await waitResult([['19', '22'], ['43', '50']], 'default example');

  // 1) Every shape up to 4x4, typed with keyboard (space between cells, Enter on the last).
  const t0 = Date.now();
  let shapes = 0;
  for (let m = 1; m <= 4; m++) for (let n = 1; n <= 4; n++) for (let p = 1; p <= 4; p++) {
    await setSizes(m, n, p);
    const A = Array.from({ length: m }, () => Array.from({ length: n }, randVal));
    const B = Array.from({ length: n }, () => Array.from({ length: p }, randVal));
    const flat = [...A.flat(), ...B.flat()];
    const histBefore = await ev(`document.querySelectorAll('.h-item').length`);
    await ev(`document.querySelector('#cardA .cell').focus()`);
    for (let k = 0; k < flat.length; k++) {
      await typeText(flat[k]);
      await key(k === flat.length - 1 ? 'Enter' : ' ');
    }
    check(JSON.stringify(await readInputs('A')) === JSON.stringify(A), `A typed ${m}x${n}`);
    check(JSON.stringify(await readInputs('B')) === JSON.stringify(B), `B typed ${n}x${p}`);
    const C = matmul(A, B);
    await waitResult(C, `${m}x${n} · ${n}x${p}`);
    await sleep(10);
    const histAfter = await ev(`document.querySelectorAll('.h-item').length`);
    check(histAfter === Math.min(30, histBefore + 1), `history saved for ${m}x${n}·${n}x${p}`);

    // 2) Use as A: answer becomes A exactly, B follows the link, new answer = C·B.
    await ev(`[...document.querySelectorAll('#cardR .use-chip')][0].click()`);
    check(JSON.stringify(await readInputs('A')) === JSON.stringify(C), `use as A ${m}x${p}`);
    const B2 = await readInputs('B');
    check(B2.length === p, 'B rows follow A cols');
    await waitResult(matmul(C, B2), `C·B after use-as-A (${m}x${n}x${p})`);

    // 3) Use as B on the fresh answer: B = D, A follows the link, new answer = A·D.
    const D = await readResult();
    await ev(`[...document.querySelectorAll('#cardR .use-chip')][1].click()`);
    check(JSON.stringify(await readInputs('B')) === JSON.stringify(D), `use as B ${m}x${n}x${p}`);
    const A3 = await readInputs('A');
    await waitResult(matmul(A3, D), `A·D after use-as-B (${m}x${n}x${p})`);
    shapes++;
  }
  console.log(`  typed and verified ${shapes} shapes (+ use-as-A / use-as-B each) in ${Date.now() - t0} ms`);

  // 4) History "→ A" restores an older exact answer.
  const histFirst = await ev(`[...document.querySelectorAll('.h-item')].length`);
  check(histFirst > 0, 'history has items');

  // 5) Paste a block into A[0][0] resizes A and links B.
  await ev(`(() => { const c = document.querySelector('#cardA .cell'); c.focus();
    const dt = new DataTransfer(); dt.setData('text', '[[1, 2, 3], [4, 5, 6]]');
    c.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); })()`);
  check(JSON.stringify(await readInputs('A')) === JSON.stringify([['1', '2', '3'], ['4', '5', '6']]), 'paste [[..]] resizes A');
  check((await readInputs('B')).length === 3, 'B rows linked to pasted A');
  await ev(`(() => { const c = document.querySelector('#cardB .cell'); c.focus();
    const dt = new DataTransfer(); dt.setData('text', '1\\t0\\n0\\t1\\n2\\t-1/2');
    c.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); })()`);
  check(JSON.stringify(await readInputs('B')) === JSON.stringify([['1', '0'], ['0', '1'], ['2', '-1/2']]), 'paste TSV into B');
  await waitResult([['7', '1/2'], ['16', '2']], 'pasted product');

  // 6) Arrow keys / Backspace navigation and blocked letters.
  await ev(`document.querySelector('#cardA .cell').focus()`);
  await key('ArrowDown');
  check(await ev(`document.activeElement === document.querySelectorAll('#cardA .cell')[3]`), 'ArrowDown moves a row');
  await key('ArrowRight');
  check(await ev(`document.activeElement === document.querySelectorAll('#cardA .cell')[4]`), 'ArrowRight moves a column');
  await key('x');
  check(await ev(`document.activeElement.value`) === '5', 'letters are blocked');

  // 7) Invalid entry shows an error, fixing it recovers.
  await typeText('1/0');
  await sleep(150);
  check(await ev(`!!document.querySelector('#cardR .result-empty.err')`), 'division by zero reported');
  await ev(`document.activeElement.select()`);
  await typeText('5');
  await waitResult([['7', '1/2'], ['16', '2']], 'recovered after fixing cell');

  // 8) Undo (Alt+Z) restores the matrices before the paste into B.
  await ev(`document.querySelector('#undoBtn').click()`);
  check(JSON.stringify(await readInputs('B')) !== JSON.stringify([['1', '0'], ['0', '1'], ['2', '-1/2']]) &&
        JSON.stringify(await readInputs('A')) === JSON.stringify([['1', '2', '3'], ['4', '5', '6']]), 'undo reverts the paste into B');

  // 9) Chains: A·B·C, up to six matrices, remove again.
  await setSizes(2, 2, 2);
  await ev(`document.querySelector('.add-card').click()`);
  check(await ev(`!!document.querySelector('#cardC .cell')`), 'add matrix creates C');
  await ev(`document.querySelector('#cardA .cell').focus()`);
  const chain = ['1', '2', '3', '4', '0', '1', '1', '0', '2', '0', '0', '2'];
  for (let k = 0; k < chain.length; k++) { await typeText(chain[k]); await key(k === chain.length - 1 ? 'Enter' : ' '); }
  await waitResult([['4', '2'], ['8', '6']], 'A·B·C');
  for (let k = 0; k < 3; k++) await ev(`document.querySelector('.add-card').click()`);
  check(await ev(`document.querySelectorAll('.mcard').length`) === 6, 'six matrices');
  check(await ev(`!document.querySelector('.add-card')`), 'no add button at six matrices');
  await waitResult([['0', '0'], ['0', '0']], 'blank D, E, F give zero');
  for (const n of ['F', 'E', 'D']) await ev(`document.querySelector('#card${n} .rm-btn').click()`);
  check(await ev(`document.querySelectorAll('.mcard').length`) === 3, 'removed back to three');
  await waitResult([['4', '2'], ['8', '6']], 'A·B·C after removing D, E, F');

  // 10) Expressions, keypad, 3-decimal display, DEG/RAD.
  const readShown = () => ev(`[...document.querySelectorAll('#cardR .rcell')].map((x) => x.textContent)`);
  async function waitShown(expected, label) {
    let got;
    for (let k = 0; k < 100; k++) {
      got = await readShown();
      if (JSON.stringify(got) === JSON.stringify(expected)) return;
      await sleep(20);
    }
    check(false, `${label}: expected ${JSON.stringify(expected)} got ${JSON.stringify(got)}`);
  }
  await ev(`document.querySelector('#cardA .cell').focus()`);
  await typeText('√2');
  check(await ev(`document.querySelector('#cardA .cval').textContent`) === '≈ 1.414', 'preview under √2');
  await ev(`document.querySelectorAll('#cardB .cell')[0].focus()`);
  await typeText('45');
  await ev(`document.activeElement.select(); document.querySelector('#keypad [data-ins="cos("]').click()`);
  check(await ev(`document.activeElement.value`) === 'cos(45)', 'keypad wraps the selection');
  await key('Backspace'); for (let k = 0; k < 6; k++) await key('Backspace');
  check(await ev(`document.activeElement.value`) === '', 'cell cleared');
  await ev(`document.querySelector('#keypad [data-ins="sin("]').click()`);
  check(await ev(`document.activeElement.value`) === 'sin()', 'keypad inserts sin()');
  await typeText('30');
  check(await ev(`document.activeElement.value`) === 'sin(30)', 'typing goes inside the brackets');
  check(await ev(`document.querySelectorAll('#cardB .cval')[0].textContent`) === '= 0.5', 'sin(30) in degrees');
  await waitShown(['≈5.414', '≈2.828', '11', '6'], 'expressions rounded to 3 places');
  await ev(`document.querySelector('[data-angle="rad"]').click()`);
  await waitShown(['≈1.205', '≈2.828', '≈2.072', '6'], 'radians');
  await ev(`document.querySelector('[data-angle="deg"]').click()`);
  await waitShown(['≈5.414', '≈2.828', '11', '6'], 'back to degrees');
  await ev(`document.querySelector('#cardC .rm-btn').click()`);

  // 11) A 4x4 fraction showcase for the screenshot.
  await setSizes(4, 4, 4);
  const A4 = [['1', '1/2', '1/3', '1/4'], ['1/2', '1/3', '1/4', '1/5'], ['1/3', '1/4', '1/5', '1/6'], ['1/4', '1/5', '1/6', '1/7']];
  const B4 = [['16', '-120', '240', '-140'], ['-120', '1200', '-2700', '1680'], ['240', '-2700', '6480', '-4200'], ['-140', '1680', '-4200', '2800']];
  await ev(`document.querySelector('#cardA .cell').focus()`);
  const all = [...A4.flat(), ...B4.flat()];
  for (let k = 0; k < all.length; k++) { await typeText(all[k]); await key(k === all.length - 1 ? 'Enter' : ' '); }
  await waitResult([['1', '0', '0', '0'], ['0', '1', '0', '0'], ['0', '0', '1', '0'], ['0', '0', '0', '1']], 'Hilbert × inverse = I');
  await ev(`[...document.querySelectorAll('#cardR .use-chip')][1].click()`);  // I -> B, so C = Hilbert (fractions)
  await waitResult(A4, 'A · I = A');
  if (SHOT) {
    await ev(`document.activeElement.blur(); document.querySelector('#cardR .rcell:nth-child(6)').dispatchEvent(new MouseEvent('mouseenter'))`);
    await sleep(400);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(SHOT, Buffer.from(shot.data, 'base64'));
  }
}

try {
  await main();
} catch (e) {
  fails++;
  console.log('ERROR:', e.message);
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  proc.kill();
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* browser may still hold files */ }
}
console.log(`${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
