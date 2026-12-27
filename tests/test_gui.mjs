// Drives the real GUI in headless Edge/Chrome via the DevTools protocol.
//   build\matrix_server.exe --no-browser --port 8090
//   node tests\test_gui.mjs 8090            (or a full address, to test the website build)
// Types every shape (m x n)·(n x p), m,n,p in 1..4, with real key events and checks the
// answers exactly, then tests reuse, paste, navigation, undo, chains, expressions, history,
// dragging and errors. Independent parts run side by side, each in its own private window.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const TARGET = process.argv[2] || '8080';
const APP = TARGET.includes('://') ? TARGET : `http://127.0.0.1:${TARGET}/`;
const CI = !!process.env.CI;                 // shared machines are slower: fewer windows at once, more patience
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// A value written as JavaScript, safe to put inside code sent to the page.
const literal = (v) => JSON.stringify(v).replace(/[<>\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const browser = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find(existsSync);
if (!browser) { console.error('No Edge/Chrome found'); process.exit(2); }

const profile = mkdtempSync(path.join(tmpdir(), 'mm-gui-'));
const proc = spawn(browser, ['--headless=new', '--disable-gpu', '--no-first-run', ...(CI ? ['--no-sandbox'] : []), '--remote-debugging-port=0',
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
function send(method, params = {}, sessionId) {
  const id = ++nextId;
  ws.send(JSON.stringify({ id, method, params, sessionId }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
}
const KEYS = {
  ' ': { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 },
  Backspace: { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 },
  Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
  Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  '^': { key: '^', code: 'Digit6', windowsVirtualKeyCode: 54, text: '^' },
  '/': { key: '/', code: 'Slash', windowsVirtualKeyCode: 191, text: '/' },
  x: { key: 'x', code: 'KeyX', windowsVirtualKeyCode: 88, text: 'x' },
  z: { key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90 },
  y: { key: 'y', code: 'KeyY', windowsVirtualKeyCode: 89 },
};
const ALT = 1, CTRL = 2;

// A private window with the app open, plus helpers that act on it.
async function open({ still = false, visits = '0' } = {}) {
  const { browserContextId } = await send('Target.createBrowserContext');
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId, width: 1400, height: 1000 });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const cdp = (m, p) => send(m, p, sessionId);
  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
  if (still) await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  // Tests never reach the visitor counter: nothing is counted, and its total is whatever the test says.
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const real = window.fetch; window.counted = 0; navigator.sendBeacon = () => !!++window.counted;
    window.fetch = (url, ...rest) => String(url).includes('goatcounter') ? Promise.resolve(new Response(${literal(JSON.stringify({ count: visits }))})) : real(url, ...rest); })()` });
  await cdp('Page.navigate', { url: APP });

  const t = { cdp };
  let missed = 0;
  t.ev = async (expression) => {
    const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  t.until = async (expr, label, want = true) => {
    let got;
    for (let k = 0; k < (CI ? 600 : 150); k++) {
      got = await t.ev(expr).catch(() => undefined);
      if (same(got, want)) { passes++; return true; }
      await sleep(20);
    }
    check(false, `${label}: expected ${JSON.stringify(want)} got ${JSON.stringify(got)}`);
    if (++missed === 4) throw new Error('too many failures, skipping the rest');   // each one waits 3 s
    return false;
  };
  t.key = async (k, modifiers = 0) => {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', modifiers, ...KEYS[k], ...(modifiers ? { text: undefined } : {}) });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', modifiers, ...KEYS[k], text: undefined });
  };
  t.type = (text) => cdp('Input.insertText', { text });
  t.fill = async (list) => {   // Space between cells, Enter on the last
    await t.focus('A', 0, 0);
    for (let k = 0; k < list.length; k++) { await t.type(list[k]); await t.key(k === list.length - 1 ? 'Enter' : ' '); }
  };
  t.focus = (m, i, j) => t.ev(`document.querySelector('.in[data-m="${m}"][data-i="${i}"][data-j="${j}"] input').focus()`);
  t.at = () => t.ev(`(() => { const e = document.activeElement.closest('.tile'); return e && (e.dataset.m || 'P' + e.dataset.p) + e.dataset.i + e.dataset.j; })()`);
  const rows = (sel, val) => `(() => { const out = []; for (const x of document.querySelectorAll('${sel}')) (out[x.dataset.i] ||= [])[x.dataset.j] = ${val}; return out; })()`;
  t.input = (m) => t.ev(rows(`.in[data-m="${m}"]`, 'x.firstChild.dataset.v'));
  const lastP = `document.querySelectorAll('.group[data-tone="green"], .group[data-tone="mid"]').length`;
  t.exact = (want, label) => t.until(`(() => { const p = ${lastP}; return ${rows(`.ans[data-p="' + p + '"]`, 'x.dataset.f ?? null')}; })()`, label, want);
  t.shown = (want, label) => t.until(`(() => { const p = ${lastP}; return ${rows(`.ans[data-p="' + p + '"]`, 'x.dataset.d ?? null')}; })()`, label, want);
  t.step = (k, want, label) => t.until(rows(`.ans[data-p="${k}"]`, 'x.dataset.d ?? null'), label, want);
  t.size = (...dims) => t.ev(`${literal(dims)}.forEach((c, k, d) => { if (!k) return;
    document.querySelector('.name[data-m="' + 'ABCDEFGHIJK'[k - 1] + '"] .size').click();
    document.querySelector('.sizes:not([inert]) [data-r="' + d[k - 1] + '"][data-c="' + c + '"]').click(); })`);
  t.titles = () => t.ev(`[...document.querySelectorAll('.title[data-t], #answerBar .title')].map((x) => x.textContent)`);
  t.use = (m) => t.ev(`(() => { document.querySelector('#answerBar .use').click();
    document.querySelectorAll('.uses:not([inert]) .chip')['ABCDEFGHIJK'.indexOf('${m}')].click(); })()`);
  // The answer's line starts under the answer, stays on screen, shares the row of labels and touches none of them.
  t.tidy = (label) => t.until(`(() => { const box = (e) => e.getBoundingClientRect(), bar = box(document.querySelector('#answerBar')), kids = [...document.querySelector('#answerBar').children].map(box);
    const a = box(document.querySelector('.group[data-tone="green"] .ans')), stage = document.querySelector('#stage');
    const right = Math.max(...kids.map((r) => r.right)), others = [...document.querySelectorAll('.title[data-t], .name[data-m="A"]')].map(box).sort((p, q) => p.x - q.x);
    const top = [...document.querySelectorAll('.name:not([data-m="A"])')].map(box).sort((p, q) => p.x - q.x);
    const line = [...others, { x: bar.x, right, y: bar.y }];
    return top.every((r, k) => !k || top[k - 1].right <= r.x + 1) && Math.abs(bar.x - a.x) < 4 && right + stage.scrollLeft <= stage.scrollWidth - 4 && line.every((r, k) => Math.abs(r.y - bar.y) < 1 && (!k || line[k - 1].right <= r.x)); })()`, label);
  t.menu = (m, act) => t.ev(`(async () => { document.querySelector('.name[data-m="${m}"] .edit').click(); await new Promise((r) => setTimeout(r, 60));
    document.querySelector('.menu:not([inert]) [data-act="${act}"]').click(); })()`);
  t.pick = (m, r, c) => t.ev(`(async () => { document.querySelector('.name[data-m="${m}"] .size').click(); await new Promise((r) => setTimeout(r, 60));
    document.querySelector('.sizes:not([inert]) [data-r="${r}"][data-c="${c}"]').click(); })()`);
  t.paste = (m, text) => t.ev(`(() => { const c = document.querySelector('.in[data-m="${m}"] input'); c.focus();
    const dt = new DataTransfer(); dt.setData('text', ${literal(text)});
    c.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); })()`);
  t.saved = () => t.ev(`JSON.parse(localStorage.getItem('mm.history') || '[]')`);
  t.mouse = (type, x, y, buttons = 0) => cdp('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons, clickCount: 1 });
  t.centre = (sel) => t.ev(`(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);

  await t.exact([['11', '4'], ['7', '14']], 'opening example');
  return t;
}

// ---- parts

function dice(seed) {
  const rnd = (a, b) => { seed = (seed * 1103515245 + 12345) % 2147483648; return a + (seed % (b - a + 1)); };
  return () => (rnd(0, 3) === 0 ? `${rnd(-9, 9)}/${rnd(2, 7)}` : String(rnd(-9, 9)));
}

let shapes = 0;
async function everyShape(m) {   // one value of m: 16 shapes
  const t = await open({ still: true }), val = dice(42 + m);   // springs are exercised by the other parts
  for (let n = 1; n <= 4; n++) for (let p = 1; p <= 4; p++) {
    const name = `${m}x${n}·${n}x${p}`;
    await t.size(m, n, p);
    const A = Array.from({ length: m }, () => Array.from({ length: n }, val));
    const B = Array.from({ length: n }, () => Array.from({ length: p }, val));
    await t.fill([...A.flat(), ...B.flat()]);
    check(same(await t.input('A'), A), `A typed ${name}`);
    check(same(await t.input('B'), B), `B typed ${name}`);
    const C = matmul(A, B);
    await t.exact(C, name);
    await t.until(`(() => { const h = JSON.parse(localStorage.getItem('mm.history'))[0]; return [h.mats[0].cells, h.mats[1].cells]; })()`, `history saved ${name}`, [A, B]);

    // Use as A: the answer becomes A exactly, B follows its size.
    await t.use('A');
    check(same(await t.input('A'), C), `use as A ${name}`);
    const B2 = await t.input('B');
    check(B2.length === p, `B rows follow A columns ${name}`);
    const D = matmul(C, B2);
    await t.exact(D, `answer after use as A ${name}`);

    // Use as B: same the other way round.
    await t.use('B');
    check(same(await t.input('B'), D), `use as B ${name}`);
    await t.exact(matmul(await t.input('A'), D), `answer after use as B ${name}`);
    shapes++;
  }
}

async function editing() {
  const t = await open();
  await t.paste('A', '[[1, 2, 3], [4, 5, 6]]');
  check(same(await t.input('A'), [['1', '2', '3'], ['4', '5', '6']]), 'paste [[..]] resizes A');
  check((await t.input('B')).length === 3, 'B rows linked to pasted A');
  const B = [['1', '0'], ['0', '1'], ['2', '-1/2']];
  await t.paste('B', '1\t0\n0\t1\n2\t-1/2');
  check(same(await t.input('B'), B), 'paste TSV into B');
  const good = [['7', '1/2'], ['16', '2']];
  await t.exact(good, 'pasted product');

  // Arrow keys follow the picture: within a matrix, into the answer, and round the corner.
  await t.focus('A', 0, 0);
  for (const [k, want] of [['ArrowDown', 'A10'], ['ArrowRight', 'A11'], ['ArrowRight', 'A12'], ['ArrowRight', 'P110'],
    ['ArrowUp', 'P100'], ['ArrowUp', 'B20'], ['ArrowLeft', 'A02'], ['ArrowUp', 'B20']]) {
    await t.key(k);
    check(await t.at() === want, `${k} goes to ${want}, got ${await t.at()}`);
  }
  await t.focus('A', 1, 1);
  await t.key('x');
  check((await t.input('A'))[1][1] === '5', 'letters are blocked');

  // Half-typed input fades the answer; it is only called wrong after a pause.
  await t.type('1/0');
  check(await t.ev(`!document.querySelector('.in.bad')`), 'no error while still typing');
  await t.until(`!!document.querySelector('.in.bad') && document.querySelector('#note').textContent`, 'division by zero reported', '1/0 has no value');
  check(await t.ev(`document.querySelector('#copyAnswer').disabled`), 'no answer to copy while a cell is wrong');
  await t.ev(`document.activeElement.select()`);
  await t.type('5');
  await t.exact(good, 'recovered after fixing the cell');
  await t.until(`document.querySelector('#note').textContent`, 'message cleared', '');

  // Undo / redo: typing in one cell is one step.
  await t.focus('B', 2, 1);
  for (const c of '-12') await t.type(c);
  check((await t.input('B'))[2][1] === '-12' || (await t.input('B'))[2][1] === '-1/2', 'typed digits one by one');
  await t.key('z', CTRL);
  check(same(await t.input('B'), B), 'Ctrl+Z undoes the typing in one step');
  await t.key('y', CTRL);
  check((await t.input('B'))[2][1] === '-12', 'Ctrl+Y brings it back');
  await t.key('z', ALT);
  check(same(await t.input('B'), B), 'Alt+Z still undoes');

  // Matrix menu
  await t.menu('A', 'transpose');
  check(same(await t.input('A'), [['1', '4'], ['2', '5'], ['3', '6']]), 'transpose');
  check((await t.input('B')).length === 2, 'B follows the transposed A');
  await t.menu('A', 'identity');
  check(same(await t.input('A'), [['1', '0'], ['0', '1'], ['0', '0']]), 'identity');
  await t.menu('A', 'random');
  check((await t.input('A')).flat().every((v) => /^-?\d$/.test(v)), 'random');
  await t.menu('A', 'clear');
  await t.exact([['0', '0'], ['0', '0'], ['0', '0']], 'cleared matrix counts as zeros');
  check(await t.ev(`document.querySelectorAll('.name[data-m]').length`) === 2 && await t.ev(`(() => { document.querySelector('.name .edit').click(); return !document.querySelector('.menu [data-act="remove"]'); })()`), 'two matrices cannot be removed');
  await t.key('Escape');
  await t.until(`!document.querySelector('.pop')`, 'Escape closes the menu');

  // Size picker: by pointer, and by keyboard from the current size
  await t.paste('A', '1 2; 3 4');
  await t.pick('A', 3, 4);
  check(same(await t.input('A'), [['1', '2', '', ''], ['3', '4', '', ''], ['', '', '', '']]), 'size picker resizes A and keeps its values');
  check((await t.input('B')).length === 4, 'B follows the picked size');
  await t.pick('B', 2, 5);
  check(same([(await t.input('A'))[0].length, (await t.input('B')).length, (await t.input('B'))[0].length], [2, 2, 5]), 'picking a size for B relinks A');
  check(await t.ev(`document.querySelector('.name[data-m="B"] .size span').textContent`) === '2 × 5', 'the dropdown shows the size');
  await t.key('z', CTRL);
  check((await t.input('B')).length === 4, 'one undo takes a picked size back');
  await t.ev(`document.querySelector('.name[data-m="A"] .size').click()`);
  await t.until(`document.activeElement.dataset.r + document.activeElement.dataset.c`, 'picker opens on the current size', '34');
  await t.key('ArrowUp');
  await t.key('ArrowLeft');
  await t.until(`document.querySelector('.sizes p').textContent`, 'picker follows the arrow keys', '2 × 3');
  await t.key('Enter');
  check(same([(await t.input('A')).length, (await t.input('A'))[0].length], [2, 3]), 'Enter picks the size');
}

async function chains() {
  const t = await open();
  await t.size(2, 2, 2);
  await t.ev(`document.querySelector('#add').click()`);
  check(await t.at() === 'C00', 'add matrix moves to C');
  await t.fill(['1', '2', '3', '4', '0', '1', '1', '0', '2', '0', '0', '2']);
  await t.exact([['4', '2'], ['8', '6']], 'A·B·C');
  await t.step(1, [['2', '1'], ['4', '3']], 'running answer A·B');
  check(same(await t.titles(), ['A × B', 'A × B × C']), 'every result says what it is');
  for (let k = 0; k < 8; k++) await t.ev(`document.querySelector('#add').click()`);
  check(await t.ev(`document.querySelectorAll('.name[data-m]').length`) === 11, 'eleven matrices');
  check(await t.ev(`document.querySelector('#add').hidden`), 'no add button at eleven matrices');
  await t.exact([['0', '0'], ['0', '0']], 'blank matrices give zero');
  for (const n of 'DEFGHIJK') await t.menu(n, 'identity');
  await t.exact([['4', '2'], ['8', '6']], 'ten multiplications');
  check((await t.titles()).at(-1) === 'A × … × K', 'eleven names are shortened to fit');
  check(await t.ev(`document.querySelector('#answerBar .title').title`) === [...'ABCDEFGHIJK'].join(' × '), 'and spelled out on hover');
  await t.tidy('the answer line fits under the last of eleven');
  check(same(await t.ev(`[...document.querySelectorAll('.in[data-i="0"][data-j="0"]')].map((x) => x.parentNode.dataset.tone)`),
    [...'ABCDEFGHIJK'].map((_, k) => (k % 2 ? 'yellow' : 'blue'))), 'colours take turns');
  await t.ev(`document.querySelector('#stage').scrollLeft = 0`);
  await t.pick('A', 3, 2);
  await t.pick('K', 2, 8);
  await t.ev(`document.querySelector('#stage').scrollLeft = 0`);
  for (const n of 'CEGI') await t.pick(n, 2, 6);
  await t.ev(`document.querySelector('#stage').scrollLeft = 0`);
  await t.until(`document.querySelector('#jump').hidden`, 'arrow appears when the answer is off screen', false);
  await t.ev(`document.querySelector('#jump').click()`);
  await t.until(`document.querySelector('#jump').hidden`, 'arrow brings the answer into view and goes away');
  for (let k = 0; k < 6; k++) await t.key('z', CTRL);
  await t.exact([['4', '2'], ['8', '6']], 'undo back to 2×2');
  for (const n of [...'KJIHGFED']) await t.menu(n, 'remove');
  check(await t.ev(`document.querySelectorAll('.name[data-m]').length`) === 3, 'removed back to three');
  await t.exact([['4', '2'], ['8', '6']], 'A·B·C after removing the rest');
  await t.menu('B', 'remove');
  await t.exact([['2', '4'], ['6', '8']], 'removing the middle matrix leaves A·C');

  // The work behind an answer
  await t.key('z', CTRL);
  await t.exact([['4', '2'], ['8', '6']], 'undo brings B back');
  const [x, y] = await t.centre('.ans[data-p="2"][data-i="1"][data-j="0"]');
  await t.mouse('mouseMoved', x, y);
  await t.until(`document.querySelector('#readout').textContent`, 'readout uses the running answer', '42+30=8');
  check(await t.ev(`document.querySelectorAll('.tile:not(.dim)').length`) === 5, 'only the row, column and answer stay lit');

  // Drag the answer onto A
  await t.mouse('mousePressed', x, y, 1);
  const [ax, ay] = await t.centre('.in[data-m="A"]');
  for (const f of [0.1, 0.5, 1]) await t.mouse('mouseMoved', x + (ax - x) * f, y + (ay - y) * f, 1);
  check(await t.ev(`!!document.querySelector('.group.drop')`), 'drop target highlights');
  await t.mouse('mouseReleased', ax, ay);
  check(same(await t.input('A'), [['4', '2'], ['8', '6']]), 'dragging the answer onto A loads it');
}

async function expressions() {
  const t = await open();
  await t.size(2, 2, 2);
  await t.fill(['1', '2', '3', '4', '0', '2', '2', '0']);
  await t.exact([['4', '2'], ['8', '6']], 'base');
  await t.focus('A', 0, 0);
  await t.type('√2');
  check(await t.ev(`document.querySelector('.in[data-m="A"] .val').textContent`) === '1.414', 'value under √2');
  await t.focus('B', 0, 0);
  await t.type('45');
  await t.ev(`document.activeElement.select(); document.querySelector('[data-ins="cos("]').click()`);
  check((await t.input('B'))[0][0] === 'cos(45)', 'dock wraps the selection');
  for (let k = 0; k < 7; k++) await t.key('Backspace');
  check((await t.input('B'))[0][0] === '', 'cell cleared');
  await t.ev(`document.querySelector('[data-ins="sin("]').click()`);
  check((await t.input('B'))[0][0] === 'sin()', 'dock inserts sin()');
  await t.type('30');
  check((await t.input('B'))[0][0] === 'sin(30)', 'typing goes inside the brackets');
  const deg = [['4.707', '2.828'], ['9.5', '6']];
  await t.shown(deg, 'expressions rounded to 3 places');
  await t.ev(`document.querySelector('#angle').click()`);
  await t.shown([['2.603', '2.828'], ['5.036', '6']], 'radians');
  await t.ev(`document.querySelector('#angle').click()`);
  await t.shown(deg, 'back to degrees');
  await t.ev(`document.querySelector('.in[data-m="B"] input').select(); document.querySelector('[data-ins="^"]').click()`);
  check((await t.input('B'))[0][0] === 'sin(30)^()', 'power goes after the selection');
}

async function fractions() {
  const t = await open();
  const cell = (m, i, j) => `.in[data-m="${m}"][data-i="${i}"][data-j="${j}"]`;
  const parts = (c) => t.ev(`(() => { const b = document.querySelector('${c}'); return b.classList.contains('stack') && [...b.querySelectorAll('.part')].map((x) => x.value); })()`);
  const half = () => t.ev(`document.activeElement.classList.contains('n') ? 'top' : document.activeElement.classList.contains('d') ? 'bottom' : 'cell'`);
  await t.size(2, 2, 2);

  // Typing 1 / 2 with real keys flows into the bottom half and on to the next cell.
  await t.focus('A', 0, 0);
  await t.type('1');
  await t.key('/');
  check(await half() === 'bottom', '/ moves to the bottom half');
  check(await t.ev(`!document.querySelector('.in.bad')`), 'an unfinished fraction is not an error yet');
  await t.type('2');
  check((await t.input('A'))[0][0] === '1/2' && same(await parts(cell('A', 0, 0)), ['1', '2']), 'typed as a stacked fraction');
  await t.key(' ');
  check(await t.at() === 'A01', 'Space leaves the fraction for the next cell');
  await t.key('z', CTRL);
  check((await t.input('A'))[0][0] === '2', 'a whole fraction is one undo step');
  await t.key('y', CTRL);

  // The fraction key: empty cell starts on top, a value becomes the top.
  await t.menu('B', 'clear');
  await t.focus('B', 0, 0);
  await t.ev(`document.querySelector('#frac').click()`);
  check(await half() === 'top', 'fraction key starts on top');
  await t.type('1+2');
  await t.key('Enter');
  check(await half() === 'bottom', 'Enter goes to the bottom');
  await t.type('4');
  check((await t.input('B'))[0][0] === '(1+2)/4', 'sums are bracketed for the engine');
  check(same(await parts(cell('B', 0, 0)), ['1+2', '4']), 'but shown without brackets');
  await t.key('ArrowUp');
  check(await half() === 'top', 'up goes back to the top');
  await t.key('Enter'); await t.key('Enter');
  check(await t.at() === 'B01', 'Enter from the bottom goes to the next cell');
  await t.type('5');
  await t.ev(`document.querySelector('#frac').click()`);
  check(await half() === 'bottom', 'a value becomes the top half');
  await t.until(`document.querySelector('#note').textContent`, 'unfinished fraction explained after a pause', 'Fill in both parts of the fraction');
  check(await t.ev(`!document.querySelector('.in.bad')`), 'but not marked wrong while it is being filled in');
  await t.key('Backspace');
  check((await t.input('B'))[0][1] === '5' && await half() === 'cell', 'Backspace out of an empty half keeps the other');
  await t.ev(`document.querySelector('${cell('B', 0, 0)} input').focus()`);
  await t.type('7');
  check((await t.input('B'))[0][0] === '7' && await parts(cell('B', 0, 0)) === false, 'typing over a fraction replaces all of it');

  // Settings
  await t.paste('A', '1 0; 0 1');
  await t.paste('B', '1/3 -7/2; 1234567 √2');
  await t.shown([['0.333', '-3.5'], ['1234567', '1.414']], 'three places');
  const set = (v) => t.ev(`(() => { if (!document.querySelector('.settings:not([inert])')) document.querySelector('#settings').click(); document.querySelector('.settings:not([inert]) [data-set="${v}"]').click(); })()`);
  await set('places:6');
  await t.shown([['0.333333', '-3.5'], ['1234567', '1.414214']], 'six places');
  await set('places:0');
  await t.shown([['0', '-4'], ['1234567', '1']], 'whole numbers');
  await set('places:10');
  await t.shown([['0.3333333333', '-3.5'], ['1234567', '1.4142135624']], 'ten places');
  await set('form:fraction');
  check(same(await t.ev(`[...document.querySelectorAll('.ans .frac')].map((f) => [...f.children].map((b) => b.textContent))`), [['1', '3'], ['−7', '2']]), 'answers as stacked fractions');
  await set('group:true');
  check((await t.ev(`document.querySelector('.ans[data-i="1"][data-j="0"]').getAttribute('aria-label')`)).endsWith('1,234,567'), 'thousands separator');
  await set('theme:dark');
  check(await t.ev(`document.documentElement.dataset.theme`) === 'dark', 'dark theme');
  await t.cdp('Page.reload');
  await t.until(`document.querySelectorAll('.ans .frac').length`, 'settings survive a reload', 2);
  check(await t.ev(`document.documentElement.dataset.theme`) === 'dark', 'theme survives a reload');
}

async function powersAsWritten() {
  const t = await open();
  await t.size(2, 2, 2);
  await t.paste('B', '1 0; 0 1');
  const a = async () => (await t.input('A'))[0][0];
  // What is drawn: raised text in <>, empty boxes as _, the cursor as |
  const drawn = async (sel = '.in[data-m="A"]') => { await sleep(60); return t.ev(`[...document.querySelector('${sel} .ink').children].map((c) => {
    const s = c.classList.contains('caret') ? '|' : c.classList.contains('gap') ? '_' : c.textContent;
    return c.classList.contains('up1') ? '<' + s + '>' : c.classList.contains('up2') ? '<<' + s + '>>' : s; }).join('')`); };   // the cursor is redrawn just after it moves
  await t.focus('A', 0, 0);
  await t.type('2');
  await t.key('^');
  check(await a() === '2^()' && await drawn() === '2<|><_>', `^ opens a raised box: ${await drawn()}`);
  await t.until(`document.querySelector('#note').textContent`, 'empty power explained after a pause', 'Fill in the power');
  check(await t.ev(`!document.querySelector('.in.bad')`), 'but not marked wrong while typing');
  await t.type('3');
  check(await drawn() === '2<3><|>', 'typing goes in the box, no ^ shown');
  check(await t.ev(`(() => { const [b, p] = document.querySelectorAll('.in[data-m="A"] .ch'); const x = b.getBoundingClientRect(), y = p.getBoundingClientRect(); return y.height < x.height && y.bottom < x.bottom - 4; })()`), 'the power really is smaller and higher');
  await t.key('ArrowRight');
  check(await drawn() === '2<3>|', 'right arrow comes back down');
  await t.type('+1');
  check(await a() === '2^(3)+1' && await drawn() === '2<3>+1|', 'and carries on after it');
  await t.until(`document.querySelector('.ans[data-i="0"][data-j="0"]').dataset.d`, '2³+1', '9');
  for (let k = 0; k < 3; k++) await t.key('Backspace');
  check(await a() === '2^()' && await drawn() === '2<|><_>', 'Backspace steps back into the box');
  await t.key('Backspace');
  check(await a() === '2', 'and then removes it');

  // From the dock, on a selected value; sums get brackets; fractions work inside.
  await t.ev(`document.activeElement.select()`);
  await t.type('1+2');
  await t.ev(`document.activeElement.select(); document.querySelector('[data-ins="^"]').click()`);
  await t.type('-1');
  check(await a() === '(1+2)^(-1)', 'a selected sum is bracketed');
  await t.until(`document.querySelector('.ans[data-i="0"][data-j="0"]').dataset.f`, '(1+2)⁻¹', '1/3');
  await t.key(' ');
  check(await t.at() === 'A01', 'Space leaves for the next cell');

  // Powers written the plain way, nested, and inside fractions
  await t.paste('A', '2^3 2^3^2; 8^(1/3) 2^3/4');
  await t.ev(`document.activeElement.blur()`);
  check(await drawn() === '2<3>', 'pasted 2^3');
  check(await drawn('.in[data-m="A"][data-j="1"]') === '2<3><<2>>', 'power of a power');
  check(await drawn('.in[data-m="A"][data-i="1"]') === '8<1></><3>', '8^(1/3) without its brackets');
  check(await drawn('.in[data-m="A"][data-i="1"][data-j="1"] .half') === '2<3>', 'power in the top of a fraction');
  await t.exact([['8', '512'], ['2', '2']], 'values');
  const [x, y] = await t.centre('.ans[data-i="0"][data-j="0"]');
  await t.mouse('mouseMoved', x, y);
  await t.until(`document.querySelectorAll('#readout .up1').length > 0 && !document.querySelector('#readout').textContent.includes('^')`, 'raised in the calculation too');
}

async function powerButton() {   // button first, then the base, then the power
  const t = await open();
  await t.size(2, 2, 2);
  await t.paste('B', '1 0; 0 1');
  const a = async () => (await t.input('A'))[0][0];
  const click = async (x, y) => { await t.mouse('mousePressed', x, y, 1); await t.mouse('mouseReleased', x, y); };
  const box = '.in[data-m="A"][data-i="0"][data-j="0"] .gap';
  const base = async (text) => {
    await t.menu('A', 'clear');
    await t.focus('A', 0, 0);
    await click(...await t.centre('#dock [data-ins="^"]'));
    await t.type(text);
    check(await a() === `${text}^()`, `the base goes on the line, got ${await a()}`);
    await sleep(60);
  };
  for (const key of ['Tab', ' ', 'Enter', 'ArrowUp', 'ArrowRight']) {
    await base('12');
    await t.key(key);
    await t.type('2');
    check(await a() === '12^(2)' && await t.at() === 'A00', `"${key}" goes up to the power, got ${await a()}`);
  }
  await t.key('Tab');
  check(await t.at() === 'A01', 'once it is filled in, Tab moves to the next cell');
  await base('5');
  await click(...await t.centre('#dock [data-ins="^"]'));
  await t.type('3');
  check(await a() === '5^(3)', 'pressing the button again goes up too');
  for (const [dx, dy] of [[0, 0], [-4, 0], [12, 0], [4, 10], [0, -10]]) {
    await base('5');
    const [x, y] = await t.centre(box);
    await click(x + dx, y + dy);
    await t.type('3');
    check(await a() === '5^(3)', `clicking ${dx},${dy} from the box lands in it, got ${await a()}`);
  }
  await t.until(`document.querySelector('.ans[data-i="0"][data-j="0"]').dataset.d`, '5³', '125');
  await base('5');
  const [x, y] = await t.centre('.in[data-m="A"][data-i="0"][data-j="0"] .ink');
  await click(x - 22, y + 4);
  await t.type('1');
  check(/^(15|51)\^\(\)$/.test(await a()), `the base can still be clicked, got ${await a()}`);
}

async function autocomplete() {
  const t = await open();
  await t.size(2, 2, 2);
  await t.paste('B', '1 0; 0 1');
  const a = async (j = 0) => (await t.input('A'))[0][j];
  const offered = () => t.ev(`(() => { const h = document.querySelector('#hint'); return h.hidden ? null : h.firstChild.textContent; })()`);
  await t.focus('A', 0, 0);
  for (const [typed, want] of [['s', 'sin( )'], ['c', 'cos( )'], ['t', 'tan( )'], ['sq', '√'], ['p', 'π'], ['2s', 'sin( )'], ['5', null]]) {
    await t.ev(`document.activeElement.select()`);
    await t.type(typed);
    check(await offered() === want, `"${typed}" offers ${want}, got ${await offered()}`);
  }
  await t.ev(`document.activeElement.select()`);
  await t.type('s');
  await sleep(850);
  check(await t.ev(`!document.querySelector('.in.bad') && !document.querySelector('#note').textContent`), 'no complaint while a completion is on offer');
  await t.key('Tab');
  check(await a() === 'sin()' && await t.at() === 'A00' && await offered() === null, 'Tab completes and stays in the cell');
  await t.type('30');
  check(await a() === 'sin(30)', 'cursor lands inside the brackets');
  await t.until(`document.querySelector('.ans[data-i="0"][data-j="0"]').dataset.d`, 'sin(30)', '0.5');
  await t.key('Tab');
  check(await t.at() === 'A01', 'Tab still moves on when nothing is on offer');
  await t.type('c');
  const [x, y] = await t.centre('#hint');
  await t.mouse('mousePressed', x, y, 1);
  await t.mouse('mouseReleased', x, y);
  await t.type('60');
  check(await a(1) === 'cos(60)', `clicking completes too, got ${await a(1)}`);
  await t.ev(`document.activeElement.select()`);
  await t.type('t');
  await t.key('Escape');
  check(await offered() === null && await t.at() === 'A01', 'Escape only closes the prompt');
  await t.ev(`document.activeElement.select()`);
  await t.type('2');
  await t.key('^');
  await t.type('s');
  await t.key('Tab');
  await t.type('90');
  check(await a(1) === '2^(sin(90))', 'works inside a power');
  await t.key(' ');
  await t.type('s');
  await t.key(' ');
  await t.until(`!!document.querySelector('.in.bad') && document.querySelector('#hint').hidden`, 'leaving half a word behind is flagged');
}

async function useAsPicker() {
  const t = await open();
  const letters = () => t.ev(`document.querySelectorAll('.uses:not([inert]) .chip').length`);
  await t.tidy('two matrices');
  await t.mouse('mouseMoved', ...await t.centre('#answerBar .use'));
  await t.until(`document.querySelectorAll('.uses:not([inert]) .chip').length`, 'two matrices use the same picker', 2);
  await t.mouse('mouseMoved', 5, 300);
  await t.until(`document.querySelectorAll('.uses:not([inert])').length`, 'and it closes again', 0);
  for (let n = 3; n <= 11; n++) {
    await t.ev(`document.querySelector('#add').click()`);
    await t.menu('ABCDEFGHIJK'[n - 1], 'identity');
    await t.tidy(`${n} matrices`);
  }
  await t.exact([['11', '4'], ['7', '14']], 'identities change nothing');

  await t.focus('A', 0, 1);
  await t.mouse('mouseMoved', ...await t.centre('#answerBar .use'));
  await t.until(`document.querySelectorAll('.uses:not([inert]) .chip').length`, 'pointing at Use as offers all eleven', 11);
  check(await t.at() === 'A01', 'peeking leaves the cursor in its cell');
  await sleep(300);   // let it finish growing
  await t.mouse('mouseMoved', ...await t.centre('.uses .chip:nth-child(3)'));
  await t.until(`document.querySelector('.group.drop .in')?.dataset.m`, 'the matrix it would replace lights up', 'C');
  await sleep(300);
  check(await letters() === 11, 'stays open while choosing');
  await t.mouse('mouseMoved', 5, 300);
  await t.until(`document.querySelectorAll('.uses:not([inert])').length + document.querySelectorAll('.group.drop').length`, 'moving away closes it', 0);

  await t.mouse('mouseMoved', ...await t.centre('#answerBar .use'));
  await t.until(`document.querySelectorAll('.uses:not([inert]) .chip').length`, 'opens again', 11);
  const [x, y] = await t.centre('#answerBar .use');
  await t.mouse('mousePressed', x, y, 1);
  await t.mouse('mouseReleased', x, y);
  await t.mouse('mouseMoved', 5, 300);
  await sleep(350);
  check(await letters() === 11, 'a click keeps it open');
  await t.key('Escape');
  check(await letters() === 0, 'Escape closes it');
  await t.ev(`document.querySelector('#answerBar .use').click()`);
  await t.until(`document.activeElement.textContent`, 'opened from the keyboard it starts on A', 'A');
  await t.key('ArrowRight');
  check(await t.ev(`document.activeElement.textContent`) === 'B', 'arrows move through the letters');
  await t.ev(`document.activeElement.click()`);
  await t.until(`[...document.querySelectorAll('.in[data-m="B"]')].map((x) => x.firstChild.dataset.v).join()`, 'picking puts the answer there', '11,4,7,14');
  check(await letters() === 0 && await t.ev(`!document.querySelector('.group.drop')`), 'and closes');
}

async function phone() {
  const t = await open();
  const screen = async (width, height) => {
    await t.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true });
    await t.cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
    await t.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'pointer', value: 'coarse' }, { name: 'hover', value: 'none' }] });
    await t.cdp('Page.reload');
    await t.until(`innerWidth === ${width} && !!document.querySelector('.ans')?.dataset.d`, `loads at ${width}×${height}`);
  };
  const tap = async (sel) => {
    const [x, y] = await t.centre(sel);
    await t.cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await t.cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  // Everything the thumb needs is on screen, and nothing makes the page itself scroll.
  const whole = (label, bottom = 'innerHeight') => t.until(`(() => { const r = (s) => document.querySelector(s).getBoundingClientRect();
    return document.documentElement.scrollWidth <= innerWidth && r('nav').right <= innerWidth && r('nav').left >= r('h1').right - 1 && r('#dock').left >= 0 && r('#dock').right <= innerWidth && r('#dock').bottom <= ${bottom}; })()`, label);
  for (const [w, h] of [[320, 568], [360, 740], [390, 844], [430, 932], [844, 390]]) {
    await screen(w, h);
    await whole(`page fits ${w}×${h}`);
    check(await t.ev(`document.querySelector('#stage').scrollHeight <= document.querySelector('#stage').clientHeight`), `opening example needs no scrolling at ${w}×${h}`);
    await t.tidy(`labels at ${w}×${h}`);
    await tap('#answerBar .use');
    await t.until(`document.querySelectorAll('.uses:not([inert]) .chip').length`, 'a tap opens the picker', 2);
    await sleep(250);
    check(await t.ev(`!document.querySelector('.group.drop')`), 'nothing lights up before a letter is touched');
    check(await t.ev(`(() => { const r = document.querySelector('.uses:not([inert])').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()`), `picker is on screen at ${w}×${h}`);
  }
  await screen(390, 844);
  await tap('#answerBar .use');
  await sleep(300);
  await tap('.uses .chip:nth-child(2)');
  await t.until(`[...document.querySelectorAll('.in[data-m="B"]')].map((x) => x.firstChild.dataset.v).join()`, 'tapping a letter puts the answer there', '11,4,7,14');
  check(await t.ev(`!document.querySelector('.group.drop')`), 'and leaves nothing lit');

  // Keyboard up: iPhones shrink only the visual viewport.
  await tap('.in[data-m="A"][data-i="1"][data-j="0"]');
  await t.until(`document.activeElement.matches('.cell')`, 'tap a cell to type');
  await t.ev(`Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => 430 }); visualViewport.dispatchEvent(new Event('resize'))`);
  await whole('keys sit above the keyboard', '430');
  await t.until(`(() => { const r = document.activeElement.getBoundingClientRect(), s = document.querySelector('#stage').getBoundingClientRect(); return r.top >= s.top - 1 && r.bottom <= s.bottom + 1; })()`, 'the cell being typed in stays in view');
  await tap('#dock [data-ins="sin("]');
  await t.until(`document.activeElement.matches('.cell') && document.activeElement.value.startsWith('sin(')`, 'keys type into the cell without closing the keyboard');
  await t.ev(`delete visualViewport.height; visualViewport.dispatchEvent(new Event('resize'))`);
  await t.until(`Math.round(document.querySelector('footer').getBoundingClientRect().bottom)`, 'and drop back when it closes', 844);
}

async function labelsFit(w, h) {   // any shape, any window
  const t = await open();
  await t.cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  for (const dims of [[2, 2, 2], [2, 3, 1], [1, 1, 1], [3, 2, 2, 1], [2, 2, 1, 2, 2, 8], [2, 1, 1, 1, 1, 1, 1], [1, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 1], [8, 8, 8]]) {
    await t.ev(`localStorage.setItem('mm.chain', ${literal(JSON.stringify({ mats: dims.slice(1).map((c, k) => ({ rows: dims[k], cols: c, cells: Array.from({ length: dims[k] }, () => Array(c).fill('1')) })) }))})`);
    await t.cdp('Page.reload');
    await t.until(`document.querySelectorAll('.name[data-m]').length === ${dims.length - 1} && !!document.querySelector('.ans')?.dataset.d`, `loads ${dims.join('×')}`);
    await t.tidy(`${dims.join('×')} at ${w} px`);
  }
}

async function visitorCount() {   // the website only: shown from 500 visits on, beside or under the name
  const shown = `document.querySelector('#visits')?.textContent ?? ''`;
  for (const [visits, want] of [['0', ''], ['499', ''], ['500', '500 visits'], ['1\u202f234', '1,234 visits'], ['oops', '']]) {
    const t = await open({ visits });
    if (!await t.ev(`!!document.querySelector('script[data-counter]')`)) { check(await t.ev(shown) === '', 'no visitor count in the desktop app'); return; }
    await sleep(100);
    await t.until(shown, `count of ${visits}`, want);
    if (APP.includes('127.0.0.1')) check(await t.ev('window.counted') === 0, 'a preview is not counted');
    if (visits.length < 5) continue;
    for (const w of [1280, 700, 390, 320]) {
      await t.cdp('Emulation.setDeviceMetricsOverride', { width: w, height: 780, deviceScaleFactor: 1, mobile: false });
      check(await t.ev(`(() => { const box = (s) => document.querySelector(s).getBoundingClientRect(), v = box('#visits'), n = box('nav'), h = box('h1'), head = box('header');
        const apart = (a, b) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top + 1 || b.bottom <= a.top + 1;
        const text = document.createRange(); text.selectNodeContents(document.querySelector('h1').lastChild);
        return apart(v, n) && apart(v, text.getBoundingClientRect()) && v.bottom <= head.bottom + 1; })()`), `the count touches nothing at ${w} px`);
    }
  }
}

async function inverses() {
  const t = await open();
  await t.size(3, 3, 3);
  const M = [['2', '1', '0'], ['1/2', '3', '1'], ['0', '-1', '4']], I = [['1', '0', '0'], ['0', '1', '0'], ['0', '0', '1']];
  const text = M.map((r) => r.join(' ')).join('; ');
  await t.paste('A', text);
  await t.paste('B', text);
  await t.menu('B', 'inverse');
  await t.exact(I, 'A × inverse of A is exactly the identity');
  await t.key('z', CTRL);
  check(same(await t.input('B'), M), 'inverse can be undone');
  await t.ev(`document.querySelector('.name[data-m="B"] .size').click(); document.querySelector('.sizes:not([inert]) .flip').click()`);
  await t.exact(I, 'inverse from the size dropdown');
  await t.paste('A', '1 2 3; 2 4 6; 1 1 1');
  await t.menu('A', 'inverse');
  await t.until(`document.querySelector('#note').textContent`, 'singular matrix explained', 'A has no inverse');
  check((await t.input('A'))[1][2] === '6', 'and left alone');
  await t.pick('A', 2, 3);
  await t.ev(`document.querySelector('.name[data-m="A"] .edit').click()`);
  check(await t.ev(`document.querySelector('.menu:not([inert]) [data-act="inverse"]').disabled`), 'no inverse for a 2×3');
  check(same(await t.ev(`[...document.querySelectorAll('.menu:not([inert]) button')].map((b) => b.dataset.act)`),
    ['copy', 'paste', 'transpose', 'inverse', 'identity', 'random', 'clear']), 'menu order');
}

async function historyAndFractions() {
  const t = await open();
  await t.size(4, 4, 4);
  const A = [['1', '1/2', '1/3', '1/4'], ['1/2', '1/3', '1/4', '1/5'], ['1/3', '1/4', '1/5', '1/6'], ['1/4', '1/5', '1/6', '1/7']];
  const B = [['16', '-120', '240', '-140'], ['-120', '1200', '-2700', '1680'], ['240', '-2700', '6480', '-4200'], ['-140', '1680', '-4200', '2800']];
  await t.fill([...A.flat(), ...B.flat()]);
  await t.exact([['1', '0', '0', '0'], ['0', '1', '0', '0'], ['0', '0', '1', '0'], ['0', '0', '0', '1']], 'Hilbert × inverse = I');
  const newest = `JSON.parse(localStorage.getItem('mm.history') || '[]')[0]`;
  await t.until(`(() => { const h = ${newest}; return h && !h.paused && h.mats.map((m) => m.cells); })()`, 'saved on Enter', [A, B]);
  await t.use('B');
  await t.exact(A, 'A · I = A');
  await t.until(`JSON.parse(localStorage.getItem('mm.history'))[0].mats[0].cells[0][1] === '1/2' && JSON.parse(localStorage.getItem('mm.history'))[0].paused === true`, 'a settled answer saves itself');
  // Pausing again after a small change updates that entry rather than adding one.
  const count = (await t.saved()).length;
  await t.focus('B', 0, 0);
  await t.type('7');
  await t.until(`JSON.parse(localStorage.getItem('mm.history'))[0].mats[1].cells[0][0]`, 'second pause saved', '7');
  check((await t.saved()).length === count, 'work in progress keeps one entry');
  await t.key('z', CTRL);
  await t.menu('A', 'clear');
  await t.ev(`document.querySelector('#history').click()`);
  const saved = await t.saved(), at = saved.findIndex((h) => same(h.mats[1].cells, B));
  await t.until(`document.querySelectorAll('.list article').length`, 'history lists everything', saved.length);
  await t.ev(`document.querySelectorAll('.list .restore')[${at}].click()`);
  check(same(await t.input('A'), A) && same(await t.input('B'), B), 'restore brings both matrices back');
  await t.key('z', CTRL);
  check((await t.input('A')).flat().every((v) => v === ''), 'restore can be undone');
  await t.cdp('Page.reload');
  await t.until(`document.querySelectorAll('.in[data-m="A"]').length`, 'work survives a reload', 16);
}

async function main() {
  let url;
  for (let k = 0; k < (CI ? 600 : 150) && !url; k++) {   // the browser picks a free port and writes it down once it is ready
    try {
      const [port, where] = readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').trim().split('\n');
      if (where) url = `ws://127.0.0.1:${port}${where}`;
    } catch { /* not yet */ }
    if (!url) await sleep(100);
  }
  if (!url) throw new Error(`the browser didn't start${proc.exitCode === null ? '' : ` (exit code ${proc.exitCode})`}`);
  ws = new WebSocket(url);
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (msg) => {
    const d = JSON.parse(msg.data);
    if (d.method === 'Runtime.exceptionThrown') check(false, `page error: ${d.params.exceptionDetails.exception?.description}`);
    const p = pending.get(d.id);
    if (p) { pending.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result); }
  };
  const t0 = Date.now();
  const parts = { 'shapes 1': () => everyShape(1), 'shapes 2': () => everyShape(2), 'shapes 3': () => everyShape(3), 'shapes 4': () => everyShape(4), editing, chains, expressions, fractions, powers: powersAsWritten, 'power button': powerButton, autocomplete, useAsPicker, phone, 'labels 390': () => labelsFit(390, 780), 'labels 800': () => labelsFit(800, 700), 'labels 1280': () => labelsFit(1280, 720), 'labels 1920': () => labelsFit(1920, 1080), 'visitor count': visitorCount, inverses, history: historyAndFractions };
  const todo = Object.entries(parts);
  const lane = async () => { for (let p; (p = todo.shift());) await p[1]().catch((e) => check(false, `${p[0]} stopped: ${e.message}`)); };
  await Promise.all(Array.from({ length: CI ? 4 : todo.length }, lane));
  console.log(`  verified ${shapes} shapes and every feature in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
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
